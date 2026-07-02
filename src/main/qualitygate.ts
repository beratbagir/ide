import { spawn } from 'child_process'
import { promises as fsp } from 'fs'
import { join } from 'path'
import type { GateCheck, GateResult, ModelPolicy, ProjectPolicyView } from '../shared/ipc'

// Otomatik kalite kapısı (A1): Reviewer bir görevi onaylamadan önce worktree
// üzerinde OBJEKTİF kontroller koşar — lint, tip, test, güvenlik taraması.
// LLM'in "iyi görünüyor" demesi yetmez; herhangi bir kontrol düşerse merge
// bloke edilir. Komutlar proje politikasından gelir, sabit kodlama yok.

/** Proje politikası — `<proje>/.workspace/policy.json` (git'e commit edilebilir). */
export interface ProjectPolicy {
  /** Kalite kapısı tamamen kapatılabilir. */
  gateEnabled?: boolean
  /**
   * Kontrol adı → kabuk komutu. `false` ya da eksik anahtar = kontrol kapalı.
   * Bilinen sıralama: lint, typecheck, test, sast; ek anahtarlar da çalıştırılır.
   */
  checks?: Record<string, string | false>
  /** Kontrol başına zaman aşımı (saniye). */
  checkTimeoutSec?: number
  /** Model yönlendirme politikası (C1). */
  modelPolicy?: ModelPolicy
  // A2 ile genişler: dod kuralları vb.
  [key: string]: unknown
}

const CHECK_ORDER = ['lint', 'typecheck', 'test', 'sast']
const OUTPUT_TAIL = 4000 // denetçi paneline taşınacak çıktı kuyruğu

export function policyPath(projectDir: string): string {
  return join(projectDir, '.workspace', 'policy.json')
}

/** Politikayı okur; dosya yoksa null (kapı "tanımsız" olarak geçer). */
export async function loadPolicy(projectDir: string): Promise<ProjectPolicy | null> {
  try {
    const raw = await fsp.readFile(policyPath(projectDir), 'utf8')
    const parsed = JSON.parse(raw)
    return typeof parsed === 'object' && parsed !== null ? (parsed as ProjectPolicy) : null
  } catch {
    return null
  }
}

/** Tek kabuk komutunu worktree içinde çalıştırıp sonucu döndürür. */
function runCheck(name: string, cmd: string, cwd: string, timeoutMs: number): Promise<GateCheck> {
  return new Promise((resolve) => {
    const started = Date.now()
    const child = spawn(cmd, { shell: true, cwd, windowsHide: true, env: process.env })
    let out = ''
    const push = (d: string): void => {
      out += d
      if (out.length > OUTPUT_TAIL * 4) out = out.slice(-OUTPUT_TAIL * 2)
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', push)
    child.stderr.on('data', push)

    const finish = (ok: boolean, note?: string): void => {
      clearTimeout(timer)
      resolve({
        name,
        cmd,
        ok,
        output: (note ? `${note}\n` : '') + out.slice(-OUTPUT_TAIL).trim(),
        ms: Date.now() - started
      })
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(false, `⏱ Zaman aşımı (${Math.round(timeoutMs / 1000)} sn)`)
    }, timeoutMs)

    child.on('error', (e) => finish(false, `Komut çalıştırılamadı: ${e.message}`))
    child.on('close', (code) => finish(code === 0, code === 0 ? undefined : `Çıkış kodu: ${code}`))
  })
}

/**
 * Kalite kapısını worktree üzerinde koşar. Politika dosyası ya da tanımlı
 * kontrol yoksa kapı "çalışmadı" döner (bloke etmez) — kapı ancak TANIMLI
 * bir kontrol düştüğünde kapanır.
 */
export async function runQualityGate(worktreePath: string, projectDir: string): Promise<GateResult> {
  const policy = await loadPolicy(projectDir)
  if (!policy || policy.gateEnabled === false || !policy.checks) {
    return { ran: false, ok: true, checks: [], policyPath: policyPath(projectDir) }
  }

  const entries = Object.entries(policy.checks).filter(
    (e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''
  )
  // Bilinen kontroller önce, ek anahtarlar tanım sırasıyla sona.
  entries.sort(
    (a, b) =>
      (CHECK_ORDER.indexOf(a[0]) + 1 || CHECK_ORDER.length + 1) -
      (CHECK_ORDER.indexOf(b[0]) + 1 || CHECK_ORDER.length + 1)
  )
  if (entries.length === 0) {
    return { ran: false, ok: true, checks: [], policyPath: policyPath(projectDir) }
  }

  const timeoutMs = Math.max(10, policy.checkTimeoutSec ?? 300) * 1000
  const checks: GateCheck[] = []
  for (const [name, cmd] of entries) {
    // Sıralı koş: tip hatası varken testi beklemenin anlamı yok; ama düşen
    // kontrol sonrakileri engellemez — geliştirici tam tabloyu görsün.
    checks.push(await runCheck(name, cmd, worktreePath, timeoutMs))
  }

  return {
    ran: true,
    ok: checks.every((c) => c.ok),
    checks,
    policyPath: policyPath(projectDir)
  }
}

/** Politikanın renderer'a taşınan güvenli özeti. */
export async function policyView(projectDir: string): Promise<ProjectPolicyView> {
  const policy = await loadPolicy(projectDir)
  const mp = policy?.modelPolicy
  return {
    exists: policy !== null,
    path: policyPath(projectDir),
    gateEnabled: policy?.gateEnabled !== false && !!policy?.checks,
    checkNames: policy?.checks
      ? Object.entries(policy.checks)
          .filter(([, v]) => typeof v === 'string' && v.trim() !== '')
          .map(([k]) => k)
      : [],
    modelPolicy:
      mp && (mp.mode === 'suggest' || mp.mode === 'enforce')
        ? { mode: mp.mode, byTaskType: mp.byTaskType ?? {}, default: mp.default }
        : null
  }
}

/** Kapı sonucunu Reviewer prompt'una eklenecek kısa metne çevirir. */
export function gateSummaryForPrompt(gate: GateResult): string {
  if (!gate.ran) return 'KALİTE KAPISI: tanımlı kontrol yok (politika dosyası eksik ya da kapalı).'
  const lines = gate.checks.map(
    (c) =>
      `- ${c.name} [${c.ok ? 'BAŞARILI' : 'BAŞARISIZ'}] (${Math.round(c.ms / 1000)} sn)` +
      (c.ok ? '' : `\n  Çıktı (kuyruk):\n  ${c.output.split('\n').slice(-15).join('\n  ')}`)
  )
  return `KALİTE KAPISI SONUÇLARI (objektif kontroller):\n${lines.join('\n')}\n${
    gate.ok ? 'Tüm kontroller geçti.' : '⚠ EN AZ BİR KONTROL DÜŞTÜ — bu görev ONAYLANAMAZ.'
  }`
}

import { execFile, spawn } from 'child_process'
import { promises as fsp } from 'fs'
import { join } from 'path'
import { promisify } from 'util'
import type { GateCheck, GateResult, ModelPolicy, ProjectPolicyView } from '../shared/ipc'

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024
  })
  return stdout
}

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
  /** "Tanımı bitmiş" (DoD) kuralları (A2) — diff üzerinde yerleşik kontroller. */
  dod?: DodRules
  /** D2 — dalın PR'ında BAŞARISIZ CI varsa kapıyı düşür (gh CLI gerekir). */
  ciGate?: boolean
  [key: string]: unknown
}

/** Proje geneli DoD kuralları — komut gerektirmez, diff'e bakar. */
export interface DodRules {
  /** Kaynak dosya değiştiyse test dosyası da değişmiş olmalı. */
  requireTests?: boolean
  /** Test dosyası sayılan yol desenleri (regex). */
  testPatterns?: string[]
  /** "Kaynak" sayılan yol desenleri (regex). */
  sourcePatterns?: string[]
  /** Eklenen satırlarda bilinen gizli-anahtar desenlerini engelle. */
  forbidSecrets?: boolean
  /** Mimari/stil kısıtları: eklenen satırlarda yasak desenler. */
  forbidPatterns?: { pattern: string; message?: string; files?: string }[]
}

// Bilinen gizli-anahtar desenleri — eşleşme MASKELENEREK raporlanır.
const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: 'AWS erişim anahtarı', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'Özel anahtar bloğu', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{30,}/ },
  { name: 'Slack token', re: /xox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'Anthropic anahtarı', re: /sk-ant-[A-Za-z0-9-]{20,}/ },
  {
    name: 'Genel sır ataması',
    re: /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["'][A-Za-z0-9_\-/+]{16,}["']/i
  }
]

/** Worktree diff'inden eklenen satırları dosya bazında çıkarır. */
async function addedLines(wt: string): Promise<Map<string, string[]>> {
  await git(wt, 'add', '-N', '.') // yeni dosyalar da diff'te görünsün
  const diff = await git(wt, 'diff', 'HEAD')
  const out = new Map<string, string[]>()
  let file = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      file = line.slice(6).trim()
    } else if (line.startsWith('+') && !line.startsWith('+++') && file) {
      const arr = out.get(file) ?? []
      arr.push(line.slice(1))
      out.set(file, arr)
    }
  }
  return out
}

function toRegexps(patterns: string[] | undefined, fallback: string[]): RegExp[] {
  const list = patterns && patterns.length > 0 ? patterns : fallback
  const out: RegExp[] = []
  for (const p of list) {
    try {
      out.push(new RegExp(p, 'i'))
    } catch {
      /* bozuk regex politikada — sessizce atla */
    }
  }
  return out
}

/** A2 — DoD kurallarını worktree diff'i üzerinde koşar. */
export async function runDodChecks(wt: string, rules: DodRules): Promise<GateCheck[]> {
  const checks: GateCheck[] = []
  const started = Date.now()
  let byFile: Map<string, string[]>
  try {
    byFile = await addedLines(wt)
  } catch (e) {
    return [
      {
        name: 'dod',
        cmd: 'git diff',
        ok: false,
        output: `Diff okunamadı: ${e instanceof Error ? e.message : String(e)}`,
        ms: Date.now() - started
      }
    ]
  }
  const files = [...byFile.keys()]

  if (rules.requireTests) {
    const testRes = toRegexps(rules.testPatterns, ['\\.test\\.', '\\.spec\\.', '__tests__/', '(^|/)tests?/'])
    const srcRes = toRegexps(rules.sourcePatterns, ['^src/'])
    const srcTouched = files.filter((f) => srcRes.some((r) => r.test(f)))
    const testTouched = files.some((f) => testRes.some((r) => r.test(f)))
    const ok = srcTouched.length === 0 || testTouched
    checks.push({
      name: 'dod:test-zorunlu',
      cmd: 'politika: requireTests',
      ok,
      output: ok
        ? ''
        : `Kaynak dosyalar değişti ama hiçbir test dosyasına dokunulmadı:\n${srcTouched.join('\n')}`,
      ms: 0
    })
  }

  if (rules.forbidSecrets) {
    const hits: string[] = []
    for (const [file, lines] of byFile) {
      lines.forEach((line, i) => {
        for (const s of SECRET_PATTERNS) {
          if (s.re.test(line)) hits.push(`${file} (+${i + 1}. eklenen satır): ${s.name}`)
        }
      })
    }
    checks.push({
      name: 'dod:secret-yok',
      cmd: 'politika: forbidSecrets',
      ok: hits.length === 0,
      // Sırrın kendisi asla yazılmaz — yalnızca yer + desen adı.
      output: hits.length === 0 ? '' : `Olası gizli anahtar sızıntısı:\n${hits.join('\n')}`,
      ms: 0
    })
  }

  for (const fp of rules.forbidPatterns ?? []) {
    let re: RegExp
    let fileRe: RegExp | null = null
    try {
      re = new RegExp(fp.pattern)
      if (fp.files) fileRe = new RegExp(fp.files, 'i')
    } catch {
      continue // bozuk regex — kuralı atla
    }
    const hits: string[] = []
    for (const [file, lines] of byFile) {
      if (fileRe && !fileRe.test(file)) continue
      lines.forEach((line, i) => {
        if (re.test(line)) hits.push(`${file} (+${i + 1}): ${line.trim().slice(0, 120)}`)
      })
    }
    checks.push({
      name: `dod:desen(${fp.pattern.slice(0, 30)})`,
      cmd: fp.message ?? `yasak desen: ${fp.pattern}`,
      ok: hits.length === 0,
      output: hits.length === 0 ? '' : `${fp.message ?? 'Yasak desen bulundu'}:\n${hits.join('\n')}`,
      ms: 0
    })
  }

  const ms = Date.now() - started
  if (checks.length > 0) checks[checks.length - 1].ms = ms
  return checks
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
  if (!policy || policy.gateEnabled === false || (!policy.checks && !policy.dod)) {
    return { ran: false, ok: true, checks: [], policyPath: policyPath(projectDir) }
  }

  // A2 — önce ucuz DoD kuralları (diff tabanlı), sonra kabuk komutları.
  const dodChecks = policy.dod ? await runDodChecks(worktreePath, policy.dod) : []

  const entries = Object.entries(policy.checks ?? {}).filter(
    (e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''
  )
  // Bilinen kontroller önce, ek anahtarlar tanım sırasıyla sona.
  entries.sort(
    (a, b) =>
      (CHECK_ORDER.indexOf(a[0]) + 1 || CHECK_ORDER.length + 1) -
      (CHECK_ORDER.indexOf(b[0]) + 1 || CHECK_ORDER.length + 1)
  )
  if (entries.length === 0 && dodChecks.length === 0) {
    return { ran: false, ok: true, checks: [], policyPath: policyPath(projectDir) }
  }

  const timeoutMs = Math.max(10, policy.checkTimeoutSec ?? 300) * 1000
  const checks: GateCheck[] = [...dodChecks]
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

// Varsayılan politika şablonu — "🛡 Politika oluştur" düğmesiyle yazılır.
// JSON yorum desteklemediği için açıklamalar "_aciklama" alanlarında.
const DEFAULT_POLICY = {
  _aciklama: [
    'Proje politikası / tanımı-bitmiş (DoD) — Agent Workspace kalite kapısı bunu okur.',
    'checks: kontrol adı → kabuk komutu; false ya da silmek = kapalı.',
    'dod: diff tabanlı yerleşik kurallar (komut gerekmez).',
    'modelPolicy: görev tipine göre model yönlendirme; mode: suggest | enforce.'
  ],
  gateEnabled: true,
  checkTimeoutSec: 300,
  checks: {
    lint: false,
    typecheck: 'npx tsc --noEmit',
    test: false,
    sast: false
  },
  dod: {
    requireTests: false,
    forbidSecrets: true,
    forbidPatterns: []
  },
  modelPolicy: {
    mode: 'suggest',
    byTaskType: { chore: 'haiku', bugfix: 'sonnet', feature: 'sonnet', refactor: 'sonnet' },
    default: 'sonnet'
  }
}

/** Politika dosyası yoksa varsayılan şablonla oluşturur; yolunu döndürür. */
export async function ensurePolicyFile(projectDir: string): Promise<string> {
  const path = policyPath(projectDir)
  try {
    await fsp.access(path)
  } catch {
    await fsp.mkdir(join(projectDir, '.workspace'), { recursive: true })
    await fsp.writeFile(path, JSON.stringify(DEFAULT_POLICY, null, 2), 'utf8')
  }
  return path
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

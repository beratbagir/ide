import { spawn } from 'child_process'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { promises as fsp } from 'fs'
import { basename, dirname, join } from 'path'
import { ciGateCheck } from './cihost'
import { gitInfo } from './git'
import { gateSummaryForPrompt, loadPolicy, runQualityGate } from './qualitygate'
import type {
  BoardInitResult,
  MergeResult,
  ReviewRunResult,
  SwarmPlanResult,
  SwarmSubtask
} from '../shared/ipc'

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  })
  return stdout.trim()
}

/**
 * Resmi Claude Code'u headless (`claude -p`) çalıştırır; prompt stdin'den verilir.
 * Model çağrıları kullanıcının kendi Max oturumu üzerinden, resmi araçla gider —
 * uyumluluk sınırının içindeyiz (bkz. DOKUMAN.md §3).
 */
function runClaude(
  cwd: string,
  prompt: string,
  timeoutMs: number,
  model?: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    // Windows'ta `claude` bir .cmd şimi olabilir → shell üzerinden çağır.
    const child = spawn('claude', model ? ['-p', '--model', model] : ['-p'], {
      cwd,
      shell: true,
      windowsHide: true,
      env: process.env
    })

    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => (out += d))
    child.stderr.on('data', (d: string) => (err += d))

    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`Ajan ${Math.round(timeoutMs / 60000)} dakika içinde yanıt vermedi.`))
    }, timeoutMs)

    child.on('error', (e) => {
      clearTimeout(timer)
      reject(new Error(`claude çalıştırılamadı: ${e.message}. Claude Code kurulu mu?`))
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(out.trim())
      else reject(new Error(err.trim() || `claude ${code} koduyla çıktı.`))
    })

    child.stdin.write(prompt, 'utf8')
    child.stdin.end()
  })
}

/** Ajan çıktısındaki ilk JSON nesnesini ayıklar (öncesinde/sonrasında metin olabilir). */
function extractJson<T>(text: string): T {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) throw new Error('Ajan çıktısında JSON bulunamadı.')
  return JSON.parse(text.slice(start, end + 1)) as T
}

// ── Coordinator ─────────────────────────────────────

function coordinatorPrompt(userPrompt: string): string {
  return `Sen bir yazılım ekibi KOORDİNATÖRÜSÜN. Bu depoyu incele ve aşağıdaki isteği,
paralel çalışabilecek alt görevlere böl.

KURALLAR:
- En fazla 6 alt görev.
- Her alt görev tek başına, diğerlerine bağımlı olmadan tamamlanabilir olmalı.
- İki alt görev ASLA aynı dosyaya dokunmamalı (dosya sahipliği kuralı).
- Her alt görev için dokunacağı dosya yollarını listele (mevcut ya da yeni
  oluşturulacak; depo köküne göreli).
- "description" alanı, o görevi yapacak Builder ajanına verilecek net ve
  ayrıntılı talimat olsun (bağlam, kabul ölçütleri, dikkat edilecekler).

YALNIZCA aşağıdaki biçimde geçerli bir JSON döndür; önce ya da sonra başka
hiçbir metin yazma:
{"subtasks":[{"title":"...","description":"...","files":["yol/dosya1","yol/dosya2"]}]}

İSTEK:
${userPrompt}`
}

export async function planSwarm(projectDir: string, prompt: string): Promise<SwarmPlanResult> {
  try {
    const out = await runClaude(projectDir, coordinatorPrompt(prompt), 5 * 60_000)
    const parsed = extractJson<{ subtasks?: unknown }>(out)
    if (!Array.isArray(parsed.subtasks) || parsed.subtasks.length === 0) {
      throw new Error('Koordinatör geçerli bir alt görev listesi döndürmedi.')
    }
    const subtasks: SwarmSubtask[] = parsed.subtasks.map((s) => {
      const st = s as Partial<SwarmSubtask>
      if (!st.title || typeof st.title !== 'string') {
        throw new Error('Alt görevlerden biri başlıksız.')
      }
      return {
        title: st.title,
        description: typeof st.description === 'string' ? st.description : '',
        files: Array.isArray(st.files) ? st.files.filter((f) => typeof f === 'string') : []
      }
    })
    return { ok: true, subtasks }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── Ortak bülten panosu ─────────────────────────────

/**
 * Swarm ajanlarının ortak bülten panosu dosyasını hazırlar.
 * Worktree'lerin DIŞINDA, depo yanındaki `<repo>.workspace/` klasöründe
 * durur — böylece izole çalışan tüm ajanlar aynı dosyayı görür.
 */
export async function initBoard(projectDir: string, mission: string): Promise<BoardInitResult> {
  try {
    const info = await gitInfo(projectDir)
    const root = info.isRepo && info.root ? info.root : projectDir
    const base = join(dirname(root), `${basename(root)}.workspace`)
    await fsp.mkdir(base, { recursive: true })
    const path = join(base, 'swarm-panosu.md')

    const stamp = new Date().toLocaleString('tr-TR')
    const section = `\n\n---\n\n## Misyon (${stamp})\n\n${mission}\n\n### Notlar\n`
    try {
      await fsp.access(path)
      // Dosya varsa yeni misyon bölümü ekle — geçmiş korunur.
      await fsp.appendFile(path, section, 'utf8')
    } catch {
      const header =
        '# Swarm Panosu\n\n' +
        'Bu dosya swarm ajanlarının ortak bülten panosudur. Ajanlar diğerlerini\n' +
        'ilgilendiren kararlarını ve bulgularını buraya ekler; işe başlamadan ve\n' +
        'çalışırken ara ara okurlar. Dosya sahipliği kuralından muaftır.\n' +
        section
      await fsp.writeFile(path, header, 'utf8')
    }
    return { ok: true, path }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── Kalıcı karar günlüğü (D1) ───────────────────────

/**
 * Projenin kalıcı karar/bağlam günlüğünü hazırlar: `.workspace/karar-gunlugu.md`
 * (repo İÇİNDE → git'e commit edilebilir). Ajanlar aynı kararları tekrar
 * tekrar türetmesin diye her görev talimatına yolu işlenir. Worktree'lerde
 * çalışan ajanlara ANA kopyanın mutlak yolu verilir — günlük tektir.
 */
export async function initDecisionLog(projectDir: string): Promise<string> {
  const path = join(projectDir, '.workspace', 'karar-gunlugu.md')
  try {
    await fsp.access(path)
  } catch {
    await fsp.mkdir(join(projectDir, '.workspace'), { recursive: true })
    await fsp.writeFile(
      path,
      '# Karar Günlüğü\n\n' +
        'Bu dosya projenin kalıcı karar/bağlam günlüğüdür. Ajanlar işe başlamadan\n' +
        'önce okur; sonraki görevleri etkileyecek kararları (mimari seçimler,\n' +
        'adlandırmalar, varsayımlar, bilinçli ödünler) kısa maddeler halinde sonuna\n' +
        'ekler. İnsanlar da düzenleyebilir; git ile birlikte yaşar.\n\n' +
        '## Kararlar\n',
      'utf8'
    )
  }
  return path
}

// ── Reviewer ────────────────────────────────────────

const DIFF_LIMIT = 40_000

/** Yolları karşılaştırma için normalize et (ayraçlar, büyük/küçük). */
function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
}

export interface ReviewArgs {
  projectDir: string
  worktreePath: string
  title: string
  description: string
  ownedFiles?: string[]
  /** Görevin dalı — D2 CI kapısı için (politikada ciGate açıksa). */
  branch?: string
}

export async function runReview(args: ReviewArgs): Promise<ReviewRunResult> {
  try {
    const wt = args.worktreePath

    // Yeni (untracked) dosyalar da diff'te görünsün.
    await git(wt, 'add', '-N', '.')

    const status = await git(wt, 'status', '--porcelain')
    const changedFiles = status
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const path = line.slice(3).trim()
        // "R  eski -> yeni" biçiminde yeni adı al.
        return path.includes(' -> ') ? path.split(' -> ')[1] : path
      })

    if (changedFiles.length === 0) {
      return {
        ok: true,
        review: {
          approve: false,
          notes: 'Worktree içinde hiçbir değişiklik yok — birleştirilecek bir şey bulunamadı.',
          changedFiles: [],
          violations: [],
          at: Date.now()
        }
      }
    }

    const owned = (args.ownedFiles ?? []).map(normPath)
    const violations =
      owned.length > 0
        ? changedFiles.filter((f) => !owned.includes(normPath(f)))
        : []

    let diff = await git(wt, 'diff', 'HEAD')
    if (diff.length > DIFF_LIMIT) {
      diff = diff.slice(0, DIFF_LIMIT) + '\n... [diff kırpıldı]'
    }

    // A1 — Otomatik kalite kapısı: Reviewer'dan ÖNCE objektif kontroller.
    // Sonuçlar hem Reviewer'a girdi olur hem de kapı düşerse onayı bloke eder.
    const gate = await runQualityGate(wt, args.projectDir)

    // D2 — CI kapısı: politika ciGate açıksa gerçek CI sinyali de dahil olur.
    if (args.branch) {
      try {
        const policy = await loadPolicy(args.projectDir)
        if (policy?.ciGate) {
          const ci = await ciGateCheck(args.projectDir, args.branch)
          if (ci) {
            gate.checks.push({ name: 'ci', cmd: 'gh pr checks', ok: ci.ok, output: ci.output, ms: 0 })
            gate.ran = true
            gate.ok = gate.checks.every((c) => c.ok)
          }
        }
      } catch {
        /* CI okunamazsa kapı yerel kontrollerle karar verir */
      }
    }

    const prompt = `Sen bir kod inceleme (REVIEWER) ajanısın. Aşağıdaki görev için bu
worktree'de yapılan değişiklikleri incele. Gerekirse dosyaları da okuyabilirsin.

GÖREV: ${args.title}
TALİMAT: ${args.description || '(yok)'}

${gateSummaryForPrompt(gate)}
${
  owned.length > 0
    ? `SAHİP OLUNAN DOSYALAR (yalnızca bunlara dokunulmalıydı):\n${(args.ownedFiles ?? []).join('\n')}`
    : 'Dosya sahipliği tanımlanmamış.'
}

DEĞİŞEN DOSYALAR:
${changedFiles.join('\n')}
${
  violations.length > 0
    ? `\n⚠ SAHİPLİK İHLALİ — şu dosyalar görevin sahipliği DIŞINDA:\n${violations.join('\n')}`
    : ''
}

DIFF:
${diff}

Şunlara göre değerlendir: görev talimatına uygunluk, doğruluk, bariz hata veya
güvenlik sorunu, dosya sahipliği ihlali, kalite kapısı sonuçları. Sahiplik
ihlali ya da düşen kalite kontrolü varsa reddet.

YALNIZCA şu biçimde geçerli bir JSON döndür, başka hiçbir metin yazma:
{"approve":true,"notes":"kısa gerekçe; bulgular madde madde"}`

    const out = await runClaude(wt, prompt, 8 * 60_000)
    const verdict = extractJson<{ approve?: boolean; notes?: string }>(out)

    return {
      ok: true,
      review: {
        // Kapı düştüyse Reviewer ne derse desin merge bloke (objektif kapı).
        approve: verdict.approve === true && violations.length === 0 && gate.ok,
        notes: typeof verdict.notes === 'string' ? verdict.notes : '(gerekçe yok)',
        changedFiles,
        violations,
        gate,
        at: Date.now()
      }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

// ── Merge (inceleme kapısından sonra) ───────────────

// ── Merge özeti (Aşama 11) ──────────────────────────────

/** Diff'in prompt'a giren kısmı — özet için bu kadarı yeter. */
const SUMMARY_DIFF_LIMIT = 8000

/**
 * Bir merge'i teknik olmayan okuyucu için 1–3 cümleyle özetler.
 * Model çağrısı kullanıcının kendi Max oturumundan, resmi Claude Code ile
 * gider (bkz. DOKUMAN.md §3) — API anahtarı yok, ek token maliyeti yok.
 * Başarısız olursa boş dize döner; kayıt özetsiz gönderilir, düşürülmez.
 */
export async function summarizeMerge(
  projectDir: string,
  mergeSha: string,
  title: string
): Promise<string> {
  try {
    const info = await gitInfo(projectDir)
    const root = info.isRepo && info.root ? info.root : projectDir

    const stat = await git(root, 'show', '--stat', '--format=%s', mergeSha)
    let diff = await git(root, 'diff', `${mergeSha}^1`, mergeSha)
    if (diff.length > SUMMARY_DIFF_LIMIT) {
      diff = diff.slice(0, SUMMARY_DIFF_LIMIT) + '\n... [diff kırpıldı]'
    }

    const prompt = `Bu merge'i teknik olmayan bir okuyucunun anlayacağı 1–3 cümleyle özetle.
Ne değişti ve ne işe yarıyor. Diff'te olmayan hiçbir şeyi iddia etme.
Sadece özeti yaz — başlık, madde işareti, giriş cümlesi kullanma.

GÖREV: ${title}

DEĞİŞİKLİK ÖZETİ:
${stat}

DIFF:
${diff}`

    const out = await runClaude(root, prompt, 60_000, 'haiku')
    return out.trim().slice(0, 2000)
  } catch {
    return '' // özet üretilemedi — kayıt yine gitsin
  }
}

export async function mergeTaskBranch(
  projectDir: string,
  branch: string,
  taskId?: string
): Promise<MergeResult> {
  try {
    const info = await gitInfo(projectDir)
    if (!info.isRepo || !info.root) return { ok: false, error: 'Git deposu bulunamadı.' }
    const root = info.root
    try {
      // A3 — AI-değişiklik etiketleme: merge commit'i git trailer'larıyla
      // kalıcı olarak işaretlenir; hangi değişikliğin AI üretimi olduğu
      // git geçmişinden her zaman okunabilir.
      const message =
        `Merge ${branch} (Swarmist inceleme kapısı)\n\n` +
        `AI-Assisted: ${branch}` +
        (taskId ? `\nTask-ID: ${taskId}` : '')
      await git(root, 'merge', '--no-ff', '-m', message, branch)

      // İzlenebilirlik istatistikleri: merge sha + birinci ebeveyne göre fark.
      const mergeSha = await git(root, 'rev-parse', 'HEAD')
      let insertions = 0
      let deletions = 0
      const changedFiles: string[] = []
      try {
        const numstat = await git(root, 'diff', '--numstat', 'HEAD^1', 'HEAD')
        for (const line of numstat.split('\n').filter(Boolean)) {
          const [ins, del, ...pathParts] = line.split('\t')
          changedFiles.push(pathParts.join('\t'))
          insertions += Number(ins) || 0
          deletions += Number(del) || 0
        }
      } catch {
        /* istatistik alınamazsa merge yine başarılıdır */
      }
      return { ok: true, mergeSha, insertions, deletions, files: changedFiles.length, changedFiles }
    } catch (e) {
      // Çakışma vb. — çalışma kopyasını temiz bırak.
      try {
        await git(root, 'merge', '--abort')
      } catch {
        /* abort edilecek merge yoksa sorun değil */
      }
      throw e
    }
  } catch (e) {
    const any = e as { stderr?: string; message?: string }
    return { ok: false, error: (any.stderr || any.message || String(e)).trim() }
  }
}

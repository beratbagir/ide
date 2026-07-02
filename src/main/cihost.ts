import { execFile } from 'child_process'
import { promisify } from 'util'
import type { CiStatus, PrCreateResult } from '../shared/ipc'

const run = promisify(execFile)

// Git host + CI entegrasyonu (D2). Kimlik doğrulama ve sağlayıcı ayrıntısı
// GitHub CLI'ya (gh) bırakılır — token saklamayız, gh kuruluysa ve
// `gh auth login` yapıldıysa çalışır; yoksa özellik zarifçe kapalıdır.

async function gh(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('gh', args, {
    cwd,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  })
  return stdout.trim()
}

let ghChecked: boolean | null = null

async function ghAvailable(cwd: string): Promise<boolean> {
  if (ghChecked !== null) return ghChecked
  try {
    await gh(cwd, '--version')
    ghChecked = true
  } catch {
    ghChecked = false
  }
  return ghChecked
}

interface RollupItem {
  name?: string
  context?: string
  status?: string
  conclusion?: string
  state?: string
}

/** Dalın PR + CI durumunu okur (PR yoksa checksSummary: none). */
export async function ciStatus(projectDir: string, branch: string): Promise<CiStatus> {
  if (!(await ghAvailable(projectDir))) {
    return {
      available: false,
      reason: 'GitHub CLI (gh) bulunamadı — kur ve `gh auth login` çalıştır.',
      pr: null,
      checksSummary: 'none',
      checks: []
    }
  }
  let raw: string
  try {
    raw = await gh(projectDir, 'pr', 'view', branch, '--json', 'number,url,state,statusCheckRollup')
  } catch {
    return { available: true, pr: null, checksSummary: 'none', checks: [] } // PR yok
  }
  try {
    const json = JSON.parse(raw) as {
      number: number
      url: string
      state: string
      statusCheckRollup?: RollupItem[]
    }
    const checks = (json.statusCheckRollup ?? []).map((c) => {
      const conclusion = (c.conclusion || c.state || '').toUpperCase()
      const done = conclusion !== '' && c.status !== 'IN_PROGRESS' && c.status !== 'QUEUED'
      return {
        name: c.name || c.context || 'kontrol',
        state: !done ? ('pending' as const)
          : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(conclusion)
            ? ('success' as const)
            : ('failure' as const)
      }
    })
    const summary =
      checks.length === 0
        ? ('none' as const)
        : checks.some((c) => c.state === 'failure')
          ? ('failure' as const)
          : checks.some((c) => c.state === 'pending')
            ? ('pending' as const)
            : ('success' as const)
    return {
      available: true,
      pr: { number: json.number, url: json.url, state: json.state },
      checksSummary: summary,
      checks
    }
  } catch (e) {
    return {
      available: true,
      pr: null,
      checksSummary: 'none',
      checks: [],
      reason: e instanceof Error ? e.message : String(e)
    }
  }
}

/** Görev dalı için PR açar; AI-Assisted etiketi gövdeye işlenir (A3 uyumlu). */
export async function createPr(
  projectDir: string,
  branch: string,
  title: string,
  body: string
): Promise<PrCreateResult> {
  if (!(await ghAvailable(projectDir))) {
    return { ok: false, error: 'GitHub CLI (gh) bulunamadı — kur ve `gh auth login` çalıştır.' }
  }
  try {
    // Dal henüz push edilmemişse gh kendisi push etmeyi önerir; garantiye al.
    await gh(projectDir, 'pr', 'create', '--head', branch, '--title', title, '--body', body)
    const url = await gh(projectDir, 'pr', 'view', branch, '--json', 'url', '--jq', '.url')
    return { ok: true, url }
  } catch (e) {
    const any = e as { stderr?: string; message?: string }
    return { ok: false, error: (any.stderr || any.message || String(e)).trim() }
  }
}

/**
 * A1 kapısı için CI kontrolü: politika `ciGate` açıksa çağrılır.
 * Yalnızca BAŞARISIZ CI kapıyı düşürür; beklemedeki kontrol nota düşer.
 */
export async function ciGateCheck(
  projectDir: string,
  branch: string
): Promise<{ ok: boolean; output: string } | null> {
  const st = await ciStatus(projectDir, branch)
  if (!st.available || !st.pr) return null // gh yok ya da PR yok → kapıya girmez
  const failed = st.checks.filter((c) => c.state === 'failure').map((c) => c.name)
  const pending = st.checks.filter((c) => c.state === 'pending').map((c) => c.name)
  const lines = [
    `PR #${st.pr.number} (${st.pr.url})`,
    failed.length > 0 ? `Başarısız: ${failed.join(', ')}` : '',
    pending.length > 0 ? `Beklemede: ${pending.join(', ')}` : '',
    st.checksSummary === 'success' ? 'Tüm CI kontrolleri geçti.' : ''
  ].filter(Boolean)
  return { ok: st.checksSummary !== 'failure', output: lines.join('\n') }
}

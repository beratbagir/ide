import { execFile } from 'child_process'
import { promisify } from 'util'
import { promises as fs } from 'fs'
import { basename, dirname, join } from 'path'
import type {
  GitInfo,
  WorktreeAddResult,
  WorktreeInfo,
  WorktreeRemoveResult
} from '../shared/ipc'

const run = promisify(execFile)

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], { windowsHide: true })
  return stdout.trim()
}

/** trim'siz sürüm — dosya içeriği gibi bayt bayt korunması gereken çıktılar için. */
async function gitRaw(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  })
  return stdout
}

/** HEAD'deki dosya içeriği; yeni (HEAD'de olmayan) dosyalar için boş döner. */
export async function gitShowHead(dir: string, relPath: string): Promise<string> {
  try {
    return await gitRaw(dir, 'show', `HEAD:${relPath.replace(/\\/g, '/')}`)
  } catch {
    return ''
  }
}

/** Çalışma kopyasındaki değişen dosyaların listesi (untracked dahil). */
export async function statusFiles(dir: string): Promise<string[]> {
  try {
    const out = await git(dir, 'status', '--porcelain')
    return out
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const path = line.slice(3).trim()
        return path.includes(' -> ') ? path.split(' -> ')[1] : path
      })
  } catch {
    return []
  }
}

function errMessage(e: unknown): string {
  // git hataları stderr'e yazar; execFile bunu error nesnesine koyar.
  const any = e as { stderr?: string; message?: string }
  return (any.stderr || any.message || String(e)).trim()
}

export async function gitInfo(dir: string): Promise<GitInfo> {
  try {
    const root = await git(dir, 'rev-parse', '--show-toplevel')
    const branch = await git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')
    return { isRepo: true, root, branch }
  } catch {
    return { isRepo: false }
  }
}

export async function worktreeList(root: string): Promise<WorktreeInfo[]> {
  try {
    const out = await git(root, 'worktree', 'list', '--porcelain')
    const items: WorktreeInfo[] = []
    let current: WorktreeInfo | null = null
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current) items.push(current)
        current = { path: line.slice('worktree '.length) }
      } else if (line.startsWith('branch ') && current) {
        current.branch = line.slice('branch '.length).replace('refs/heads/', '')
      }
    }
    if (current) items.push(current)
    // İlk kayıt ana çalışma kopyasıdır; yalnızca ek worktree'leri döndür.
    return items.slice(1)
  } catch {
    return []
  }
}

/** Görev başlığından güvenli bir dal/klasör adı üretir (Türkçe karakterler dahil). */
function slugify(title: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' }
  const slug = title
    .toLowerCase()
    .replace(/[çğıöşü]/g, (c) => map[c])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return slug || 'gorev'
}

/**
 * Görev için izole bir worktree oluşturur.
 * Worktree'ler deponun YANINDA tutulur: `<repo>.worktrees/<slug>` —
 * depo içinde tutulsalar untracked kirlilik yaratırlardı.
 */
export async function worktreeAdd(projectDir: string, title: string): Promise<WorktreeAddResult> {
  try {
    const info = await gitInfo(projectDir)
    if (!info.isRepo || !info.root) {
      return { ok: false, error: 'Bu klasör bir git deposu değil.' }
    }
    const root = info.root
    const slug = `${slugify(title)}-${Math.random().toString(36).slice(2, 6)}`
    const base = join(dirname(root), `${basename(root)}.worktrees`)
    await fs.mkdir(base, { recursive: true })
    const path = join(base, slug)
    const branch = `task/${slug}`
    await git(root, 'worktree', 'add', '-b', branch, path)
    return { ok: true, path, branch }
  } catch (e) {
    return { ok: false, error: errMessage(e) }
  }
}

export async function worktreeRemove(
  root: string,
  path: string,
  force: boolean
): Promise<WorktreeRemoveResult> {
  try {
    const args = ['worktree', 'remove']
    if (force) args.push('--force')
    args.push(path)
    await git(root, ...args)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: errMessage(e) }
  }
}

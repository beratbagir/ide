import { useCallback, useEffect, useState } from 'react'
import type { FsEntry, GitInfo, WorktreeInfo } from '../../../shared/ipc'

export interface SidebarWorkspaceItem {
  id: string
  name: string
  paneCount: number
  active: boolean
}

export interface SidebarProjectItem {
  id: string
  name: string
  paneCount: number
  active: boolean
  workspaces: SidebarWorkspaceItem[]
}

interface Props {
  projectDir: string
  /** Değeri her değiştiğinde git bölümü tazelenir (örn. yeni worktree oluşunca). */
  refreshToken: number
  /** Proje/alan listesi (BridgeMind tarzı sol liste). */
  projects: SidebarProjectItem[]
  onSelectProject: (id: string) => void
  onSelectWorkspace: (projectId: string, wsId: string) => void
  /** Verilen klasörde yeni bir terminal paneli açar. */
  onOpenPane: (dir: string) => void
  /** Dosyayı editörde açar. */
  onOpenFile: (path: string) => void
}

function basename(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

export function Sidebar({
  projectDir,
  refreshToken,
  projects,
  onSelectProject,
  onSelectWorkspace,
  onOpenPane,
  onOpenFile
}: Props): JSX.Element {
  const [children, setChildren] = useState<Map<string, FsEntry[]>>(new Map())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [git, setGit] = useState<GitInfo>({ isRepo: false })
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([])

  const loadDir = useCallback(async (dir: string) => {
    const entries = await window.api.fsList(dir)
    setChildren((prev) => new Map(prev).set(dir, entries))
  }, [])

  const refreshGit = useCallback(async () => {
    const info = await window.api.gitInfo(projectDir)
    setGit(info)
    setWorktrees(info.isRepo && info.root ? await window.api.worktreeList(info.root) : [])
  }, [projectDir])

  const refreshAll = useCallback(() => {
    setChildren(new Map())
    setExpanded(new Set())
    if (projectDir) {
      void loadDir(projectDir)
      void refreshGit()
    }
  }, [projectDir, loadDir, refreshGit])

  // Proje klasörü değişince ağacı sıfırla; token değişince git'i tazele.
  useEffect(() => refreshAll(), [projectDir]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (projectDir) void refreshGit()
  }, [refreshToken, projectDir, refreshGit])

  const toggleDir = (dir: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(dir)) {
        next.delete(dir)
      } else {
        next.add(dir)
        if (!children.has(dir)) void loadDir(dir)
      }
      return next
    })
  }

  const removeWorktree = async (wt: WorktreeInfo): Promise<void> => {
    if (!git.root) return
    const res = await window.api.worktreeRemove(git.root, wt.path, false)
    if (!res.ok) {
      const force = window.confirm(
        `Worktree kaldırılamadı:\n${res.error}\n\nKaydedilmemiş değişiklikler silinerek ZORLA kaldırılsın mı?`
      )
      if (force) {
        const forced = await window.api.worktreeRemove(git.root, wt.path, true)
        if (!forced.ok) window.alert(`Zorla kaldırma da başarısız:\n${forced.error}`)
      }
    }
    void refreshGit()
  }

  const renderTree = (dir: string, depth: number): JSX.Element[] => {
    const entries = children.get(dir) ?? []
    return entries.map((entry) => (
      <div key={entry.path}>
        <div
          className={`tree-row${entry.isDir ? ' tree-dir' : ' tree-file'}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => (entry.isDir ? toggleDir(entry.path) : onOpenFile(entry.path))}
          title={entry.path}
        >
          <span className="tree-icon">
            {entry.isDir ? (expanded.has(entry.path) ? '▾' : '▸') : '·'}
          </span>
          <span className="tree-name">{entry.name}</span>
        </div>
        {entry.isDir && expanded.has(entry.path) && renderTree(entry.path, depth + 1)}
      </div>
    ))
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-section sidebar-projects">
        <header className="sidebar-header">
          <span>Projeler · {projects.length}</span>
        </header>
        <div className="prj-list">
          {projects.map((p, i) => (
            <div key={p.id}>
              <div
                className={`prj-row${p.active ? ' prj-row-active' : ''}`}
                title={p.name}
                onClick={() => onSelectProject(p.id)}
              >
                <span className={`prj-icon prj-icon-${i % 4}`}>▣</span>
                <span className="prj-name">{p.name}</span>
                <span className="prj-count">{p.paneCount}</span>
              </div>
              {p.active &&
                p.workspaces.map((w) => (
                  <div
                    key={w.id}
                    className={`prj-ws-row${w.active ? ' prj-ws-active' : ''}`}
                    onClick={() => onSelectWorkspace(p.id, w.id)}
                  >
                    <span className="prj-ws-name">{w.name}</span>
                    <span className="prj-count">{w.paneCount}</span>
                  </div>
                ))}
            </div>
          ))}
        </div>
      </div>

      <div className="sidebar-section sidebar-tree">
        <header className="sidebar-header">
          <span title={projectDir}>{basename(projectDir)}</span>
          <button className="icon-btn" title="Ağacı yenile" onClick={refreshAll}>
            ⟳
          </button>
        </header>
        <div className="tree">{projectDir && renderTree(projectDir, 0)}</div>
      </div>

      <div className="sidebar-section sidebar-git">
        <header className="sidebar-header">
          <span>Git</span>
        </header>
        {git.isRepo ? (
          <div className="git-body">
            <div className="git-branch" title="Aktif dal">
              🌿 {git.branch}
            </div>
            <div className="git-wt-title">Worktree'ler ({worktrees.length})</div>
            {worktrees.length === 0 && (
              <div className="git-empty">Yok — görevde "worktree'de çalıştır"ı işaretle.</div>
            )}
            {worktrees.map((wt) => (
              <div key={wt.path} className="git-wt" title={wt.path}>
                <span className="git-wt-name">{wt.branch ?? basename(wt.path)}</span>
                <span className="pane-actions">
                  <button
                    className="icon-btn"
                    title="Bu worktree'de panel aç"
                    onClick={() => onOpenPane(wt.path)}
                  >
                    ▣
                  </button>
                  <button
                    className="icon-btn icon-btn-danger"
                    title="Worktree'yi kaldır"
                    onClick={() => void removeWorktree(wt)}
                  >
                    ✕
                  </button>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="git-empty">Bu klasör bir git deposu değil.</div>
        )}
      </div>
    </aside>
  )
}

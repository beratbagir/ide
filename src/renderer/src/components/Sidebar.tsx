import { useCallback, useEffect, useState } from 'react'
import type {
  FsEntry,
  GitInfo,
  ProjectPolicyView,
  PromptTemplate,
  WorktreeInfo
} from '../../../shared/ipc'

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
  /** Şablon içeriğini aktif panele yazar (B1). */
  onUsePrompt: (path: string) => void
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
  onOpenFile,
  onUsePrompt
}: Props): JSX.Element {
  const [children, setChildren] = useState<Map<string, FsEntry[]>>(new Map())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [git, setGit] = useState<GitInfo>({ isRepo: false })
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([])
  const [prompts, setPrompts] = useState<PromptTemplate[]>([])
  const [policy, setPolicy] = useState<ProjectPolicyView | null>(null)
  // Katlanabilir bölümler — güç kullanıcı bölümleri kapalı başlar,
  // dosya ağacı nefes alır (anlaşılırlık > yoğunluk).
  const [open, setOpen] = useState<Record<string, boolean>>({
    projects: true,
    policy: false,
    prompts: false,
    tree: true,
    git: true
  })
  const toggleSection = (key: string): void =>
    setOpen((prev) => ({ ...prev, [key]: !prev[key] }))

  const refreshPrompts = useCallback(async () => {
    setPrompts(projectDir ? await window.api.promptsList(projectDir) : [])
    setPolicy(projectDir ? await window.api.policyGet(projectDir) : null)
  }, [projectDir])

  useEffect(() => {
    void refreshPrompts()
  }, [refreshPrompts])

  /** Politika dosyasını (yoksa şablonla oluşturup) editörde açar. */
  const editPolicy = async (): Promise<void> => {
    const view = await window.api.policyInit(projectDir)
    setPolicy(view)
    onOpenFile(view.path)
  }

  /** Yeni boş şablon oluşturup editörde açar. */
  const newPrompt = async (): Promise<void> => {
    const name = `sablon-${prompts.length + 1}`
    const path = `${projectDir}/.workspace/prompts/${name}.md`
    const res = await window.api.fsWrite(
      path,
      'Buraya ekip şablonunu yaz.\n\nİlke: sabit içerik başta, görev-özel boşluklar sonda (cache dostu).\n'
    )
    if (!res.ok) {
      window.alert(`Şablon oluşturulamadı:\n${res.error}`)
      return
    }
    await refreshPrompts()
    onOpenFile(path)
  }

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
          <span className="sidebar-toggle" onClick={() => toggleSection('projects')}>
            <span className="sidebar-chevron">{open.projects ? '▾' : '▸'}</span>
            Projeler · {projects.length}
          </span>
        </header>
        {open.projects && (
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
        )}
      </div>

      <div className="sidebar-section sidebar-tree">
        <header className="sidebar-header">
          <span className="sidebar-toggle" onClick={() => toggleSection('tree')} title={projectDir}>
            <span className="sidebar-chevron">{open.tree ? '▾' : '▸'}</span>
            Dosyalar · {basename(projectDir)}
          </span>
          {open.tree && (
            <button className="icon-btn" title="Ağacı yenile" onClick={refreshAll}>
              ⟳
            </button>
          )}
        </header>
        {open.tree && <div className="tree">{projectDir && renderTree(projectDir, 0)}</div>}
      </div>

      <div className="sidebar-section sidebar-policy">
        <header className="sidebar-header">
          <span
            className="sidebar-toggle"
            onClick={() => toggleSection('policy')}
            title=".workspace/policy.json — kalite kapısı + DoD + model politikası"
          >
            <span className="sidebar-chevron">{open.policy ? '▾' : '▸'}</span>
            🛡 Politika
          </span>
          {open.policy && (
            <button
              className="icon-btn"
              title={policy?.exists ? 'Politikayı düzenle' : 'Varsayılan politika oluştur ve düzenle'}
              onClick={() => void editPolicy()}
            >
              ✎
            </button>
          )}
        </header>
        {!open.policy ? null : policy?.exists ? (
          <div className="policy-body">
            <div className="policy-row">
              Kalite kapısı:{' '}
              <b className={policy.gateEnabled ? 'policy-on' : 'policy-off'}>
                {policy.gateEnabled ? 'açık' : 'kapalı'}
              </b>
            </div>
            {policy.checkNames.length > 0 && (
              <div className="policy-row" title="Tanımlı kontroller">
                Kontroller: {policy.checkNames.join(', ')}
              </div>
            )}
            {policy.modelPolicy && (
              <div className="policy-row">
                Model: {policy.modelPolicy.mode === 'enforce' ? 'zorunlu' : 'öneri'}
                {policy.modelPolicy.default ? ` · vars. ${policy.modelPolicy.default}` : ''}
              </div>
            )}
          </div>
        ) : (
          <div className="git-empty">Politika yok — ✎ ile şablondan oluştur.</div>
        )}
      </div>

      <div className="sidebar-section sidebar-prompts">
        <header className="sidebar-header">
          <span
            className="sidebar-toggle"
            onClick={() => toggleSection('prompts')}
            title=".workspace/prompts/ — git'e commit edilir, ekiple paylaşılır"
          >
            <span className="sidebar-chevron">{open.prompts ? '▾' : '▸'}</span>
            💡 Prompt kütüphanesi
          </span>
          {open.prompts && (
          <span className="pane-actions">
            <button
              className="icon-btn"
              title="Karar günlüğünü aç (.workspace/karar-gunlugu.md) — ajanların kalıcı karar/bağlam dosyası"
              onClick={() =>
                void window.api.decisionLogInit(projectDir).then((p) => onOpenFile(p))
              }
            >
              📓
            </button>
            <button className="icon-btn" title="Yeni şablon" onClick={() => void newPrompt()}>
              ＋
            </button>
            <button className="icon-btn" title="Listeyi yenile" onClick={() => void refreshPrompts()}>
              ⟳
            </button>
          </span>
          )}
        </header>
        {!open.prompts ? null : prompts.length === 0 ? (
          <div className="git-empty">
            Şablon yok.{' '}
            <button
              className="btn prompt-seed"
              title="Küratörlü başlangıç şablonlarını (.workspace/prompts/) oluştur"
              onClick={() =>
                void window.api.promptsSeed(projectDir).then(setPrompts)
              }
            >
              ✦ Örnekleri ekle
            </button>
          </div>
        ) : (
          prompts.map((p) => (
            <div key={p.path} className="git-wt" title={p.path}>
              <span className="git-wt-name">{p.name}</span>
              <span className="pane-actions">
                <button
                  className="icon-btn"
                  title="Şablonu aktif panele yaz"
                  onClick={() => onUsePrompt(p.path)}
                >
                  ▶
                </button>
                <button className="icon-btn" title="Editörde düzenle" onClick={() => onOpenFile(p.path)}>
                  ✎
                </button>
              </span>
            </div>
          ))
        )}
      </div>

      <div className="sidebar-section sidebar-git">
        <header className="sidebar-header">
          <span className="sidebar-toggle" onClick={() => toggleSection('git')}>
            <span className="sidebar-chevron">{open.git ? '▾' : '▸'}</span>
            🌿 Git{git.isRepo && git.branch ? ` · ${git.branch}` : ''}
          </span>
        </header>
        {!open.git ? null : git.isRepo ? (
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

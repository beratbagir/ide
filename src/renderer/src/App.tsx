import { useCallback, useEffect, useRef, useState } from 'react'
import { TerminalPane } from './components/TerminalPane'
import { Board } from './components/Board'
import { Sidebar } from './components/Sidebar'
import { SwarmView } from './components/SwarmView'
import { EditorPanel, type EditorRequest } from './components/EditorPanel'
import type { Swarm, Task, TaskStatus } from '../../shared/ipc'

interface Workspace {
  id: string
  name: string
  projectDir: string
}

interface Pane {
  id: string
  wsId: string
  cwd: string
  title: string
  /** Panel açıldığında kabukta otomatik çalıştırılacak komut. */
  autoCmd?: string
}

type View = 'terminals' | 'board' | 'swarm' | 'editor'

const MAX_PANES = 6 // çalışma alanı başına
const THEMES = [
  { key: 'mocha', label: 'Mocha (koyu)' },
  { key: 'latte', label: 'Latte (açık)' },
  { key: 'nord', label: 'Nord' }
]

/** Panel sayısına göre ızgara sütun sayısı. */
function gridColumns(count: number): number {
  if (count <= 1) return 1
  if (count <= 4) return 2
  return 3
}

let paneCounter = 0
function nextPaneTitle(): string {
  paneCounter += 1
  return `Panel ${paneCounter}`
}

function basename(dir: string): string {
  return dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir
}

/**
 * Görev metninden, role göre çerçevelenmiş ve PowerShell'de güvenli bir
 * `claude '<prompt>'` komutu üretir. Tek tırnak içinde her şey literaldir;
 * içerideki tek tırnaklar ikilenir.
 */
function buildClaudeCommand(task: Task): string {
  let text = `${task.title}${task.description ? ' — ' + task.description : ''}`

  if (task.role === 'builder') {
    const files =
      task.ownedFiles && task.ownedFiles.length > 0
        ? ` SADECE şu dosyalara dokunabilirsin (dosya sahipliği kuralı): ${task.ownedFiles.join(', ')}. Bu listede olmayan hiçbir dosyayı değiştirme; gerekiyorsa durup bildir.`
        : ''
    text = `Rolün: BUILDER. Görevin yalnızca aşağıdaki işi yapmak.${files} İş bitince değişiklikleri commit'le. Görev: ${text}`
  } else if (task.role === 'scout') {
    text = `Rolün: SCOUT. SALT-OKUNUR keşif/araştırma yap — hiçbir dosyayı değiştirme, hiçbir komutla durum bozma. Sonunda bulgularını madde madde raporla. Görev: ${text}`
  }

  const prompt = text.replace(/\r?\n/g, ' ').replace(/'/g, "''")
  return `claude '${prompt}'`
}

export default function App(): JSX.Element {
  const [view, setView] = useState<View>('terminals')
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [activeWsId, setActiveWsId] = useState<string>('')
  const [panes, setPanes] = useState<Pane[]>([])
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [swarms, setSwarms] = useState<Swarm[]>([])
  const [theme, setTheme] = useState('mocha')
  const stateLoaded = useRef(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [gitRefreshToken, setGitRefreshToken] = useState(0)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [mergingId, setMergingId] = useState<string | null>(null)
  const [planningSwarm, setPlanningSwarm] = useState(false)
  const [editorRequest, setEditorRequest] = useState<EditorRequest | null>(null)
  const editorSeq = useRef(0)
  const panesRef = useRef<Pane[]>([])
  const activeWsRef = useRef('')

  useEffect(() => {
    panesRef.current = panes
  }, [panes])
  useEffect(() => {
    activeWsRef.current = activeWsId
  }, [activeWsId])

  const activeWs = workspaces.find((w) => w.id === activeWsId) ?? null
  const projectDir = activeWs?.projectDir ?? ''
  const visiblePanes = panes.filter((p) => p.wsId === activeWsId)

  // Açılışta: kayıtlı durumu yükle; yoksa ev dizininde tek alanlı başla.
  useEffect(() => {
    void Promise.all([window.api.homeDir(), window.api.stateLoad()]).then(([home, state]) => {
      setTasks(state.tasks)
      setSwarms(state.swarms)
      if (state.ui?.theme) setTheme(state.ui.theme)
      if (state.ui?.sidebarOpen !== undefined) setSidebarOpen(state.ui.sidebarOpen)

      const saved = state.ui?.workspaces
      if (saved && saved.length > 0) {
        // Oturumu geri yükle: alanlar + panelleri (pty'ler yeniden açılır).
        const wss: Workspace[] = saved.map((w) => ({
          id: w.id,
          name: w.name,
          projectDir: w.projectDir
        }))
        const restoredPanes: Pane[] = saved.flatMap((w) =>
          w.panes.map((p) => ({
            id: crypto.randomUUID(),
            wsId: w.id,
            cwd: p.cwd,
            title: p.title
          }))
        )
        const active =
          state.ui?.activeWorkspaceId && wss.some((w) => w.id === state.ui!.activeWorkspaceId)
            ? state.ui.activeWorkspaceId
            : wss[0].id
        setWorkspaces(wss)
        setPanes(restoredPanes)
        setActiveWsId(active)
        const firstVisible = restoredPanes.find((p) => p.wsId === active)
        setFocusedId(firstVisible?.id ?? null)
        paneCounter = restoredPanes.length
      } else {
        const ws: Workspace = { id: crypto.randomUUID(), name: basename(home), projectDir: home }
        const first: Pane = {
          id: crypto.randomUUID(),
          wsId: ws.id,
          cwd: home,
          title: nextPaneTitle()
        }
        setWorkspaces([ws])
        setActiveWsId(ws.id)
        setPanes([first])
        setFocusedId(first.id)
      }
      stateLoaded.current = true
    })
  }, [])

  // Durum her değiştiğinde diske yaz (görevler + swarm'lar + UI oturumu).
  useEffect(() => {
    if (!stateLoaded.current) return
    void window.api.stateSave({
      tasks,
      swarms,
      ui: {
        theme,
        sidebarOpen,
        activeWorkspaceId: activeWsId,
        workspaces: workspaces.map((w) => ({
          ...w,
          panes: panes
            .filter((p) => p.wsId === w.id)
            .map((p) => ({ cwd: p.cwd, title: p.title }))
        }))
      }
    })
  }, [tasks, swarms, theme, sidebarOpen, activeWsId, workspaces, panes])

  // Temayı gövdeye uygula (CSS değişkenleri [data-theme] ile değişir).
  useEffect(() => {
    document.body.dataset.theme = theme
  }, [theme])

  // ── Paneller ─────────────────────────────────────

  const addPaneAt = useCallback((cwd: string) => {
    const wsId = activeWsRef.current
    setPanes((prev) => {
      if (prev.filter((p) => p.wsId === wsId).length >= MAX_PANES) return prev
      const pane: Pane = { id: crypto.randomUUID(), wsId, cwd, title: nextPaneTitle() }
      setFocusedId(pane.id)
      return [...prev, pane]
    })
    setView('terminals')
  }, [])

  const addPane = useCallback(() => addPaneAt(projectDir), [addPaneAt, projectDir])

  const closePane = useCallback((id: string) => {
    setPanes((prev) => {
      const closing = prev.find((p) => p.id === id)
      const next = prev.filter((p) => p.id !== id)
      const sameWs = next.filter((p) => p.wsId === closing?.wsId)
      setFocusedId((f) => (f === id ? (sameWs[sameWs.length - 1]?.id ?? null) : f))
      return next
    })
    // Panele bağlı "Devam"daki görev varsa incelemeye taşı.
    setTasks((prev) =>
      prev.map((t) =>
        t.paneId === id && t.status === 'in_progress'
          ? { ...t, status: 'review', paneId: undefined, updatedAt: Date.now() }
          : t
      )
    )
  }, [])

  // ── Çalışma alanları ─────────────────────────────

  const addWorkspace = useCallback(async () => {
    const dir = await window.api.pickFolder()
    if (!dir) return
    const ws: Workspace = { id: crypto.randomUUID(), name: basename(dir), projectDir: dir }
    const pane: Pane = { id: crypto.randomUUID(), wsId: ws.id, cwd: dir, title: nextPaneTitle() }
    setWorkspaces((prev) => [...prev, ws])
    setPanes((prev) => [...prev, pane])
    setActiveWsId(ws.id)
    setFocusedId(pane.id)
    setView('terminals')
  }, [])

  const switchWorkspace = useCallback(
    (id: string) => {
      setActiveWsId(id)
      const wsPanes = panesRef.current.filter((p) => p.wsId === id)
      setFocusedId(wsPanes[wsPanes.length - 1]?.id ?? null)
    },
    []
  )

  const closeWorkspace = useCallback(
    (id: string) => {
      if (workspaces.length <= 1) return
      const wsPanes = panesRef.current.filter((p) => p.wsId === id)
      if (
        wsPanes.length > 0 &&
        !window.confirm('Bu çalışma alanındaki tüm terminaller kapatılacak — devam?')
      )
        return
      setPanes((prev) => prev.filter((p) => p.wsId !== id))
      setWorkspaces((prev) => {
        const next = prev.filter((w) => w.id !== id)
        if (activeWsRef.current === id && next.length > 0) {
          setActiveWsId(next[next.length - 1].id)
          const np = panesRef.current.filter(
            (p) => p.wsId === next[next.length - 1].id && p.wsId !== id
          )
          setFocusedId(np[np.length - 1]?.id ?? null)
        }
        return next
      })
    },
    [workspaces.length]
  )

  const pickFolder = useCallback(async () => {
    const dir = await window.api.pickFolder()
    if (!dir) return
    // Aktif çalışma alanının projesini değiştir.
    setWorkspaces((prev) =>
      prev.map((w) =>
        w.id === activeWsRef.current ? { ...w, projectDir: dir, name: basename(dir) } : w
      )
    )
  }, [])

  // ── Kanban eylemleri ─────────────────────────────

  const addTask = useCallback((task: Task) => {
    setTasks((prev) => [...prev, task])
  }, [])

  const deleteTask = useCallback((id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const moveTask = useCallback((id: string, status: TaskStatus) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === id && t.status !== status ? { ...t, status, updatedAt: Date.now() } : t
      )
    )
  }, [])

  const startTask = useCallback(async (task: Task) => {
    const wsId = activeWsRef.current
    // Not: ardışık toplu başlatmalarda güncel sayı için ref kullanılır.
    if (panesRef.current.filter((p) => p.wsId === wsId).length >= MAX_PANES) return

    // İzolasyon istendiyse görev için worktree oluştur.
    let cwd = task.projectDir
    let worktreePath: string | undefined
    let branch: string | undefined
    if (task.useWorktree) {
      const res = await window.api.worktreeAdd(task.projectDir, task.title)
      if (res.ok && res.path) {
        cwd = res.path
        worktreePath = res.path
        branch = res.branch
        setGitRefreshToken((t) => t + 1)
      } else {
        window.alert(
          `Worktree oluşturulamadı:\n${res.error}\n\nGörev, proje klasöründe (izolasyonsuz) başlatılacak.`
        )
      }
    }

    const pane: Pane = {
      id: crypto.randomUUID(),
      wsId,
      cwd,
      title: task.title,
      autoCmd: buildClaudeCommand(task)
    }
    setPanes((prev) => [...prev, pane])
    setFocusedId(pane.id)
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? {
              ...t,
              status: 'in_progress',
              paneId: pane.id,
              worktreePath,
              branch,
              updatedAt: Date.now()
            }
          : t
      )
    )
    setView('terminals')
  }, [])

  // ── Swarm / inceleme kapısı ──────────────────────

  /** Coordinator'a planlatır; swarm kaydı + alt görevleri oluşturur. */
  const swarmPlan = useCallback(
    async (prompt: string, dir: string): Promise<string | null> => {
      setPlanningSwarm(true)
      try {
        const res = await window.api.swarmPlan(dir, prompt)
        if (!res.ok || !res.subtasks) return res.error ?? 'Bilinmeyen hata.'

        // Dosya sahipliği çakışması kontrolü (koordinatöre güven ama doğrula).
        const seen = new Map<string, string>()
        const conflicts: string[] = []
        for (const st of res.subtasks) {
          for (const f of st.files) {
            const key = f.replace(/\\/g, '/').toLowerCase()
            const owner = seen.get(key)
            if (owner && owner !== st.title) conflicts.push(`${f} → "${owner}" ve "${st.title}"`)
            else seen.set(key, st.title)
          }
        }
        if (conflicts.length > 0) {
          return `Koordinatör dosya sahipliği kuralını ihlal etti:\n${conflicts.join('\n')}\nTekrar deneyin.`
        }

        const swarmId = crypto.randomUUID()
        const now = Date.now()
        setSwarms((prev) => [
          ...prev,
          { id: swarmId, mission: prompt, projectDir: dir, createdAt: now }
        ])
        setTasks((prev) => [
          ...prev,
          ...res.subtasks!.map((st) => ({
            id: crypto.randomUUID(),
            title: st.title,
            description: st.description,
            projectDir: dir,
            status: 'backlog' as TaskStatus,
            role: 'builder' as const,
            ownedFiles: st.files,
            useWorktree: true,
            swarmId,
            createdAt: now,
            updatedAt: now
          }))
        ])
        return null
      } finally {
        setPlanningSwarm(false)
      }
    },
    []
  )

  /** Aktif swarm (en son oluşturulan) ve görevleri. */
  const activeSwarm = swarms.length > 0 ? swarms[swarms.length - 1] : null
  const swarmTasks = activeSwarm ? tasks.filter((t) => t.swarmId === activeSwarm.id) : []

  /** Sıradaki swarm görevlerini panel bütçesi elverdiğince sırayla başlat. */
  const startAllSwarm = useCallback(async () => {
    if (!activeSwarm) return
    const queued = tasks.filter((t) => t.swarmId === activeSwarm.id && t.status === 'backlog')
    for (const t of queued) {
      if (panesRef.current.filter((p) => p.wsId === activeWsRef.current).length >= MAX_PANES) break
      await startTask(t)
    }
  }, [activeSwarm, tasks, startTask])

  const deleteSwarm = useCallback(() => {
    if (!activeSwarm) return
    if (
      !window.confirm(
        "Swarm ve tüm görevleri silinsin mi? (Worktree'ler kenar çubuğundan ayrıca kaldırılabilir.)"
      )
    )
      return
    setTasks((prev) => prev.filter((t) => t.swarmId !== activeSwarm.id))
    setSwarms((prev) => prev.filter((s) => s.id !== activeSwarm.id))
  }, [activeSwarm])

  const goToPane = useCallback((task: Task) => {
    if (!task.paneId) return
    const pane = panesRef.current.find((p) => p.id === task.paneId)
    if (pane) setActiveWsId(pane.wsId)
    setFocusedId(task.paneId)
    setView('terminals')
  }, [])

  /** Komut çubuğu: metni hedef panellerin pty'lerine gönderir. */
  const directTo = useCallback((paneIds: string[], text: string) => {
    for (const id of paneIds) {
      window.api.ptyWrite(id, text + '\r')
    }
  }, [])

  // ── Editör ───────────────────────────────────────

  const openFile = useCallback((path: string) => {
    editorSeq.current += 1
    setEditorRequest({ seq: editorSeq.current, kind: 'file', path })
    setView('editor')
  }, [])

  /** Görevin worktree diff'ini yan yana karşılaştırmada açar. */
  const showDiff = useCallback((task: Task) => {
    if (!task.worktreePath) {
      window.alert('Bu görevin worktree kaydı yok — diff yalnızca izole görevlerde gösterilebilir.')
      return
    }
    editorSeq.current += 1
    setEditorRequest({
      seq: editorSeq.current,
      kind: 'diff',
      worktreePath: task.worktreePath,
      title: task.title
    })
    setView('editor')
  }, [])

  /** İnceleme kapısı: Reviewer ajanını görevin worktree'sinde çalıştırır. */
  const reviewTask = useCallback(async (task: Task) => {
    if (!task.worktreePath) {
      window.alert('Bu görevin worktree kaydı yok — inceleme yalnızca izole görevlerde çalışır.')
      return
    }
    setReviewingId(task.id)
    try {
      const res = await window.api.reviewRun({
        projectDir: task.projectDir,
        worktreePath: task.worktreePath,
        title: task.title,
        description: task.description,
        ownedFiles: task.ownedFiles
      })
      if (!res.ok || !res.review) {
        window.alert(`İnceleme başarısız:\n${res.error}`)
        return
      }
      const review = res.review
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, review, updatedAt: Date.now() } : t))
      )
    } finally {
      setReviewingId(null)
    }
  }, [])

  /** Merge — yalnızca Reviewer onayından sonra çağrılabilir. */
  const mergeTask = useCallback(async (task: Task) => {
    if (!task.branch || !task.review?.approve) return
    setMergingId(task.id)
    try {
      const res = await window.api.mergeTask(task.projectDir, task.branch)
      if (!res.ok) {
        window.alert(`Merge başarısız:\n${res.error}`)
        return
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: 'done', updatedAt: Date.now() } : t))
      )
      // Birleşen dalın worktree'si artık gereksiz — sessizce kaldırmayı dene.
      const info = await window.api.gitInfo(task.projectDir)
      if (info.isRepo && info.root && task.worktreePath) {
        await window.api.worktreeRemove(info.root, task.worktreePath, false)
      }
      setGitRefreshToken((t) => t + 1)
    } finally {
      setMergingId(null)
    }
  }, [])

  // ── Klavye kısayolları ───────────────────────────

  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyT') {
        e.preventDefault()
        addPane()
      } else if (e.ctrlKey && e.shiftKey && e.code === 'KeyW') {
        e.preventDefault()
        if (focusedId) closePane(focusedId)
      } else if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const views: Record<string, View> = {
          Digit1: 'terminals',
          Digit2: 'board',
          Digit3: 'swarm',
          Digit4: 'editor'
        }
        const v = views[e.code]
        if (v) {
          e.preventDefault()
          setView(v)
        }
      }
    }
    document.addEventListener('keydown', handler, true)
    return () => document.removeEventListener('keydown', handler, true)
  }, [addPane, closePane, focusedId])

  return (
    <div className="app">
      <header className="toolbar">
        <button
          className={`btn btn-icon${sidebarOpen ? ' btn-toggled' : ''}`}
          title="Kenar çubuğunu aç/kapat"
          onClick={() => setSidebarOpen((v) => !v)}
        >
          ☰
        </button>
        <span className="brand">Agent Workspace</span>
        <nav className="tabs">
          <button
            className={`tab${view === 'terminals' ? ' tab-active' : ''}`}
            title="Ctrl+1"
            onClick={() => setView('terminals')}
          >
            Terminaller
          </button>
          <button
            className={`tab${view === 'board' ? ' tab-active' : ''}`}
            title="Ctrl+2"
            onClick={() => setView('board')}
          >
            Pano
          </button>
          <button
            className={`tab${view === 'swarm' ? ' tab-active' : ''}`}
            title="Ctrl+3"
            onClick={() => setView('swarm')}
          >
            🐝 Swarm
          </button>
          <button
            className={`tab${view === 'editor' ? ' tab-active' : ''}`}
            title="Ctrl+4"
            onClick={() => setView('editor')}
          >
            Editör
          </button>
        </nav>
        <div className="toolbar-project" title="Aktif çalışma alanının proje klasörü">
          <button className="btn" onClick={() => void pickFolder()}>
            📁 Klasör
          </button>
          <span className="project-path">{projectDir}</span>
        </div>
        <div className="toolbar-actions">
          <select
            className="task-form-select"
            value={theme}
            onChange={(e) => setTheme(e.target.value)}
            title="Tema"
          >
            {THEMES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <button
            className="btn btn-primary"
            onClick={addPane}
            disabled={visiblePanes.length >= MAX_PANES}
            title={`Yeni terminal paneli (Ctrl+Shift+T, en çok ${MAX_PANES})`}
          >
            ＋ Panel
          </button>
        </div>
      </header>

      {/* Çalışma alanı şeridi */}
      <div className="ws-strip">
        {workspaces.map((ws) => (
          <div
            key={ws.id}
            className={`ws-tab${ws.id === activeWsId ? ' ws-tab-active' : ''}`}
            title={ws.projectDir}
            onClick={() => switchWorkspace(ws.id)}
          >
            <span className="ws-tab-name">{ws.name}</span>
            <span className="ws-tab-count">
              {panes.filter((p) => p.wsId === ws.id).length}
            </span>
            {workspaces.length > 1 && (
              <button
                className="icon-btn icon-btn-danger"
                title="Çalışma alanını kapat"
                onClick={(e) => {
                  e.stopPropagation()
                  closeWorkspace(ws.id)
                }}
              >
                ✕
              </button>
            )}
          </div>
        ))}
        <button className="btn ws-add" title="Yeni çalışma alanı (klasör seç)" onClick={() => void addWorkspace()}>
          ＋
        </button>
      </div>

      <div className="content">
        {sidebarOpen && (
          <Sidebar
            projectDir={projectDir}
            refreshToken={gitRefreshToken}
            onOpenPane={addPaneAt}
            onOpenFile={openFile}
          />
        )}

        {/* Terminaller: pano açıkken de mount kalır — pty'ler yaşamaya devam eder. */}
        <main
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${gridColumns(visiblePanes.length)}, 1fr)`,
            display: view === 'terminals' ? 'grid' : 'none'
          }}
        >
          {panes.map((pane) => (
            <TerminalPane
              key={pane.id}
              id={pane.id}
              cwd={pane.cwd}
              title={pane.title}
              autoCmd={pane.autoCmd}
              theme={theme}
              hidden={pane.wsId !== activeWsId}
              focused={pane.id === focusedId}
              onFocus={() => setFocusedId(pane.id)}
              onClose={() => closePane(pane.id)}
            />
          ))}
        </main>

        {view === 'board' && (
          <Board
            tasks={tasks}
            defaultDir={projectDir}
            canStart={visiblePanes.length < MAX_PANES}
            reviewingId={reviewingId}
            mergingId={mergingId}
            onAdd={addTask}
            onDelete={deleteTask}
            onMove={moveTask}
            onStart={(task) => void startTask(task)}
            onReview={(task) => void reviewTask(task)}
            onMerge={(task) => void mergeTask(task)}
            onShowDiff={showDiff}
          />
        )}

        {view === 'swarm' && (
          <SwarmView
            swarm={activeSwarm}
            tasks={swarmTasks}
            planning={planningSwarm}
            defaultDir={projectDir}
            canStart={visiblePanes.length < MAX_PANES}
            reviewingId={reviewingId}
            mergingId={mergingId}
            panes={panes.map((p) => ({ id: p.id, title: p.title }))}
            onPlan={swarmPlan}
            onStartTask={(task) => void startTask(task)}
            onStartAll={() => void startAllSwarm()}
            onReview={(task) => void reviewTask(task)}
            onMerge={(task) => void mergeTask(task)}
            onDeleteTask={deleteTask}
            onDeleteSwarm={deleteSwarm}
            onGoToPane={goToPane}
            onDirect={directTo}
            onShowDiff={showDiff}
          />
        )}

        {/* Editör: sekme değişince unmount edilmez — açık dosyalar korunur. */}
        <EditorPanel request={editorRequest} visible={view === 'editor'} />
      </div>
    </div>
  )
}

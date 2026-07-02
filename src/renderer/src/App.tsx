import { useCallback, useEffect, useRef, useState } from 'react'
import { TerminalPane } from './components/TerminalPane'
import { Board } from './components/Board'
import { Sidebar } from './components/Sidebar'
import type { Task, TaskStatus } from '../../shared/ipc'

interface Pane {
  id: string
  cwd: string
  title: string
  /** Panel açıldığında kabukta otomatik çalıştırılacak komut. */
  autoCmd?: string
}

type View = 'terminals' | 'board'

const MAX_PANES = 6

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
  const [panes, setPanes] = useState<Pane[]>([])
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [projectDir, setProjectDir] = useState<string>('')
  const [tasks, setTasks] = useState<Task[]>([])
  const tasksLoaded = useRef(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [gitRefreshToken, setGitRefreshToken] = useState(0)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [mergingId, setMergingId] = useState<string | null>(null)

  // Açılışta: ev dizini, kayıtlı görevler ve ilk panel.
  useEffect(() => {
    void Promise.all([window.api.homeDir(), window.api.tasksLoad()]).then(
      ([home, savedTasks]) => {
        setProjectDir(home)
        setTasks(savedTasks)
        tasksLoaded.current = true
        const first: Pane = { id: crypto.randomUUID(), cwd: home, title: nextPaneTitle() }
        setPanes([first])
        setFocusedId(first.id)
      }
    )
  }, [])

  // Görevler her değiştiğinde diske yaz.
  useEffect(() => {
    if (tasksLoaded.current) void window.api.tasksSave(tasks)
  }, [tasks])

  const addPaneAt = useCallback((cwd: string) => {
    setPanes((prev) => {
      if (prev.length >= MAX_PANES) return prev
      const pane: Pane = { id: crypto.randomUUID(), cwd, title: nextPaneTitle() }
      setFocusedId(pane.id)
      return [...prev, pane]
    })
    setView('terminals')
  }, [])

  const addPane = useCallback(() => addPaneAt(projectDir), [addPaneAt, projectDir])

  const closePane = useCallback((id: string) => {
    setPanes((prev) => {
      const next = prev.filter((p) => p.id !== id)
      setFocusedId((f) => (f === id ? (next[next.length - 1]?.id ?? null) : f))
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

  const pickFolder = useCallback(async () => {
    const dir = await window.api.pickFolder()
    if (dir) setProjectDir(dir)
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
      prev.map((t) => (t.id === id && t.status !== status ? { ...t, status, updatedAt: Date.now() } : t))
    )
  }, [])

  const startTask = useCallback(
    async (task: Task) => {
      if (panes.length >= MAX_PANES) return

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
    },
    [panes.length]
  )

  // ── Swarm / inceleme kapısı ──────────────────────

  /** Coordinator'a planlatır; dönen alt görevleri panoya ekler. */
  const swarmPlan = useCallback(
    async (prompt: string, dir: string): Promise<string | null> => {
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
    },
    []
  )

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
        prev.map((t) =>
          t.id === task.id ? { ...t, status: 'done', updatedAt: Date.now() } : t
        )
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
            onClick={() => setView('terminals')}
          >
            Terminaller
          </button>
          <button
            className={`tab${view === 'board' ? ' tab-active' : ''}`}
            onClick={() => setView('board')}
          >
            Pano
          </button>
        </nav>
        <div className="toolbar-project" title="Yeni paneller bu klasörde açılır">
          <button className="btn" onClick={pickFolder}>
            📁 Klasör
          </button>
          <span className="project-path">{projectDir}</span>
        </div>
        <div className="toolbar-actions">
          <button
            className="btn btn-primary"
            onClick={addPane}
            disabled={panes.length >= MAX_PANES}
            title={`Yeni terminal paneli (en çok ${MAX_PANES})`}
          >
            ＋ Panel
          </button>
        </div>
      </header>

      <div className="content">
        {sidebarOpen && (
          <Sidebar
            projectDir={projectDir}
            refreshToken={gitRefreshToken}
            onOpenPane={addPaneAt}
          />
        )}

        {/* Terminaller: pano açıkken de mount kalır — pty'ler yaşamaya devam eder. */}
        <main
          className="grid"
          style={{
            gridTemplateColumns: `repeat(${gridColumns(panes.length)}, 1fr)`,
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
            canStart={panes.length < MAX_PANES}
            reviewingId={reviewingId}
            mergingId={mergingId}
            onAdd={addTask}
            onDelete={deleteTask}
            onMove={moveTask}
            onStart={(task) => void startTask(task)}
            onSwarm={swarmPlan}
            onReview={(task) => void reviewTask(task)}
            onMerge={(task) => void mergeTask(task)}
          />
        )}
      </div>
    </div>
  )
}

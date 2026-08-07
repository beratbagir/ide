import { useCallback, useEffect, useRef, useState } from 'react'
import { TerminalPane } from './components/TerminalPane'
import { Board } from './components/Board'
import { Sidebar } from './components/Sidebar'
import { SwarmView } from './components/SwarmView'
import { EditorPanel, type EditorRequest } from './components/EditorPanel'
import { AnalyticsDashboard } from './components/AnalyticsDashboard'
import { CoachingCards } from './components/CoachingCard'
import { Onboarding } from './components/Onboarding'
import { GraphView } from './components/GraphView'
import swarmistLogo from './assets/swarmist.svg'
import type { ModelPolicy, Swarm, Task, TaskStatus, TaskType } from '../../shared/ipc'

/** Proje = bir klasör. Her proje birden çok çalışma alanı barındırır. */
interface Project {
  id: string
  name: string
  dir: string
  activeWsId: string
}

/** Çalışma alanı = proje içinde isimlendirilmiş bir panel takımı. */
interface Workspace {
  id: string
  projectId: string
  name: string
}

interface Pane {
  id: string
  wsId: string
  cwd: string
  title: string
  /** Panel açıldığında kabukta otomatik çalıştırılacak komut. */
  autoCmd?: string
  /** Panel bir göreve bağlıysa — telemetri etiketi (workspace.task_id). */
  taskId?: string
  taskType?: TaskType
  /** Ajan için çözülen model (denetim izine düşer). */
  model?: string
  /** Görev, graf hazır bir projede mi başladı? (A/B telemetri etiketi) */
  graph?: boolean
}

type View = 'terminals' | 'board' | 'swarm' | 'editor' | 'analytics' | 'graph'

const MAX_PANES = 8 // çalışma alanı başına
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
 * Model yönlendirme (C1): görev için kullanılacak modeli politikaya göre
 * çözer. 'enforce' → politika kazanır; 'suggest' → açık seçim kazanır,
 * yoksa öneri yalnızca arayüzde gösterilir (komuta yazılmaz).
 */
function resolveModel(
  policy: ModelPolicy | null,
  taskType: TaskType | undefined,
  explicit: string | undefined
): { model?: string; suggested?: string } {
  const fromPolicy = policy
    ? (policy.byTaskType?.[taskType ?? 'feature'] ?? policy.default)
    : undefined
  if (policy?.mode === 'enforce' && fromPolicy) return { model: fromPolicy }
  if (explicit) return { model: explicit }
  if (policy?.mode === 'suggest' && fromPolicy) return { suggested: fromPolicy }
  return {}
}

/** Model adını komut satırı için süz (yalnızca güvenli karakterler). */
function safeModel(m: string): string {
  return m.replace(/[^A-Za-z0-9._-]/g, '')
}

/**
 * Görev metninden, role göre çerçevelenmiş ajan PROMPT'unu üretir.
 * Prompt terminale yazılmaz — dosyaya kaydedilir ve panele yalnızca kısa
 * bir `claude "$(cat <dosya>)"` komutu gönderilir; uzunluk sorunu olmaz.
 */
function buildClaudePrompt(task: Task, decisionLog?: string, graphReady?: boolean): string {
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

  // graphify — keşif token'ını düşür: önce grafı sorgula, sonra grep.
  if (graphReady) {
    text += ` KOD GRAFİĞİ: bu projede hazır bir kod bilgi grafiği var (graphify MCP araçları: query_graph, get_node, get_neighbors, shortest_path). Depoyu grep'leyip dosyaları tek tek okumadan ÖNCE grafı sorgula — mimariyi ve bağlantıları oradan öğren, yalnızca gerçekten gereken dosyaları aç.`
  }

  // D1 — kalıcı karar günlüğü: aynı kararlar yeniden türetilmesin.
  if (decisionLog) {
    text += ` KARAR GÜNLÜĞÜ: ${decisionLog} — projenin kalıcı karar/bağlam günlüğü (ana kopyanın mutlak yolu; worktree'dekine değil buna yaz). İşe başlamadan önce oku, orada verilmiş kararları yeniden tartışma. Sonraki görevleri etkileyecek kararlarını (mimari seçim, adlandırma, varsayım, bilinçli ödün) kısa maddeler halinde dosyanın SONUNA ekle. Bu dosya, dosya sahipliği kuralından muaftır.`
  }

  // Ortak bülten panosu — ajanlar arası iletişimin tek kanalı.
  if (task.boardPath) {
    text += ` ORTAK PANO: ${task.boardPath} — bu dosya, swarm'daki diğer ajanlarla ortak bülten panonuzdur ve worktree'nin dışındadır. İşe başlamadan önce oku; diğerlerini ilgilendiren kararlarını (arayüzler, adlandırmalar, varsayımlar) ve önemli bulgularını kendi görev adınla dosyanın SONUNA ekle; çalışırken ara ara tekrar oku. Bu dosya, dosya sahipliği kuralından muaftır.`
  }

  return text
}

export default function App(): JSX.Element {
  const [view, setView] = useState<View>('terminals')
  const [projects, setProjects] = useState<Project[]>([])
  const [activeProjectId, setActiveProjectId] = useState('')
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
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
  const [modelPolicy, setModelPolicy] = useState<ModelPolicy | null>(null)
  const [tourDone, setTourDone] = useState(true) // yükleme bitene dek tur gösterme
  const [moreOpen, setMoreOpen] = useState(false) // "⋯" proje menüsü

  // "⋯" menüsü dışına tıklanınca kapansın.
  useEffect(() => {
    if (!moreOpen) return
    const close = (e: MouseEvent): void => {
      if (!(e.target as HTMLElement).closest('.more-menu')) setMoreOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [moreOpen])
  const editorSeq = useRef(0)
  const panesRef = useRef<Pane[]>([])
  const tasksRef = useRef<Task[]>([])
  const activeProjectRef = useRef('')
  const activeWsRef = useRef('')

  // ── Türetilmiş durum ─────────────────────────────
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null
  const projectDir = activeProject?.dir ?? ''
  const activeWsId = activeProject?.activeWsId ?? ''
  const projectWorkspaces = workspaces.filter((w) => w.projectId === activeProjectId)
  const visiblePanes = panes.filter((p) => p.wsId === activeWsId)

  useEffect(() => {
    panesRef.current = panes
  }, [panes])
  useEffect(() => {
    tasksRef.current = tasks
  }, [tasks])
  useEffect(() => {
    activeProjectRef.current = activeProjectId
  }, [activeProjectId])
  useEffect(() => {
    activeWsRef.current = activeWsId
  }, [activeWsId])

  // Açılışta: kayıtlı durumu yükle (yeni biçim / eski biçimden göç / temiz başlangıç).
  useEffect(() => {
    void Promise.all([window.api.homeDir(), window.api.stateLoad()]).then(([home, state]) => {
      setTasks(state.tasks)
      setSwarms(state.swarms)
      if (state.ui?.theme) setTheme(state.ui.theme)
      if (state.ui?.sidebarOpen !== undefined) setSidebarOpen(state.ui.sidebarOpen)
      setTourDone(state.ui?.tourDone === true) // ilk açılışta tur (B2)

      const ui = state.ui
      const restoredPanes: Pane[] = []

      if (ui?.projects && ui.projects.length > 0 && ui.workspaces) {
        // Yeni biçim: projeler + alanlar.
        const wss: Workspace[] = ui.workspaces
          .filter((w) => w.projectId)
          .map((w) => ({ id: w.id, projectId: w.projectId!, name: w.name }))
        for (const w of ui.workspaces) {
          for (const p of w.panes) {
            restoredPanes.push({ id: crypto.randomUUID(), wsId: w.id, cwd: p.cwd, title: p.title })
          }
        }
        const prjs: Project[] = ui.projects.map((p) => {
          const own = wss.filter((w) => w.projectId === p.id)
          const activeWs =
            p.activeWsId && own.some((w) => w.id === p.activeWsId)
              ? p.activeWsId
              : (own[0]?.id ?? '')
          return { id: p.id, name: p.name, dir: p.dir, activeWsId: activeWs }
        })
        const active = prjs.some((p) => p.id === ui.activeProjectId)
          ? ui.activeProjectId!
          : prjs[0].id
        setProjects(prjs)
        setWorkspaces(wss)
        setPanes(restoredPanes)
        setActiveProjectId(active)
        const ws = prjs.find((p) => p.id === active)?.activeWsId
        setFocusedId(restoredPanes.find((p) => p.wsId === ws)?.id ?? null)
      } else if (ui?.workspaces && ui.workspaces.length > 0) {
        // Eski biçim: tek seviyeli alanlar → her alan bir projeye dönüşür.
        const prjs: Project[] = []
        const wss: Workspace[] = []
        let activeId = ''
        for (const w of ui.workspaces) {
          const pid = crypto.randomUUID()
          const wsId = crypto.randomUUID()
          prjs.push({
            id: pid,
            name: w.name,
            dir: w.projectDir ?? home,
            activeWsId: wsId
          })
          wss.push({ id: wsId, projectId: pid, name: 'Alan 1' })
          for (const p of w.panes) {
            restoredPanes.push({ id: crypto.randomUUID(), wsId, cwd: p.cwd, title: p.title })
          }
          if (w.id === ui.activeWorkspaceId) activeId = pid
        }
        setProjects(prjs)
        setWorkspaces(wss)
        setPanes(restoredPanes)
        const active = activeId || prjs[0].id
        setActiveProjectId(active)
        const ws = prjs.find((p) => p.id === active)?.activeWsId
        setFocusedId(restoredPanes.find((p) => p.wsId === ws)?.id ?? null)
      } else {
        // Temiz başlangıç: ev dizininde bir proje + bir alan + bir panel.
        const wsId = crypto.randomUUID()
        const prj: Project = {
          id: crypto.randomUUID(),
          name: basename(home),
          dir: home,
          activeWsId: wsId
        }
        const first: Pane = { id: crypto.randomUUID(), wsId, cwd: home, title: nextPaneTitle() }
        setProjects([prj])
        setWorkspaces([{ id: wsId, projectId: prj.id, name: 'Alan 1' }])
        setPanes([first])
        setActiveProjectId(prj.id)
        setFocusedId(first.id)
      }
      paneCounter = restoredPanes.length
      stateLoaded.current = true
    })
  }, [])

  // Durum her değiştiğinde diske yaz.
  useEffect(() => {
    if (!stateLoaded.current) return
    void window.api.stateSave({
      tasks,
      swarms,
      ui: {
        theme,
        sidebarOpen,
        tourDone,
        activeProjectId,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          dir: p.dir,
          activeWsId: p.activeWsId
        })),
        workspaces: workspaces.map((w) => ({
          id: w.id,
          projectId: w.projectId,
          name: w.name,
          panes: panes.filter((p) => p.wsId === w.id).map((p) => ({ cwd: p.cwd, title: p.title }))
        }))
      }
    })
  }, [tasks, swarms, theme, sidebarOpen, tourDone, activeProjectId, projects, workspaces, panes])

  // Platformu gövdeye işle — pencere kontrol boşlukları CSS'te buna bakar
  // (macOS: trafik ışıkları SOLDA; Windows: overlay SAĞDA).
  useEffect(() => {
    document.body.dataset.platform = window.api.platform
  }, [])

  // Temayı gövdeye uygula (CSS değişkenleri [data-theme] ile değişir)
  // ve pencere kontrol düğmelerinin rengini eşle.
  useEffect(() => {
    document.body.dataset.theme = theme
    // Üst çubuk yüzeyiyle (--surface-2) birebir aynı — dikiş izi olmasın.
    const overlay: Record<string, { color: string; symbol: string }> = {
      mocha: { color: '#16161e', symbol: '#e9e9f0' },
      latte: { color: '#e6e9ef', symbol: '#4c4f69' },
      nord: { color: '#333a47', symbol: '#d8dee9' }
    }
    const o = overlay[theme] ?? overlay.mocha
    window.api.setTitlebar(o.color, o.symbol)
  }, [theme])

  // Aktif projenin model politikasını yükle (form önerileri için).
  useEffect(() => {
    if (!projectDir) return
    let alive = true
    void window.api.policyGet(projectDir).then((p) => {
      if (alive) setModelPolicy(p.modelPolicy)
    })
    // graphify: proje açılınca grafı arka planda otomatik kur — kod-only
    // (yerel AST, token sıfır); graphify yoksa sessizce geçilir.
    // Korkuluk: ev dizini "proje" ise otomatik TARAMA yok (koca ~ klasörü) —
    // kullanıcı Graf sekmesinden elle başlatabilir.
    void Promise.all([window.api.graphStatus(projectDir), window.api.homeDir()]).then(
      ([st, home]) => {
        if (projectDir === home) return
        if (alive && st.graphifyOk && st.autoBuild && !st.built && !st.building) {
          void window.api.graphBuild(projectDir, false)
        }
      }
    )
    return () => {
      alive = false
    }
  }, [projectDir, gitRefreshToken])

  // ── Paneller ─────────────────────────────────────

  const addPaneAt = useCallback((cwd: string) => {
    const wsId = activeWsRef.current
    if (!wsId) return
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
      prev.map((t) => {
        if (t.paneId === id && t.status === 'in_progress') {
          // Çalışan ajan yarıda kesildi — iptal oranı sinyali (Kaynak C).
          window.api.analyticsTaskEvent({ taskId: t.id, event: 'cancel' })
          window.api.notifySend('review_needed', `👀 İnceleme bekliyor: "${t.title}"`)
          return { ...t, status: 'review', paneId: undefined, updatedAt: Date.now() }
        }
        return t
      })
    )
  }, [])

  // ── Projeler ─────────────────────────────────────

  const focusWs = useCallback((wsId: string) => {
    const wsPanes = panesRef.current.filter((p) => p.wsId === wsId)
    setFocusedId(wsPanes[wsPanes.length - 1]?.id ?? null)
  }, [])

  const switchProject = useCallback(
    (id: string) => {
      setActiveProjectId(id)
      const prj = projects.find((p) => p.id === id)
      if (prj) focusWs(prj.activeWsId)
    },
    [projects, focusWs]
  )

  const addProject = useCallback(async () => {
    const dir = await window.api.pickFolder()
    if (!dir) return
    const wsId = crypto.randomUUID()
    const prj: Project = { id: crypto.randomUUID(), name: basename(dir), dir, activeWsId: wsId }
    const pane: Pane = { id: crypto.randomUUID(), wsId, cwd: dir, title: nextPaneTitle() }
    setProjects((prev) => [...prev, prj])
    setWorkspaces((prev) => [...prev, { id: wsId, projectId: prj.id, name: 'Alan 1' }])
    setPanes((prev) => [...prev, pane])
    setActiveProjectId(prj.id)
    setFocusedId(pane.id)
    setView('terminals')
  }, [])

  const removeProject = useCallback(() => {
    if (projects.length <= 1) return
    const prj = projects.find((p) => p.id === activeProjectRef.current)
    if (!prj) return
    if (
      !window.confirm(
        `"${prj.name}" projesi kapatılacak — tüm çalışma alanları ve terminalleri sonlanır. Devam?`
      )
    )
      return
    const wsIds = new Set(
      workspaces.filter((w) => w.projectId === prj.id).map((w) => w.id)
    )
    setPanes((prev) => prev.filter((p) => !wsIds.has(p.wsId)))
    setWorkspaces((prev) => prev.filter((w) => w.projectId !== prj.id))
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== prj.id)
      const newActive = next[next.length - 1]
      setActiveProjectId(newActive.id)
      focusWs(newActive.activeWsId)
      return next
    })
  }, [projects, workspaces, focusWs])

  const pickFolder = useCallback(async () => {
    const dir = await window.api.pickFolder()
    if (!dir) return
    // Aktif projenin klasörünü değiştir.
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProjectRef.current ? { ...p, dir, name: basename(dir) } : p
      )
    )
  }, [])

  // ── Çalışma alanları ─────────────────────────────

  const setActiveWs = useCallback((wsId: string) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProjectRef.current ? { ...p, activeWsId: wsId } : p))
    )
  }, [])

  const switchWorkspace = useCallback(
    (id: string) => {
      setActiveWs(id)
      focusWs(id)
    },
    [setActiveWs, focusWs]
  )

  const addWorkspace = useCallback(() => {
    // window.prompt Electron'da yok — varsayılan adla ekle, adı yerinde düzenlenir.
    const ws: Workspace = {
      id: crypto.randomUUID(),
      projectId: activeProjectRef.current,
      name: `Alan ${projectWorkspaces.length + 1}`
    }
    const pane: Pane = {
      id: crypto.randomUUID(),
      wsId: ws.id,
      cwd: projectDir,
      title: nextPaneTitle()
    }
    setWorkspaces((prev) => [...prev, ws])
    setPanes((prev) => [...prev, pane])
    setActiveWs(ws.id)
    setFocusedId(pane.id)
    setView('terminals')
  }, [projectWorkspaces.length, projectDir, setActiveWs])

  const renameWorkspace = useCallback((id: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)))
  }, [])

  const renamePane = useCallback((id: string, title: string) => {
    setPanes((prev) => prev.map((p) => (p.id === id ? { ...p, title } : p)))
  }, [])

  const closeWorkspace = useCallback(
    (id: string) => {
      if (projectWorkspaces.length <= 1) return
      const wsPanes = panesRef.current.filter((p) => p.wsId === id)
      if (
        wsPanes.length > 0 &&
        !window.confirm('Bu çalışma alanındaki tüm terminaller kapatılacak — devam?')
      )
        return
      setPanes((prev) => prev.filter((p) => p.wsId !== id))
      setWorkspaces((prev) => prev.filter((w) => w.id !== id))
      if (activeWsRef.current === id) {
        const remaining = projectWorkspaces.filter((w) => w.id !== id)
        const next = remaining[remaining.length - 1]
        if (next) {
          setActiveWs(next.id)
          focusWs(next.id)
        }
      }
    },
    [projectWorkspaces, setActiveWs, focusWs]
  )

  // ── Kanban eylemleri ─────────────────────────────

  const addTask = useCallback((task: Task) => {
    setTasks((prev) => [...prev, task])
  }, [])

  /** B2 — güvenli, küçük deneme görevleri: ilk kullanım eşiğini düşürür. */
  const addStarterTasks = useCallback(() => {
    const dir = activeProjectRef.current
      ? (projects.find((p) => p.id === activeProjectRef.current)?.dir ?? '')
      : ''
    if (!dir) return
    const now = Date.now()
    const mk = (
      title: string,
      description: string,
      role: Task['role'],
      taskType: TaskType
    ): Task => ({
      id: crypto.randomUUID(),
      title,
      description,
      projectDir: dir,
      status: 'backlog',
      role,
      taskType,
      useWorktree: false,
      createdAt: now,
      updatedAt: now
    })
    setTasks((prev) => [
      ...prev,
      mk(
        'Deneme: depoyu keşfet',
        'Bu depoyu incele ve mimariyi madde madde özetle: ana modüller, veri akışı, giriş noktaları, dikkat çeken teknik borç.',
        'scout',
        'chore'
      ),
      mk(
        'Deneme: README gözden geçir',
        'README (yoksa oluştur) dosyasını gözden geçir: kurulum ve çalıştırma adımlarını doğrula, eksikleri tamamla, dili sadeleştir.',
        'free',
        'chore'
      ),
      mk(
        'Deneme: küçük bir iyileştirme',
        'Kod tabanında küçük ama gerçek bir iyileştirme bul ve uygula (ör. belirsiz bir değişken adı, eksik hata mesajı, tekrar eden küçük bir blok). Kapsamı tek dosyada tut.',
        'free',
        'refactor'
      )
    ])
    setView('board')
  }, [projects])

  const deleteTask = useCallback((id: string) => {
    setTasks((prev) => {
      const t = prev.find((x) => x.id === id)
      // Başlatılmış ama birleşmemiş görev siliniyorsa: terk edildi (Kaynak C).
      if (t && t.status !== 'done' && (t.branch || t.worktreePath || t.paneId)) {
        window.api.analyticsTaskEvent({ taskId: t.id, event: 'abandon' })
      }
      return prev.filter((x) => x.id !== id)
    })
  }, [])

  const moveTask = useCallback((id: string, status: TaskStatus) => {
    setTasks((prev) =>
      prev.map((t) => {
        if (t.id === id && t.status !== status) {
          // Elle "Bitti"ye taşınan başlamış görev tamamlanma sayılır.
          if (status === 'done' && (t.branch || t.worktreePath || t.paneId)) {
            window.api.analyticsTaskEvent({ taskId: t.id, event: 'merge' })
          }
          return { ...t, status, updatedAt: Date.now() }
        }
        return t
      })
    )
  }, [])

  const startTask = useCallback(async (task: Task) => {
    const wsId = activeWsRef.current
    // Not: ardışık toplu başlatmalarda güncel sayı için ref kullanılır.
    if (!wsId || panesRef.current.filter((p) => p.wsId === wsId).length >= MAX_PANES) return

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

    // C1 — model yönlendirme: görevin projesindeki politikaya göre çöz.
    let model: string | undefined
    try {
      const policy = (await window.api.policyGet(task.projectDir)).modelPolicy
      model = resolveModel(policy, task.taskType, task.model).model
    } catch {
      model = task.model || undefined
    }

    // D1 — karar günlüğü: yoksa oluştur, talimat yoluna işle.
    let decisionLog: string | undefined
    try {
      decisionLog = await window.api.decisionLogInit(task.projectDir)
    } catch {
      decisionLog = undefined
    }

    // graphify — graf hazırsa ajana bildir + A/B etiketi (workspace.graph).
    let graphReady = false
    try {
      graphReady = (await window.api.graphStatus(task.projectDir)).built
    } catch {
      graphReady = false
    }

    // Prompt terminale yazılmaz — dosyaya kaydedilir. Terminale giden komut
    // prompt uzunluğundan bağımsız kısadır; kırpılma/kaçış derdi biter.
    // Dosya ev dizini altında tutulur ki worktree'nin git durumunu kirletmesin.
    const promptText = buildClaudePrompt(task, decisionLog, graphReady)
    const home = await window.api.homeDir()
    const promptPath = `${home}/.swarmist/auto-prompts/${task.id}.md`
    const written = await window.api.fsWrite(promptPath, promptText)
    const modelArg = model ? ` --model ${safeModel(model)}` : ''
    // Yol tek tırnak içinde: boşluklu dizinlere (Application Support vb.) dayanıklı.
    const autoCmd = written.ok
      ? `claude${modelArg} "$(cat '${promptPath}')"`
      : `claude${modelArg} '${promptText.replace(/\r?\n/g, ' ').replace(/'/g, "''")}'` // dosya yazılamazsa eski yol

    const pane: Pane = {
      id: crypto.randomUUID(),
      wsId,
      cwd,
      title: task.title,
      autoCmd,
      taskId: task.id,
      taskType: task.taskType,
      model,
      graph: graphReady
    }
    setPanes((prev) => [...prev, pane])
    setFocusedId(pane.id)
    // Kaynak C: görev başladı — telemetri görev tipiyle eşleştirilir.
    window.api.analyticsTaskEvent({
      taskId: task.id,
      event: 'start',
      taskType: task.taskType,
      project: basename(task.projectDir),
      graph: graphReady
    })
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

        // Ajanlar arası ortak bülten panosunu hazırla (worktree'lerin dışında).
        const board = await window.api.boardInit(dir, prompt)
        const boardPath = board.ok ? board.path : undefined

        const swarmId = crypto.randomUUID()
        const now = Date.now()
        setSwarms((prev) => [
          ...prev,
          { id: swarmId, mission: prompt, projectDir: dir, createdAt: now, boardPath }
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
            taskType: 'feature' as const,
            ownedFiles: st.files,
            useWorktree: true,
            swarmId,
            boardPath,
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

  /** Aktif projenin swarm'ı (en son oluşturulan) ve görevleri. */
  const activeSwarm =
    [...swarms].reverse().find((s) => s.projectDir === projectDir) ?? null
  const swarmTasks = activeSwarm ? tasks.filter((t) => t.swarmId === activeSwarm.id) : []

  /** Sıradaki swarm görevlerini panel bütçesi elverdiğince sırayla başlat. */
  const startAllSwarm = useCallback(async () => {
    if (!activeSwarm) return
    const queued = tasks.filter((t) => t.swarmId === activeSwarm.id && t.status === 'backlog')
    for (const t of queued) {
      if (
        panesRef.current.filter((p) => p.wsId === activeWsRef.current).length >= MAX_PANES
      )
        break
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
    setTasks((prev) => {
      // Başlamış ama birleşmemiş swarm görevleri terk sayılır (Kaynak C).
      for (const t of prev) {
        if (
          t.swarmId === activeSwarm.id &&
          t.status !== 'done' &&
          (t.branch || t.worktreePath || t.paneId)
        ) {
          window.api.analyticsTaskEvent({ taskId: t.id, event: 'abandon' })
        }
      }
      return prev.filter((t) => t.swarmId !== activeSwarm.id)
    })
    setSwarms((prev) => prev.filter((s) => s.id !== activeSwarm.id))
  }, [activeSwarm])

  const goToPane = useCallback(
    (task: Task) => {
      if (!task.paneId) return
      const pane = panesRef.current.find((p) => p.id === task.paneId)
      if (pane) {
        const ws = workspaces.find((w) => w.id === pane.wsId)
        if (ws) {
          setActiveProjectId(ws.projectId)
          setProjects((prev) =>
            prev.map((p) => (p.id === ws.projectId ? { ...p, activeWsId: ws.id } : p))
          )
        }
      }
      setFocusedId(task.paneId)
      setView('terminals')
    },
    [workspaces]
  )

  /** Komut çubuğu: metni hedef panellerin pty'lerine gönderir. */
  const directTo = useCallback((paneIds: string[], text: string) => {
    for (const id of paneIds) {
      window.api.ptyWrite(id, text + '\r')
    }
  }, [])

  /**
   * B1 — şablonu aktif panele yazar. Bracketed paste ile: kabuk ya da
   * Claude oturumu çok satırlı metni tek yapıştırma olarak alır, satırlar
   * komut gibi çalışmaz; göndermek geliştiricinin Enter'ına kalır.
   */
  const usePromptTemplate = useCallback(async (path: string) => {
    const target = focusedId
    if (!target) {
      window.alert('Önce bir terminal paneline odaklan — şablon oraya yazılacak.')
      return
    }
    const res = await window.api.fsRead(path)
    if (!res.ok || res.content === undefined) {
      window.alert(`Şablon okunamadı:\n${res.error}`)
      return
    }
    const text = res.content.replace(/\r\n/g, '\n').trimEnd()
    window.api.ptyWrite(target, `\x1b[200~${text}\x1b[201~`)
    setView('terminals')
  }, [focusedId])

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
        ownedFiles: task.ownedFiles,
        branch: task.branch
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
      // `task` — Aşama 11: portal kaydı görev tipi/model/kapı alanlarını buradan alır.
      const res = await window.api.mergeTask(task.projectDir, task.branch, task.id, task)
      if (!res.ok) {
        window.alert(`Merge başarısız:\n${res.error}`)
        return
      }
      setTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: 'done', updatedAt: Date.now() } : t))
      )
      // Kaynak C: görev birleşti — "birleşen PR başına maliyet" paydası.
      window.api.analyticsTaskEvent({ taskId: task.id, event: 'merge' })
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

  // B4 — ajan takıldı sinyali: görev sürerken panelin pty'si sonlanırsa.
  useEffect(() => {
    return window.api.onPtyExit(({ id, exitCode }) => {
      const task = tasksRef.current.find((t) => t.paneId === id && t.status === 'in_progress')
      if (task) {
        window.api.notifySend(
          'agent_stuck',
          `⚠ Ajan oturumu sonlandı: "${task.title}" (çıkış kodu ${exitCode}) — panel hâlâ açık, göreve bakmak gerekebilir.`
        )
      }
    })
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
          Digit4: 'editor',
          Digit5: 'analytics',
          Digit6: 'graph'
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
        {/* Sol bölge: kenar çubuğu anahtarı + marka */}
        <button
          className={`icon-btn tb-icon${sidebarOpen ? ' tb-icon-on' : ''}`}
          title="Kenar çubuğunu aç/kapat"
          onClick={() => setSidebarOpen((v) => !v)}
        >
          ▤
        </button>
        <span className="brand" title="Swarmist">
          <img className="brand-logo" src={swarmistLogo} alt="" />
          <span className="brand-name">Swarmist</span>
        </span>

        {/* Kırıntı: Proje › Çalışma alanı — konum tek yerde okunur */}
        <div className="crumbs">
          <select
            className="select-ghost crumb-project"
            value={activeProjectId}
            onChange={(e) => switchProject(e.target.value)}
            title={`Aktif proje — tüm sekmeler buna bakar\nKlasör: ${projectDir}`}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="crumb-sep">›</span>
          <select
            className="select-ghost crumb-ws"
            value={activeWsId}
            onChange={(e) => switchWorkspace(e.target.value)}
            title="Aktif çalışma alanı — bu projedeki panel takımı"
          >
            {projectWorkspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))}
          </select>

          {/* Nadir proje işlemleri tek menüde — çubuk kalabalık olmasın */}
          <div className="more-menu">
            <button
              className={`icon-btn tb-icon${moreOpen ? ' tb-icon-on' : ''}`}
              title="Proje işlemleri"
              onClick={() => setMoreOpen((v) => !v)}
            >
              ⋯
            </button>
            {moreOpen && (
              <div className="menu-pop">
                <button
                  onClick={() => {
                    setMoreOpen(false)
                    addWorkspace()
                  }}
                >
                  ＋ Yeni çalışma alanı
                </button>
                <button
                  onClick={() => {
                    setMoreOpen(false)
                    void addProject()
                  }}
                >
                  ＋ Yeni proje…
                </button>
                <button
                  onClick={() => {
                    setMoreOpen(false)
                    void pickFolder()
                  }}
                >
                  📁 Proje klasörünü değiştir…
                </button>
                <button
                  disabled={projects.length <= 1}
                  onClick={() => {
                    setMoreOpen(false)
                    removeProject()
                  }}
                >
                  ✕ Projeyi kapat
                </button>
              </div>
            )}
          </div>
        </div>

        <nav className="tabs">
          <button
            className={`tab${view === 'terminals' ? ' tab-active' : ''}`}
            title="Ajanların çalıştığı terminal panelleri (Ctrl+1)"
            onClick={() => setView('terminals')}
          >
            <span className="tab-ico">▣</span>
            <span className="tab-label">Terminaller</span>
          </button>
          <button
            className={`tab${view === 'board' ? ' tab-active' : ''}`}
            title="Görev panosu — görev tanımla, ajana ver, incele, birleştir (Ctrl+2)"
            onClick={() => setView('board')}
          >
            <span className="tab-ico">📋</span>
            <span className="tab-label">Pano</span>
          </button>
          <button
            className={`tab${view === 'swarm' ? ' tab-active' : ''}`}
            title="Çoklu ajan: misyonu böl, paralel çalıştır (Ctrl+3)"
            onClick={() => setView('swarm')}
          >
            <span className="tab-ico">🐝</span>
            <span className="tab-label">Swarm</span>
          </button>
          <button
            className={`tab${view === 'editor' ? ' tab-active' : ''}`}
            title="Hafif editör ve diff görünümü (Ctrl+4)"
            onClick={() => setView('editor')}
          >
            <span className="tab-ico">✎</span>
            <span className="tab-label">Editör</span>
          </button>
          <button
            className={`tab${view === 'analytics' ? ' tab-active' : ''}`}
            title="Ekip verimlilik metrikleri ve koçluk (Ctrl+5)"
            onClick={() => setView('analytics')}
          >
            <span className="tab-ico">📈</span>
            <span className="tab-label">Verimlilik</span>
          </button>
          <button
            className={`tab${view === 'graph' ? ' tab-active' : ''}`}
            title="Kod bilgi grafiği — ajanlar grep yerine grafı sorgular (Ctrl+6)"
            onClick={() => setView('graph')}
          >
            <span className="tab-ico">🕸</span>
            <span className="tab-label">Graf</span>
          </button>
        </nav>

        <div className="toolbar-actions">
          <select
            className="select-ghost"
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
          {/* Panel açma yalnızca Terminaller görünümünde anlamlı. */}
          {view === 'terminals' && (
            <button
              className="btn btn-primary"
              onClick={addPane}
              disabled={visiblePanes.length >= MAX_PANES}
              title={`Yeni terminal paneli (Ctrl+Shift+T, en çok ${MAX_PANES})`}
            >
              ＋ Panel
            </button>
          )}
        </div>
      </header>

      <div className="content">
        {sidebarOpen && (
          <Sidebar
            projectDir={projectDir}
            refreshToken={gitRefreshToken}
            workspaces={projectWorkspaces.map((ws) => ({
              id: ws.id,
              name: ws.name,
              paneCount: panes.filter((p) => p.wsId === ws.id).length,
              runningCount: tasks.filter(
                (t) =>
                  t.status === 'in_progress' &&
                  t.paneId !== undefined &&
                  panes.some((p) => p.id === t.paneId && p.wsId === ws.id)
              ).length
            }))}
            activeWsId={activeWsId}
            onSwitchWs={switchWorkspace}
            onAddWs={addWorkspace}
            onRenameWs={renameWorkspace}
            onCloseWs={closeWorkspace}
            onOpenPane={addPaneAt}
            onOpenFile={openFile}
            onUsePrompt={(path) => void usePromptTemplate(path)}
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
          {visiblePanes.length === 0 && (
            <div className="hero">
              <div className="hero-emoji">▣</div>
              <h2>Bu alanda açık panel yok</h2>
              <p>
                Panel, ajanının çalıştığı terminaldir. Bir panel aç ve içindeki{' '}
                <b>✦ Claude</b> düğmesiyle ajanı başlat — ya da Pano&apos;dan bir görevi{' '}
                <b>▶ Başlat</b> ile buraya gönder.
              </p>
              <div className="hero-actions">
                <button className="btn btn-primary" onClick={addPane}>
                  ＋ Panel aç
                </button>
                <button className="btn" onClick={() => setView('board')}>
                  📋 Panoya git
                </button>
              </div>
            </div>
          )}
          {panes.map((pane) => {
            // Simetri: 3 panelde sonuncusu tam genişliğe yayılır —
            // sağ altta koca boşluk kalmaz (bkz. TALIMAT-arayuz §3).
            const vIdx = visiblePanes.findIndex((p) => p.id === pane.id)
            const spanFull = visiblePanes.length === 3 && vIdx === 2
            return (
              <TerminalPane
                key={pane.id}
                id={pane.id}
                cwd={pane.cwd}
                title={pane.title}
                autoCmd={pane.autoCmd}
                telemetry={{
                  taskId: pane.taskId,
                  taskType: pane.taskType,
                  project: basename(pane.cwd),
                  model: pane.model,
                  graph: pane.graph
                }}
                theme={theme}
                hidden={pane.wsId !== activeWsId}
                spanFull={spanFull}
                focused={pane.id === focusedId}
                onFocus={() => setFocusedId(pane.id)}
                onClose={() => closePane(pane.id)}
                onRename={(title) => renamePane(pane.id, title)}
              />
            )
          })}
          {/* Boş ızgara hücresi israf değil, davet: düşük vurgulu yeni panel. */}
          {(visiblePanes.length === 5 || visiblePanes.length === 7) && (
            <button className="pane-invite" onClick={addPane} title="Yeni terminal paneli">
              ＋ yeni panel
            </button>
          )}
        </main>

        {view === 'board' && (
          <Board
            tasks={tasks}
            defaultDir={projectDir}
            modelPolicy={modelPolicy}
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
            onOpenTerminals={() => setView('terminals')}
          />
        )}

        {/* Editör: sekme değişince unmount edilmez — açık dosyalar korunur. */}
        <EditorPanel request={editorRequest} visible={view === 'editor'} />

        {/* Verimlilik panosu (yönetici görünümü — toplu, kişi sıralaması yok). */}
        <AnalyticsDashboard
          visible={view === 'analytics'}
          projectDir={projectDir}
          onOpenConfig={openFile}
        />

        {/* Kod bilgi grafiği (graphify) — ajan keşfinin ucuz yolu. */}
        <GraphView visible={view === 'graph'} projectDir={projectDir} />
      </div>

      {/* Kişisel koçluk kartları — yalnızca bu makinenin kullanıcısına. */}
      <CoachingCards />

      {/* B2 — ilk açılış turu. */}
      {!tourDone && (
        <Onboarding onAddStarterTasks={addStarterTasks} onFinish={() => setTourDone(true)} />
      )}
    </div>
  )
}

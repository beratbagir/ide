// IPC kanal adları ve tipleri — main, preload ve renderer arasında paylaşılır.

export const IPC = {
  PTY_CREATE: 'pty:create',
  PTY_WRITE: 'pty:write',
  PTY_RESIZE: 'pty:resize',
  PTY_KILL: 'pty:kill',
  PTY_DATA: 'pty:data',
  PTY_EXIT: 'pty:exit',
  PICK_FOLDER: 'dialog:pickFolder',
  HOME_DIR: 'app:homedir',
  SET_TITLEBAR: 'app:setTitlebar',
  STATE_LOAD: 'state:load',
  STATE_SAVE: 'state:save',
  FS_LIST: 'fs:list',
  GIT_INFO: 'git:info',
  WT_LIST: 'git:worktreeList',
  WT_ADD: 'git:worktreeAdd',
  WT_REMOVE: 'git:worktreeRemove',
  SWARM_PLAN: 'swarm:plan',
  BOARD_INIT: 'swarm:boardInit',
  REVIEW_RUN: 'review:run',
  TASK_MERGE: 'git:mergeTask',
  FS_READ: 'fs:read',
  FS_WRITE: 'fs:write',
  GIT_SHOW: 'git:show',
  WT_STATUS: 'git:wtStatus',
  POLICY_GET: 'policy:get',
  POLICY_INIT: 'policy:init',
  PROMPTS_LIST: 'prompts:list',
  PROMPTS_SEED: 'prompts:seed',
  RECIPES_LIST: 'recipes:list',
  DLOG_INIT: 'dlog:init',
  CI_STATUS: 'ci:status',
  PR_CREATE: 'ci:prCreate',
  NOTIFY_SEND: 'notify:send',
  NOTIFY_CONFIG: 'notify:config',
  ANALYTICS_DASHBOARD: 'analytics:dashboard',
  ANALYTICS_CARDS: 'analytics:cards',
  ANALYTICS_DISMISS: 'analytics:dismissCard',
  ANALYTICS_TASK_EVENT: 'analytics:taskEvent',
  ANALYTICS_INFO: 'analytics:info',
  AUDIT_EXPORT: 'analytics:auditExport',
  CACHE_HEALTH: 'analytics:cacheHealth',
  GRAPH_STATUS: 'graph:status',
  GRAPH_BUILD: 'graph:build',
  GRAPH_INSTALL: 'graph:install',
  GRAPH_REPORT: 'graph:report',
  GRAPH_SET_DOCS: 'graph:setDocs',
  GRAPH_PROGRESS: 'graph:progress',
  PORTAL_CONFIG: 'portal:config',
  PORTAL_STATUS: 'portal:status',
  PORTAL_FLUSH: 'portal:flush',
  PORTAL_PING: 'portal:ping'
} as const

/** Aşama 11 — Kovan portalı durum özeti (token asla dönmez). */
export interface PortalStatusView {
  configured: boolean
  /** Son denemenin sonucu; hiç denenmediyse null. */
  reachable: boolean | null
  queued: number
}

export interface PortalPingResult {
  ok: boolean
  message: string
}

export interface PtyCreateOptions {
  id: string
  cwd?: string
  cols: number
  rows: number
  /** Telemetri kaynak nitelikleri — panelde koşacak ajanın OTel etiketleri. */
  telemetry?: PtyTelemetry
}

/** pty ortamına basılacak telemetri bağlamı (bkz. analytics/). */
export interface PtyTelemetry {
  /** Panel bir göreve bağlıysa görev kimliği → workspace.task_id. */
  taskId?: string
  /** Görev tipi (normalizasyon için). */
  taskType?: TaskType
  /** Proje adı → workspace.project. */
  project?: string
  /** Ajan için seçilen/zorlanan model (denetim izi için). */
  model?: string
  /** Projede kod grafiği hazır mı? → workspace.graph etiketi (A/B ölçümü). */
  graph?: boolean
}

export interface PtyDataPayload {
  id: string
  data: string
}

export interface PtyExitPayload {
  id: string
  exitCode: number
}

// ── Kanban ──────────────────────────────────────────

export type TaskStatus = 'backlog' | 'in_progress' | 'review' | 'done'

/** Ajan rolü — göreve başlarken verilen talimatın çerçevesini belirler. */
export type TaskRole = 'free' | 'builder' | 'scout'

/**
 * Görev tipi — verimlilik metrikleri bu tipe göre normalize edilir
 * (elma-armut kıyası olmasın diye; bkz. TALIMAT-verimlilik.md §2).
 */
export type TaskType = 'feature' | 'bugfix' | 'refactor' | 'chore'

/** Kalite kapısındaki tek bir objektif kontrolün sonucu (A1). */
export interface GateCheck {
  name: string
  cmd: string
  ok: boolean
  /** Komut çıktısının kuyruğu (denetçi panelinde gösterilir). */
  output: string
  ms: number
}

/** Kalite kapısının toplu sonucu. */
export interface GateResult {
  /** En az bir tanımlı kontrol çalıştı mı? (politika yoksa false) */
  ran: boolean
  /** Kapı açık mı? Tanımlı kontrol yoksa true; herhangi biri düşerse false. */
  ok: boolean
  checks: GateCheck[]
  /** Kontrollerin okunduğu politika dosyası. */
  policyPath: string
}

/** Reviewer ajanının inceleme sonucu. */
export interface ReviewResult {
  approve: boolean
  notes: string
  changedFiles: string[]
  /** Dosya sahipliği dışında değiştirilen dosyalar. */
  violations: string[]
  /** Otomatik kalite kapısı sonucu (A1) — düştüyse approve zorla false olur. */
  gate?: GateResult
  at: number
}

export interface Task {
  id: string
  title: string
  description: string
  projectDir: string
  status: TaskStatus
  createdAt: number
  updatedAt: number
  /** Görev başlatıldıysa bağlı terminal panelinin kimliği. */
  paneId?: string
  /** Görev, izole bir git worktree içinde mi çalıştırılsın? */
  useWorktree?: boolean
  /** Oluşturulan worktree'nin yolu ve dalı (başlatıldıysa). */
  worktreePath?: string
  branch?: string
  /** Ajan rolü (varsayılan: free). */
  role?: TaskRole
  /** Görev tipi — metrik normalizasyonu için (varsayılan: feature). */
  taskType?: TaskType
  /** Görev için açıkça seçilen model ('' = otomatik/politika). */
  model?: string
  /** Bu görevin sahip olduğu dosyalar — başka görev bunlara dokunamaz. */
  ownedFiles?: string[]
  /** Coordinator tarafından üretildiyse ait olduğu swarm kimliği. */
  swarmId?: string
  /** Ajanlar arası ortak bülten panosu dosyası (worktree'lerin dışında). */
  boardPath?: string
  /** Son inceleme sonucu. */
  review?: ReviewResult
}

/** Bir swarm oturumu — misyon + Coordinator'ın ürettiği görevlerin çatısı. */
export interface Swarm {
  id: string
  mission: string
  projectDir: string
  createdAt: number
  /** Ajanlar arası ortak bülten panosu dosyası. */
  boardPath?: string
}

export interface BoardInitResult {
  ok: boolean
  path?: string
  error?: string
}

// ── Oturum kalıcılığı ───────────────────────────────

export interface PersistedPane {
  cwd: string
  title: string
}

export interface PersistedProject {
  id: string
  name: string
  dir: string
  /** Projede en son aktif olan çalışma alanı. */
  activeWsId?: string
}

export interface PersistedWorkspace {
  id: string
  name: string
  panes: PersistedPane[]
  /** Yeni biçim: bağlı olduğu proje. */
  projectId?: string
  /** Eski biçim (tek seviyeli alanlar) — göç için okunur. */
  projectDir?: string
}

export interface UiState {
  theme?: string
  sidebarOpen?: boolean
  /** İlk açılış turu tamamlandı mı (B2)? */
  tourDone?: boolean
  projects?: PersistedProject[]
  activeProjectId?: string
  workspaces?: PersistedWorkspace[]
  /** Eski biçim — göç için okunur. */
  activeWorkspaceId?: string
}

/** Diske yazılan uygulama durumu. */
export interface AppState {
  tasks: Task[]
  swarms: Swarm[]
  ui?: UiState
}

// ── Swarm / inceleme IPC sonuçları ──────────────────

export interface SwarmSubtask {
  title: string
  description: string
  files: string[]
}

export interface SwarmPlanResult {
  ok: boolean
  subtasks?: SwarmSubtask[]
  error?: string
}

export interface ReviewRunResult {
  ok: boolean
  review?: ReviewResult
  error?: string
}

export interface MergeResult {
  ok: boolean
  error?: string
  /** A3 — etiketli merge commit'inin izlenebilirlik verisi. */
  mergeSha?: string
  insertions?: number
  deletions?: number
  files?: number
  /** D3 — olay bağı için değişen dosya yolları. */
  changedFiles?: string[]
}

/** D3 — merge sonrası gözlemlenebilirlik olayı bağı. */
export interface IncidentRow {
  issueId: string
  title: string
  url: string
  firstSeen: number
  taskId: string
  branch: string
  mergeSha: string
  /** Olayın culprit'i merge'in değiştirdiği bir dosyayla eşleştiyse o yol (güçlü bağ). */
  matchedPath: string | null
}

/** A3 — göreve bağlı AI katkısı kaydı (SQLite ai_changes). */
export interface AiChangeRow {
  taskId: string
  branch: string
  mergeSha: string
  project: string
  files: number
  insertions: number
  deletions: number
  mergedAt: number
}

// ── Editör ──────────────────────────────────────────

export interface FileReadResult {
  ok: boolean
  content?: string
  error?: string
}

export interface FileWriteResult {
  ok: boolean
  error?: string
}

// ── Proje politikası ────────────────────────────────

/**
 * Model yönlendirme politikası (C1) — basit/mekanik işleri ucuz modele,
 * Opus'u zor muhakemeye yönlendirir. `.workspace/policy.json` → modelPolicy.
 */
export interface ModelPolicy {
  /** 'suggest' → yalnızca öner (geliştirici seçebilir); 'enforce' → zorla. */
  mode: 'suggest' | 'enforce'
  /** Görev tipi → model (örn. chore: 'haiku'). */
  byTaskType?: Partial<Record<TaskType, string>>
  /** Tip eşleşmezse kullanılacak model. */
  default?: string
}

/** Renderer'a taşınan politika özeti (dosya: .workspace/policy.json). */
export interface ProjectPolicyView {
  exists: boolean
  path: string
  gateEnabled: boolean
  /** Tanımlı kalite kontrolü adları (A1). */
  checkNames: string[]
  modelPolicy: ModelPolicy | null
}

// ── Git host + CI (D2) ──────────────────────────────

/** Dalın PR + CI durumu (gh CLI üzerinden; yoksa available=false). */
export interface CiStatus {
  available: boolean
  reason?: string
  pr: { number: number; url: string; state: string } | null
  checksSummary: 'none' | 'pending' | 'success' | 'failure'
  checks: { name: string; state: 'pending' | 'success' | 'failure' }[]
}

export interface PrCreateResult {
  ok: boolean
  url?: string
  error?: string
}

// ── Görev tarifleri (B3) ────────────────────────────

/** Tek-tık workflow tarifi — prompt + model + izolasyon hazır gelir. */
export interface Recipe {
  id: string
  title: string
  emoji?: string
  /** Ajan talimatı; `{hedef}` başlatırken doldurulur. */
  prompt: string
  /** true → başlatmadan önce hedef girişi istenir. */
  needsTarget?: boolean
  taskType?: TaskType
  role?: TaskRole
  model?: string
  useWorktree?: boolean
}

// ── Prompt kütüphanesi (B1) ─────────────────────────

/** `.workspace/prompts/*.md` içindeki paylaşılan şablon. */
export interface PromptTemplate {
  name: string
  path: string
}

// ── Verimlilik analitiği ────────────────────────────

/** İzlenen verimlilik metriklerinin anahtarları. */
export type MetricKey =
  | 'cache_hit' // cacheRead / (input + cacheRead)
  | 'accept_rate' // accept / (accept + reject)
  | 'retry_rate' // (api_error + reject) / istek
  | 'expensive_share' // basit görev tiplerinde pahalı model maliyet payı
  | 'context_bloat' // istek başına ortalama girdi token'ı
  | 'session_depth' // görev başına istek sayısı
  | 'cancel_rate' // yarıda kesilen görev payı
  | 'abandoned_share' // merge olmadan terk edilen görev payı
  | 'cache_noread' // cache yazıp hiç okumayan oturum payı
  | 'budget' // kişisel haftalık bütçe eşiği (C2 — kişinin KENDİ koyduğu limit)
  | 'adoption' // uzun süredir kullanmama — nazik hatırlatma (B2)
  | 'rework' // birleşen AI kodu kısa sürede geri alındı/yeniden yazıldı (A4)

/** Görev yaşam döngüsü olayı — Kaynak C (uygulamanın kendi verisi). */
export interface AnalyticsTaskEvent {
  taskId: string
  event: 'start' | 'cancel' | 'merge' | 'abandon'
  taskType?: TaskType
  project?: string
  /** Görev, kod grafiği hazır bir projede mi başladı? (A/B ölçümü) */
  graph?: boolean
}

/** Bir günlük trend noktası. */
export interface TrendPoint {
  day: string // YYYY-MM-DD
  value: number
}

/** Yönetici panosundaki tek metrik kartı. */
export interface MetricCardData {
  key: string
  label: string
  /** Oran metriklerinde 0–1, sayaçlarda ham değer. */
  value: number | null
  unit: 'ratio' | 'usd' | 'tokens' | 'count'
  /** Son 4 haftalık günlük trend (boş olabilir). */
  trend: TrendPoint[]
  /** true → değerin yüksek olması iyidir. */
  higherIsBetter: boolean
  /** Önceki döneme (taban penceresine) göre değişim, oransal (-1..∞). */
  delta: number | null
}

/** Görev tipine göre normalize kırılım satırı (tablo görünümü). */
export interface TaskTypeRow {
  taskType: string
  tasks: number
  merged: number
  abandoned: number
  tokens: number
  costUsd: number
  /** Görev başına ortalama istek (oturum derinliği). */
  avgRequests: number | null
}

/** Yönetici panosu verisi — toplu/ekip görünümü, kişi sıralaması YOK. */
export interface DashboardData {
  ok: boolean
  error?: string
  cards: MetricCardData[]
  totals: {
    inputTokens: number
    outputTokens: number
    cacheRead: number
    cacheCreation: number
    costUsd: number
    requests: number
    sessions: number
    activeHours: number
    mergedTasks: number
    abandonedTasks: number
    abandonedTokens: number
    costPerMerged: number | null
  }
  byTaskType: TaskTypeRow[]
  /** A3 — son birleşen AI katkıları (görev → commit izlenebilirliği). */
  aiChanges: AiChangeRow[]
  /** D3 — merge sonrası bağlanan olaylar. */
  incidents: IncidentRow[]
  /** Graf A/B: istek başına girdi, graf açık/kapalı görevlerde. */
  graphAb: GraphAbRow[]
  /** "Ortak bir düzeltme nerede işe yarar" vurgusu (sistemik öneri). */
  opportunity: { metric: string; message: string } | null
  collector: {
    running: boolean
    port: number
    endpoint: string
    metricPoints: number
    logEvents: number
    lastIngestAt: number | null
  }
  configPath: string
}

/** Geliştiriciye özel koçluk kartı — yalnızca ilgili kişiye gösterilir. */
export interface CoachingCardData {
  id: string
  metric: MetricKey
  title: string
  /** Tek cümle teşhis. */
  diagnosis: string
  /** 2–3 somut ipucu. */
  tips: string[]
  /** İşaretlenen değer / kişisel taban / ekip medyanı (oran ya da ham). */
  value: number
  baseline: number | null
  teamMedian: number | null
  unit: 'ratio' | 'tokens' | 'count'
  createdAt: number
}

/** C4 — cache-öldüren desen bulgusu. */
export interface CacheHealthFinding {
  file: string
  line: number
  pattern: string
  snippet: string
  /** kritik = önek bölgesinde (ilk %40); uyari = dosyanın sonlarında. */
  severity: 'kritik' | 'uyari'
  suggestion: string
}

export interface CacheHealthResult {
  ok: boolean
  scanned: string[]
  findings: CacheHealthFinding[]
}

// ── Kod bilgi grafiği (graphify) ────────────────────

export interface GraphStatus {
  pythonOk: boolean
  pythonVersion: string
  graphifyOk: boolean
  graphifyVersion: string
  pinnedVersion: string
  building: boolean
  /** Graf var mı? Ölçüt graph.json'dur (görselleştirme değil). */
  built: boolean
  /** graph.html üretildi mi? (graphify >5000 düğümde görselleştirmeyi atlar) */
  hasHtml: boolean
  lastBuildAt: number | null
  htmlPath: string | null
  /** Gömülü görünüm adresi (graphviz:// protokolü) — file:// iframe'i
   *  http sayfadan engellendiği için özel protokolden servis edilir. */
  frameUrl: string | null
  mcpConfigured: boolean
  /** Doküman/PDF çıkarımı (token harcar) açık mı? */
  docExtraction: boolean
  autoBuild: boolean
  /** Kullanılamıyorsa nedeni (Python yok / graphify kurulu değil). */
  reason?: string
}

export interface GraphProgressPayload {
  projectDir: string
  line: string
  done: boolean
  ok: boolean
}

/** Graf A/B karşılaştırması — istek başına girdi token'ı (görev bazında). */
export interface GraphAbRow {
  graph: boolean
  tasks: number
  inputPerRequest: number | null
}

/** Analitik katmanının kimlik/durum bilgisi (durum çubuğu vs. için). */
export interface AnalyticsInfo {
  enabled: boolean
  userId: string
  teamId: string
  configPath: string
}

// ── Dosya ağacı & git ───────────────────────────────

export interface FsEntry {
  name: string
  path: string
  isDir: boolean
}

export interface GitInfo {
  isRepo: boolean
  root?: string
  branch?: string
}

export interface WorktreeInfo {
  path: string
  branch?: string
}

export interface WorktreeAddResult {
  ok: boolean
  path?: string
  branch?: string
  error?: string
}

export interface WorktreeRemoveResult {
  ok: boolean
  error?: string
}

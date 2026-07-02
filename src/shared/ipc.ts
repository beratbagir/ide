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
  WT_STATUS: 'git:wtStatus'
} as const

export interface PtyCreateOptions {
  id: string
  cwd?: string
  cols: number
  rows: number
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

/** Reviewer ajanının inceleme sonucu. */
export interface ReviewResult {
  approve: boolean
  notes: string
  changedFiles: string[]
  /** Dosya sahipliği dışında değiştirilen dosyalar. */
  violations: string[]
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

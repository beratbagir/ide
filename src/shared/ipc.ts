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
  TASKS_LOAD: 'tasks:load',
  TASKS_SAVE: 'tasks:save',
  FS_LIST: 'fs:list',
  GIT_INFO: 'git:info',
  WT_LIST: 'git:worktreeList',
  WT_ADD: 'git:worktreeAdd',
  WT_REMOVE: 'git:worktreeRemove'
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

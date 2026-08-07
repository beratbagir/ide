import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC,
  type AnalyticsInfo,
  type AnalyticsTaskEvent,
  type AppState,
  type BoardInitResult,
  type CacheHealthResult,
  type CiStatus,
  type CoachingCardData,
  type DashboardData,
  type FileReadResult,
  type FileWriteResult,
  type FsEntry,
  type GitInfo,
  type GraphProgressPayload,
  type GraphStatus,
  type PtyCreateOptions,
  type PtyDataPayload,
  type PtyExitPayload,
  type MergeResult,
  type PortalPingResult,
  type PortalStatusView,
  type PrCreateResult,
  type ProjectPolicyView,
  type PromptTemplate,
  type Recipe,
  type ReviewRunResult,
  type SwarmPlanResult,
  type Task,
  type WorktreeAddResult,
  type WorktreeInfo,
  type WorktreeRemoveResult
} from '../shared/ipc'

interface ReviewRunArgs {
  projectDir: string
  worktreePath: string
  title: string
  description: string
  ownedFiles?: string[]
  branch?: string
}

const api = {
  /** İşletim sistemi — pencere kontrol boşlukları platforma göre ayarlanır. */
  platform: process.platform as string,

  ptyCreate: (opts: PtyCreateOptions): Promise<void> =>
    ipcRenderer.invoke(IPC.PTY_CREATE, opts),

  ptyWrite: (id: string, data: string): void =>
    ipcRenderer.send(IPC.PTY_WRITE, { id, data }),

  ptyResize: (id: string, cols: number, rows: number): void =>
    ipcRenderer.send(IPC.PTY_RESIZE, { id, cols, rows }),

  ptyKill: (id: string): void => ipcRenderer.send(IPC.PTY_KILL, { id }),

  onPtyData: (cb: (payload: PtyDataPayload) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: PtyDataPayload): void => cb(payload)
    ipcRenderer.on(IPC.PTY_DATA, listener)
    return () => ipcRenderer.removeListener(IPC.PTY_DATA, listener)
  },

  onPtyExit: (cb: (payload: PtyExitPayload) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, payload: PtyExitPayload): void => cb(payload)
    ipcRenderer.on(IPC.PTY_EXIT, listener)
    return () => ipcRenderer.removeListener(IPC.PTY_EXIT, listener)
  },

  pickFolder: (): Promise<string | null> => ipcRenderer.invoke(IPC.PICK_FOLDER),

  homeDir: (): Promise<string> => ipcRenderer.invoke(IPC.HOME_DIR),

  setTitlebar: (color: string, symbolColor: string): void =>
    ipcRenderer.send(IPC.SET_TITLEBAR, { color, symbolColor }),

  stateLoad: (): Promise<AppState> => ipcRenderer.invoke(IPC.STATE_LOAD),

  stateSave: (state: AppState): Promise<void> => ipcRenderer.invoke(IPC.STATE_SAVE, state),

  fsList: (dir: string): Promise<FsEntry[]> => ipcRenderer.invoke(IPC.FS_LIST, dir),

  gitInfo: (dir: string): Promise<GitInfo> => ipcRenderer.invoke(IPC.GIT_INFO, dir),

  worktreeList: (root: string): Promise<WorktreeInfo[]> =>
    ipcRenderer.invoke(IPC.WT_LIST, root),

  worktreeAdd: (projectDir: string, title: string): Promise<WorktreeAddResult> =>
    ipcRenderer.invoke(IPC.WT_ADD, { projectDir, title }),

  worktreeRemove: (root: string, path: string, force: boolean): Promise<WorktreeRemoveResult> =>
    ipcRenderer.invoke(IPC.WT_REMOVE, { root, path, force }),

  swarmPlan: (projectDir: string, prompt: string): Promise<SwarmPlanResult> =>
    ipcRenderer.invoke(IPC.SWARM_PLAN, { projectDir, prompt }),

  boardInit: (projectDir: string, mission: string): Promise<BoardInitResult> =>
    ipcRenderer.invoke(IPC.BOARD_INIT, { projectDir, mission }),

  reviewRun: (args: ReviewRunArgs): Promise<ReviewRunResult> =>
    ipcRenderer.invoke(IPC.REVIEW_RUN, args),

  // `task` — Aşama 11: portal kaydının görev tipi/model/kapı alanları için.
  // Ana süreç görev durumunu tutmuyor; renderer zaten elinde tutuyor.
  mergeTask: (
    projectDir: string,
    branch: string,
    taskId?: string,
    task?: Task
  ): Promise<MergeResult> =>
    ipcRenderer.invoke(IPC.TASK_MERGE, { projectDir, branch, taskId, task }),

  fsRead: (path: string): Promise<FileReadResult> => ipcRenderer.invoke(IPC.FS_READ, path),

  fsWrite: (path: string, content: string): Promise<FileWriteResult> =>
    ipcRenderer.invoke(IPC.FS_WRITE, { path, content }),

  gitShow: (dir: string, relPath: string): Promise<string> =>
    ipcRenderer.invoke(IPC.GIT_SHOW, { dir, relPath }),

  wtStatus: (dir: string): Promise<string[]> => ipcRenderer.invoke(IPC.WT_STATUS, dir),

  policyGet: (projectDir: string): Promise<ProjectPolicyView> =>
    ipcRenderer.invoke(IPC.POLICY_GET, projectDir),

  policyInit: (projectDir: string): Promise<ProjectPolicyView> =>
    ipcRenderer.invoke(IPC.POLICY_INIT, projectDir),

  promptsList: (projectDir: string): Promise<PromptTemplate[]> =>
    ipcRenderer.invoke(IPC.PROMPTS_LIST, projectDir),

  promptsSeed: (projectDir: string): Promise<PromptTemplate[]> =>
    ipcRenderer.invoke(IPC.PROMPTS_SEED, projectDir),

  recipesList: (projectDir: string): Promise<Recipe[]> =>
    ipcRenderer.invoke(IPC.RECIPES_LIST, projectDir),

  /** Karar günlüğünü (yoksa oluşturup) yolunu döndürür (D1). */
  decisionLogInit: (projectDir: string): Promise<string> =>
    ipcRenderer.invoke(IPC.DLOG_INIT, projectDir),

  // ── Verimlilik analitiği ──────────────────────────

  analyticsDashboard: (): Promise<DashboardData> =>
    ipcRenderer.invoke(IPC.ANALYTICS_DASHBOARD),

  analyticsCards: (): Promise<CoachingCardData[]> => ipcRenderer.invoke(IPC.ANALYTICS_CARDS),

  analyticsDismiss: (id: string): void => ipcRenderer.send(IPC.ANALYTICS_DISMISS, id),

  analyticsTaskEvent: (ev: AnalyticsTaskEvent): void =>
    ipcRenderer.send(IPC.ANALYTICS_TASK_EVENT, ev),

  analyticsInfo: (): Promise<AnalyticsInfo> => ipcRenderer.invoke(IPC.ANALYTICS_INFO),

  auditExport: (): Promise<{ ok: boolean; count?: number; path?: string; error?: string }> =>
    ipcRenderer.invoke(IPC.AUDIT_EXPORT),

  notifySend: (event: string, text: string): void =>
    ipcRenderer.send(IPC.NOTIFY_SEND, { event, text }),

  /** Bildirim yapılandırma dosyasını (yoksa oluşturup) yolunu döndürür. */
  notifyConfig: (): Promise<string> => ipcRenderer.invoke(IPC.NOTIFY_CONFIG),

  /** Portal yapılandırma dosyasını (yoksa şablonla) oluşturur, yolunu döner. */
  portalConfig: (): Promise<string> => ipcRenderer.invoke(IPC.PORTAL_CONFIG),
  portalStatus: (): Promise<PortalStatusView> => ipcRenderer.invoke(IPC.PORTAL_STATUS),
  portalFlush: (): Promise<{ sent: number; left: number }> => ipcRenderer.invoke(IPC.PORTAL_FLUSH),
  portalPing: (): Promise<PortalPingResult> => ipcRenderer.invoke(IPC.PORTAL_PING),

  cacheHealth: (projectDir: string): Promise<CacheHealthResult> =>
    ipcRenderer.invoke(IPC.CACHE_HEALTH, projectDir),

  // ── Kod bilgi grafiği (graphify) ──────────────────

  graphStatus: (projectDir: string): Promise<GraphStatus> =>
    ipcRenderer.invoke(IPC.GRAPH_STATUS, projectDir),

  graphBuild: (
    projectDir: string,
    update: boolean,
    forceViz?: boolean
  ): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke(IPC.GRAPH_BUILD, { projectDir, update, forceViz }),

  graphInstall: (): Promise<{ ok: boolean; log: string }> =>
    ipcRenderer.invoke(IPC.GRAPH_INSTALL),

  graphReport: (projectDir: string): Promise<string | null> =>
    ipcRenderer.invoke(IPC.GRAPH_REPORT, projectDir),

  graphSetDocs: (on: boolean): Promise<void> => ipcRenderer.invoke(IPC.GRAPH_SET_DOCS, on),

  onGraphProgress: (cb: (p: GraphProgressPayload) => void): (() => void) => {
    const listener = (_e: IpcRendererEvent, p: GraphProgressPayload): void => cb(p)
    ipcRenderer.on(IPC.GRAPH_PROGRESS, listener)
    return () => ipcRenderer.removeListener(IPC.GRAPH_PROGRESS, listener)
  },

  ciStatus: (projectDir: string, branch: string): Promise<CiStatus> =>
    ipcRenderer.invoke(IPC.CI_STATUS, { projectDir, branch }),

  prCreate: (
    projectDir: string,
    branch: string,
    title: string,
    body: string
  ): Promise<PrCreateResult> =>
    ipcRenderer.invoke(IPC.PR_CREATE, { projectDir, branch, title, body })
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)

// Platformu DOM'a ilk boyamadan önce işle — pencere kontrol köşeleri
// (macOS sol üst / Windows sağ üst) CSS'te daha React açılmadan boşalır.
window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.dataset.platform = process.platform
})

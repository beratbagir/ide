import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC,
  type AppState,
  type FsEntry,
  type GitInfo,
  type PtyCreateOptions,
  type PtyDataPayload,
  type PtyExitPayload,
  type MergeResult,
  type ReviewRunResult,
  type SwarmPlanResult,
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
}

const api = {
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

  reviewRun: (args: ReviewRunArgs): Promise<ReviewRunResult> =>
    ipcRenderer.invoke(IPC.REVIEW_RUN, args),

  mergeTask: (projectDir: string, branch: string): Promise<MergeResult> =>
    ipcRenderer.invoke(IPC.TASK_MERGE, { projectDir, branch })
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)

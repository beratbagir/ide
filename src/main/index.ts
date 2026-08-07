import { app, BrowserWindow, dialog, ipcMain, type Rectangle } from 'electron'
import { promises as fs, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import os from 'os'
import icon from '../../resources/icon.png?asset'
import { PtyManager } from './ptyManager'
import { AnalyticsService } from './analytics'
import { scanCacheHealth } from './analytics/cachehealth'
import { GraphService, registerGraphProtocol, registerGraphScheme } from './graph'
import { loadState, saveState } from './store'
import { gitInfo, gitShowHead, statusFiles, worktreeAdd, worktreeList, worktreeRemove } from './git'
import {
  initBoard,
  initDecisionLog,
  mergeTaskBranch,
  planSwarm,
  runReview,
  summarizeMerge,
  type ReviewArgs
} from './agents'
import { ensurePolicyFile, policyView } from './qualitygate'
import { listPrompts, seedPrompts } from './prompts'
import { listRecipes } from './recipes'
import { ensureNotifyConfigFile, sendNotification, type NotifyEvent } from './notify'
import {
  ensurePortalConfigFile,
  flushQueue,
  loadPortalConfig,
  portalPing,
  portalStatus,
  sendEntry,
  type PortalEntry
} from './portal'
import { ciStatus, createPr } from './cihost'
import {
  IPC,
  type AnalyticsTaskEvent,
  type AppState,
  type FileReadResult,
  type FileWriteResult,
  type FsEntry,
  type PtyCreateOptions,
  type Task
} from '../shared/ipc'

const MAX_EDIT_SIZE = 1.5 * 1024 * 1024 // editörde açılabilecek en büyük dosya

/** Swarmist görev tipini Kovan'ın kayıt tipine eşler; tanımadığını `chore` sayar. */
function mapTaskType(t?: string): PortalEntry['type'] {
  return t === 'feature' || t === 'bugfix' || t === 'refactor' || t === 'chore' ? t : 'chore'
}

/**
 * Aşama 11 — merge sonrası kaydı portala gönderir. Hiçbir koşulda throw etmez
 * ve merge yanıtını bekletmez; çağıran `void` ile bırakır.
 *
 * Özet, kullanıcının kendi makinesinde `claude -p --model haiku` ile üretilir
 * (bkz. DOKUMAN.md §3 — abonelik, API anahtarı değil). Özet üretilemezse
 * kayıt başlıkla gider, düşürülmez.
 */
async function publishToPortal(
  projectDir: string,
  branch: string,
  mergeSha: string,
  task: Task | undefined,
  stats: { files: number; insertions: number; deletions: number; changedFiles?: string[] }
): Promise<void> {
  try {
    const userData = app.getPath('userData')
    const cfg = loadPortalConfig(userData)
    if (!cfg.enabled || !cfg.url || !cfg.token || !cfg.projectKey) return

    const title = task?.title?.trim() || branch
    const summary = cfg.aiSummary ? await summarizeMerge(projectDir, mergeSha, title) : ''

    const entry: PortalEntry = {
      taskId: task?.id,
      title,
      summary,
      type: mapTaskType(task?.taskType),
      branch,
      mergeSha,
      files: stats.files,
      insertions: stats.insertions,
      deletions: stats.deletions,
      changedFiles: stats.changedFiles,
      model: task?.model || '',
      gateOk: task?.review?.gate?.ok,
      reviewNotes: task?.review?.notes ?? '',
      actor: os.userInfo().username,
      occurredAt: new Date().toISOString()
    }

    const res = await sendEntry(userData, entry)
    // Denetim izine yaz — ham token ASLA detaya girmez.
    analytics?.audit('portal_send', {
      mergeSha,
      ok: res.ok,
      queued: res.ok ? false : res.queued,
      reason: res.ok ? undefined : res.reason
    })
  } catch (e) {
    console.warn('[portal] kayıt gönderilemedi:', e instanceof Error ? e.message : e)
  }
}

const manager = new PtyManager()
let analytics: AnalyticsService | null = null
let graph: GraphService | null = null

// Şema ayrıcalığı app hazır olmadan önce kaydedilmeli.
registerGraphScheme()

function boundsFile(): string {
  return join(app.getPath('userData'), 'window.json')
}

function loadBounds(): Partial<Rectangle> {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), 'utf8'))
    return typeof b === 'object' && b !== null ? b : {}
  } catch {
    return {}
  }
}

function createWindow(): void {
  const bounds = loadBounds()
  const win = new BrowserWindow({
    width: bounds.width ?? 1440,
    height: bounds.height ?? 900,
    x: bounds.x,
    y: bounds.y,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: 'Swarmist',
    icon,
    backgroundColor: '#0d0d12',
    // Yerel başlık çubuğu yok — pencere kontrolleri uygulama çubuğuna gömülür.
    // Windows: sağ üstte overlay; macOS: soldaki trafik ışıkları 45px'lik
    // çubuğa dikey ortalanır (soldaki içerik CSS'te platforma göre kayar).
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarOverlay: { color: '#1a1a23', symbolColor: '#e8e8ef', height: 45 } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  manager.attachWindow(win)
  graph?.attachWindow(win)
  win.on('ready-to-show', () => win.show())

  // Pencere kapanırken konum/boyutu senkron kaydet (async yazma quit'e yetişmeyebilir).
  win.on('close', () => {
    try {
      if (!win.isMinimized() && !win.isMaximized()) {
        writeFileSync(boundsFile(), JSON.stringify(win.getBounds()), 'utf8')
      }
    } catch {
      /* kaydedilemezse varsayılanla açılır */
    }
  })

  // Geliştirmede Vite dev sunucusu, üretimde derlenmiş dosya.
  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  // Dev modda dock stok Electron ikonunu gösterir — Swarmist ikonuyla değiştir.
  // (Paketli uygulamada ikon bundle'dan gelir; bu çağrı orada da zararsızdır.)
  if (process.platform === 'darwin') app.dock?.setIcon(icon)

  // Verimlilik katmanı: gömülü OTLP alıcısı + metrik deposu + koçluk.
  analytics = new AnalyticsService(app.getPath('userData'))
  void analytics.start()
  manager.setEnvProvider((opts) => analytics?.telemetryEnv(opts.telemetry) ?? {})

  // Kod bilgi grafiği (graphify) — tüm çağrılar wrapper'dan geçer.
  graph = new GraphService(app.getPath('userData'))
  registerGraphProtocol()

  // Aşama 11 — çevrimdışıyken kuyruğa girmiş portal kayıtlarını boşalt.
  void flushQueue(app.getPath('userData'))

  ipcMain.handle(IPC.PTY_CREATE, (_e, opts: PtyCreateOptions) => manager.create(opts))
  ipcMain.on(IPC.PTY_WRITE, (_e, { id, data }: { id: string; data: string }) =>
    manager.write(id, data)
  )
  ipcMain.on(
    IPC.PTY_RESIZE,
    (_e, { id, cols, rows }: { id: string; cols: number; rows: number }) =>
      manager.resize(id, cols, rows)
  )
  ipcMain.on(IPC.PTY_KILL, (_e, { id }: { id: string }) => manager.kill(id))

  ipcMain.handle(IPC.PICK_FOLDER, async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  })

  ipcMain.handle(IPC.HOME_DIR, () => os.homedir())

  // Tema değişince pencere kontrol düğmelerinin rengini uyarla.
  ipcMain.on(
    IPC.SET_TITLEBAR,
    (e, { color, symbolColor }: { color: string; symbolColor: string }) => {
      try {
        BrowserWindow.fromWebContents(e.sender)?.setTitleBarOverlay({
          color,
          symbolColor,
          height: 45
        })
      } catch {
        /* overlay desteklenmiyorsa yoksay */
      }
    }
  )

  ipcMain.handle(IPC.STATE_LOAD, () => loadState())
  ipcMain.handle(IPC.STATE_SAVE, (_e, state: AppState) => saveState(state))

  ipcMain.handle(IPC.FS_LIST, async (_e, dir: string): Promise<FsEntry[]> => {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      return entries
        .filter((e) => e.name !== '.git')
        .map((e) => ({ name: e.name, path: join(dir, e.name), isDir: e.isDirectory() }))
        .sort((a, b) =>
          a.isDir === b.isDir ? a.name.localeCompare(b.name, 'tr') : a.isDir ? -1 : 1
        )
    } catch {
      return []
    }
  })

  ipcMain.handle(IPC.GIT_INFO, (_e, dir: string) => gitInfo(dir))
  ipcMain.handle(IPC.WT_LIST, (_e, root: string) => worktreeList(root))
  ipcMain.handle(IPC.WT_ADD, (_e, { projectDir, title }: { projectDir: string; title: string }) =>
    worktreeAdd(projectDir, title)
  )
  ipcMain.handle(
    IPC.WT_REMOVE,
    (_e, { root, path, force }: { root: string; path: string; force: boolean }) =>
      worktreeRemove(root, path, force)
  )

  ipcMain.handle(IPC.FS_READ, async (_e, path: string): Promise<FileReadResult> => {
    try {
      const buf = await fs.readFile(path)
      if (buf.length > MAX_EDIT_SIZE) {
        return { ok: false, error: 'Dosya editör için çok büyük (>1,5 MB).' }
      }
      if (buf.subarray(0, 8000).includes(0)) {
        return { ok: false, error: 'İkili (binary) dosya — editörde açılamaz.' }
      }
      return { ok: true, content: buf.toString('utf8') }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle(
    IPC.FS_WRITE,
    async (_e, { path, content }: { path: string; content: string }): Promise<FileWriteResult> => {
      try {
        await fs.mkdir(join(path, '..'), { recursive: true })
        await fs.writeFile(path, content, 'utf8')
        return { ok: true }
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) }
      }
    }
  )

  ipcMain.handle(IPC.GIT_SHOW, (_e, { dir, relPath }: { dir: string; relPath: string }) =>
    gitShowHead(dir, relPath)
  )
  ipcMain.handle(IPC.WT_STATUS, (_e, dir: string) => statusFiles(dir))

  ipcMain.handle(
    IPC.SWARM_PLAN,
    async (_e, { projectDir, prompt }: { projectDir: string; prompt: string }) => {
      const res = await planSwarm(projectDir, prompt)
      analytics?.audit('swarm_plan', {
        project: projectDir,
        ok: res.ok,
        subtasks: res.subtasks?.length ?? 0
      })
      return res
    }
  )
  ipcMain.handle(
    IPC.BOARD_INIT,
    (_e, { projectDir, mission }: { projectDir: string; mission: string }) =>
      initBoard(projectDir, mission)
  )
  ipcMain.handle(IPC.REVIEW_RUN, async (_e, args: ReviewArgs) => {
    const res = await runReview(args)
    if (res.ok && res.review?.gate?.ran && !res.review.gate.ok) {
      const failed = res.review.gate.checks.filter((c) => !c.ok).map((c) => c.name)
      sendNotification(
        app.getPath('userData'),
        'gate_failed',
        `🛡✗ Kalite kapısı düştü: "${args.title}" — başarısız: ${failed.join(', ')}`
      )
    }
    analytics?.audit('review', {
      title: args.title,
      worktree: args.worktreePath,
      ok: res.ok,
      approve: res.review?.approve ?? false,
      gateOk: res.review?.gate?.ok ?? null,
      violations: res.review?.violations.length ?? 0
    })
    return res
  })
  ipcMain.handle(
    IPC.TASK_MERGE,
    async (
      _e,
      {
        projectDir,
        branch,
        taskId,
        task
      }: { projectDir: string; branch: string; taskId?: string; task?: Task }
    ) => {
      const res = await mergeTaskBranch(projectDir, branch, taskId)
      if (res.ok) {
        sendNotification(
          app.getPath('userData'),
          'task_done',
          `✅ Görev birleşti: ${branch} (+${res.insertions ?? 0}/−${res.deletions ?? 0}, ${res.files ?? 0} dosya)`
        )
      }
      analytics?.audit('merge', {
        branch,
        taskId: taskId ?? '',
        ok: res.ok,
        mergeSha: res.mergeSha ?? '',
        error: res.ok ? undefined : res.error
      })
      // A3 — başarılı merge'i görev → commit izlenebilirlik kaydına yaz.
      if (res.ok && res.mergeSha && taskId) {
        analytics?.recordAiChange({
          taskId,
          branch,
          mergeSha: res.mergeSha,
          project: projectDir,
          files: res.files ?? 0,
          insertions: res.insertions ?? 0,
          deletions: res.deletions ?? 0,
          changedFiles: res.changedFiles
        })
      }

      // Aşama 11 — Kovan portalına değişiklik kaydı. En-iyi-çaba:
      // portal kapalı/çökük olsa da merge akışı hiç etkilenmez.
      if (res.ok && res.mergeSha) {
        void publishToPortal(projectDir, branch, res.mergeSha, task, {
          files: res.files ?? 0,
          insertions: res.insertions ?? 0,
          deletions: res.deletions ?? 0,
          changedFiles: res.changedFiles
        })
      }
      return res
    }
  )

  ipcMain.handle(IPC.POLICY_GET, (_e, projectDir: string) => policyView(projectDir))
  ipcMain.handle(IPC.POLICY_INIT, async (_e, projectDir: string) => {
    await ensurePolicyFile(projectDir)
    return policyView(projectDir)
  })
  ipcMain.handle(IPC.PROMPTS_LIST, (_e, projectDir: string) => listPrompts(projectDir))
  ipcMain.handle(IPC.PROMPTS_SEED, (_e, projectDir: string) => seedPrompts(projectDir))
  ipcMain.handle(IPC.RECIPES_LIST, (_e, projectDir: string) => listRecipes(projectDir))
  ipcMain.handle(IPC.DLOG_INIT, (_e, projectDir: string) => initDecisionLog(projectDir))

  // D2 — git host + CI (gh CLI üzerinden; kimlik gh'de kalır).
  ipcMain.handle(
    IPC.CI_STATUS,
    (_e, { projectDir, branch }: { projectDir: string; branch: string }) =>
      ciStatus(projectDir, branch)
  )
  ipcMain.handle(
    IPC.PR_CREATE,
    async (
      _e,
      { projectDir, branch, title, body }: { projectDir: string; branch: string; title: string; body: string }
    ) => {
      const res = await createPr(projectDir, branch, title, body)
      analytics?.audit('pr_create', { branch, ok: res.ok, url: res.url ?? '' })
      return res
    }
  )

  // B4 — bildirimler: renderer olay yollar, süzme/gönderme main'de.
  ipcMain.on(IPC.NOTIFY_SEND, (_e, { event, text }: { event: NotifyEvent; text: string }) =>
    sendNotification(app.getPath('userData'), event, text)
  )
  ipcMain.handle(IPC.NOTIFY_CONFIG, () => ensureNotifyConfigFile(app.getPath('userData')))

  // Aşama 11 — Kovan portalı. Token hiçbir kanaldan renderer'a dönmez.
  ipcMain.handle(IPC.PORTAL_CONFIG, () => ensurePortalConfigFile(app.getPath('userData')))
  ipcMain.handle(IPC.PORTAL_STATUS, () => portalStatus(app.getPath('userData')))
  ipcMain.handle(IPC.PORTAL_FLUSH, () => flushQueue(app.getPath('userData')))
  ipcMain.handle(IPC.PORTAL_PING, () => portalPing(app.getPath('userData')))

  ipcMain.handle(IPC.ANALYTICS_DASHBOARD, () => analytics?.dashboard())
  ipcMain.handle(IPC.ANALYTICS_CARDS, () => analytics?.cards() ?? [])
  ipcMain.on(IPC.ANALYTICS_DISMISS, (_e, id: string) => analytics?.dismissCard(id))
  ipcMain.on(IPC.ANALYTICS_TASK_EVENT, (_e, ev: AnalyticsTaskEvent) =>
    analytics?.handleTaskEvent(ev)
  )
  ipcMain.handle(IPC.ANALYTICS_INFO, () => analytics?.info())
  ipcMain.handle(IPC.CACHE_HEALTH, (_e, projectDir: string) => scanCacheHealth(projectDir))

  // Kod bilgi grafiği (graphify wrapper'ı).
  ipcMain.handle(IPC.GRAPH_STATUS, (_e, projectDir: string) => graph?.status(projectDir))
  ipcMain.handle(
    IPC.GRAPH_BUILD,
    async (
      _e,
      { projectDir, update, forceViz }: { projectDir: string; update: boolean; forceViz?: boolean }
    ) => {
      const res = await graph?.build(projectDir, update, forceViz ?? false)
      analytics?.audit('graph_build', { project: projectDir, update, forceViz: !!forceViz, ok: res?.ok ?? false })
      return res
    }
  )
  ipcMain.handle(IPC.GRAPH_INSTALL, async () => {
    const res = await graph?.install()
    analytics?.audit('graph_install', { ok: res?.ok ?? false })
    return res
  })
  ipcMain.handle(IPC.GRAPH_REPORT, (_e, projectDir: string) => graph?.reportSnippet(projectDir))
  ipcMain.handle(IPC.GRAPH_SET_DOCS, (_e, on: boolean) => graph?.setDocExtraction(on))

  // C3 — denetim izini JSONL olarak dışa aktar (kaydetme diyaloğuyla).
  ipcMain.handle(IPC.AUDIT_EXPORT, async () => {
    if (!analytics) return { ok: false, error: 'Analitik katmanı hazır değil.' }
    const res = await dialog.showSaveDialog({
      title: 'Denetim izini dışa aktar',
      defaultPath: `denetim-izi-${new Date().toISOString().slice(0, 10)}.jsonl`,
      filters: [{ name: 'JSON Lines', extensions: ['jsonl'] }]
    })
    if (res.canceled || !res.filePath) return { ok: false, error: 'İptal edildi.' }
    try {
      const count = analytics.exportAudit(res.filePath)
      return { ok: true, count, path: res.filePath }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  manager.killAll()
  app.quit()
})

app.on('before-quit', () => {
  manager.killAll()
  graph?.shutdown()
  graph = null
  analytics?.shutdown()
  analytics = null
})

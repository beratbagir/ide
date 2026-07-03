import { randomUUID } from 'crypto'
import { writeFileSync } from 'fs'
import { join } from 'path'
import type {
  AnalyticsInfo,
  AnalyticsTaskEvent,
  CoachingCardData,
  DashboardData,
  MetricKey,
  PtyTelemetry
} from '../../shared/ipc'
import { Coach } from './coach'
import { COACHING } from './coach'
import { configFile, ensureConfigFile, loadConfig, type AnalyticsConfig } from './config'
import { AnalyticsDb, type DailyCounter, type TaskCounter } from './db'
import { buildDashboard, dayString } from './metrics'
import { IncidentScanner } from './incidents'
import { OtlpCollector, type LogEvent, type MetricPoint } from './otlp'
import { RegretScanner } from './regret'
import { SessionScanner } from './sessions'

// Verimlilik katmanının orkestratörü: gömülü OTLP alıcısı + oturum JSONL
// tarayıcısı + görev sonuç eşlemesi (Kaynak A/B/C) → SQLite → metrik/koçluk.

const SESSION_SCAN_MS = 5 * 60_000

export class AnalyticsService {
  private db: AnalyticsDb
  private config: AnalyticsConfig
  private collector: OtlpCollector
  private scanner: SessionScanner
  private coach: Coach
  private regret: RegretScanner
  private incidents: IncidentScanner
  private userDataDir: string
  private timers: ReturnType<typeof setInterval>[] = []
  private lastScanAt = 0
  /** Görev kimliği → tip eşlemesi (telemetri görev tipini bilmez). */
  private taskTypes = new Map<string, string>()

  constructor(userDataDir: string) {
    this.userDataDir = userDataDir
    this.config = loadConfig(userDataDir)
    void ensureConfigFile(userDataDir)
    this.db = new AnalyticsDb(join(userDataDir, 'analytics.db'))
    this.scanner = new SessionScanner(this.db, () => this.config.identity)
    this.coach = new Coach(this.db, () => this.config, this.scanner)
    this.regret = new RegretScanner(this.db, () => this.config)
    this.incidents = new IncidentScanner(this.db, () => this.config)
    this.collector = new OtlpCollector(
      (p) => this.onMetric(p),
      (e) => this.onLog(e),
      () => this.config.collector.forwardEndpoint
    )

    // Görev tiplerini kalıcı kayıttan geri yükle (uygulama yeniden açıldığında).
    for (const r of this.db.all<{ task_id: string; task_type: string }>(
      `SELECT task_id, task_type FROM task_rollup WHERE task_type != ''`
    )) {
      this.taskTypes.set(r.task_id, r.task_type)
    }
  }

  async start(): Promise<void> {
    if (!this.config.enabled) return
    try {
      await this.collector.start(this.config.collector.port)
    } catch (e) {
      console.error('[analytics] OTLP alıcısı başlatılamadı:', e)
    }
    this.timers.push(
      setInterval(() => void this.scanSessions(), SESSION_SCAN_MS),
      setInterval(() => this.safeEvaluate(), this.config.evalIntervalMinutes * 60_000),
      // Açılıştan kısa süre sonra ilk tarama + değerlendirme.
      setTimeout(() => {
        void this.scanSessions().then(() => this.safeEvaluate())
      }, 15_000) as unknown as ReturnType<typeof setInterval>
    )
  }

  shutdown(): void {
    for (const t of this.timers) clearInterval(t)
    this.timers = []
    this.collector.stop()
    this.db.close()
  }

  private async scanSessions(): Promise<void> {
    this.lastScanAt = Date.now()
    try {
      await this.scanner.scan()
    } catch (e) {
      console.error('[analytics] oturum taraması başarısız:', e)
    }
  }

  private safeEvaluate(): void {
    try {
      this.coach.evaluate()
    } catch (e) {
      console.error('[analytics] koçluk değerlendirmesi başarısız:', e)
    }
    // A4 — pişmanlık taraması (async, en-iyi-çaba).
    this.regret.scan().catch((e) => {
      console.error('[analytics] pişmanlık taraması başarısız:', e)
    })
    // D3 — olay bağı taraması (yapılandırılmışsa).
    this.incidents.scan().catch((e) => {
      console.error('[analytics] olay taraması başarısız:', e)
    })
  }

  // ── pty ortamı (Kaynak A'nın musluğu) ──────────────

  /**
   * Ajan spawn edilirken pty ortamına basılacak telemetri değişkenleri.
   * Telemetri varsayılan olarak KAPALIDIR — burada açılır ve gömülü
   * alıcıya yönlendirilir. OTEL_LOG_USER_PROMPTS bilinçli olarak
   * AYARLANMAZ: prompt içeriği loglanmaz (gizlilik).
   */
  telemetryEnv(t?: PtyTelemetry): Record<string, string> {
    const stats = this.collector.getStats()
    if (!this.config.enabled || !stats.running) return {}

    // Resource attribute değeri: virgül/eşittir ayraçlarını temizle.
    const safe = (v: string): string => v.replace(/[,=\s]+/g, '_').slice(0, 120)
    const id = this.config.identity
    const attrs: string[] = [
      `user.id=${safe(id.userId)}`,
      `team.id=${safe(id.teamId)}`,
      `department=${safe(id.department || '-')}`
    ]
    if (t?.project) attrs.push(`workspace.project=${safe(t.project)}`)
    // Graf A/B etiketi (graphify.md §7): kazanç kendi telemetrimizle kanıtlanır.
    attrs.push(`workspace.graph=${t?.graph ? '1' : '0'}`)
    if (t?.taskId) {
      attrs.push(`workspace.task_id=${safe(t.taskId)}`)
      if (t.taskType) this.taskTypes.set(t.taskId, t.taskType)
      // C3 — kim, hangi model, hangi görevi çalıştırdı.
      this.audit('agent_spawn', {
        taskId: t.taskId,
        taskType: t.taskType ?? '',
        project: t.project ?? '',
        model: t.model ?? '(varsayılan)'
      })
    }
    // Aynı kaynak nitelikli iki paralel panel, kümülatif akışları
    // karıştırmasın diye panel başına ayırt edici nitelik eklenir
    // (DB'ye yazılmaz — kardinalite etkilenmez).
    attrs.push(`workspace.pane_id=${safe(randomUUID().slice(0, 8))}`)

    return {
      CLAUDE_CODE_ENABLE_TELEMETRY: '1',
      OTEL_METRICS_EXPORTER: 'otlp',
      OTEL_LOGS_EXPORTER: 'otlp',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${stats.port}`,
      // Delta metriklerin sessizce düşmesini önler (TALIMAT §1.A).
      OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: 'cumulative',
      // 50+ kişide kardinalite patlamasını önler.
      OTEL_METRICS_INCLUDE_SESSION_ID: 'false',
      // Yerel alıcı için kısa aralık — pano gecikmesi düşük kalsın.
      OTEL_METRIC_EXPORT_INTERVAL: '10000',
      OTEL_LOGS_EXPORT_INTERVAL: '5000',
      OTEL_RESOURCE_ATTRIBUTES: attrs.join(',')
    }
  }

  // ── OTel akışının DB'ye yazılması ──────────────────

  private dims(resource: Record<string, string>, timeMs: number, model = ''): {
    day: string
    userId: string
    teamId: string
    department: string
    taskType: string
    model: string
    taskId?: string
  } {
    const taskId = resource['workspace.task_id']
    return {
      day: dayString(new Date(timeMs)),
      userId: resource['user.id'] || this.config.identity.userId,
      teamId: resource['team.id'] || this.config.identity.teamId,
      department: resource['department'] || this.config.identity.department,
      taskType: (taskId && this.taskTypes.get(taskId)) || '',
      model,
      taskId
    }
  }

  private onMetric(p: MetricPoint): void {
    const d = this.dims(p.resource, p.timeMs, p.attrs.model ?? '')
    const daily: Partial<Record<DailyCounter, number>> = {}
    const task: Partial<Record<TaskCounter, number>> = {}

    switch (p.name) {
      case 'claude_code.token.usage': {
        const map: Record<string, DailyCounter & TaskCounter> = {
          input: 'input_tokens',
          output: 'output_tokens',
          cacheRead: 'cache_read',
          cacheCreation: 'cache_creation'
        }
        const col = map[p.attrs.type ?? '']
        if (!col) return
        daily[col] = p.delta
        task[col] = p.delta
        break
      }
      case 'claude_code.cost.usage':
        daily.cost_usd = p.delta
        task.cost_usd = p.delta
        break
      case 'claude_code.code_edit_tool.decision': {
        const dec = p.attrs.decision
        if (dec === 'accept') daily.accepts = p.delta
        else if (dec === 'reject') daily.rejects = p.delta
        break
      }
      case 'claude_code.session.count':
        daily.sessions = p.delta
        break
      case 'claude_code.active_time.total':
        daily.active_secs = p.delta
        break
      case 'claude_code.lines_of_code.count':
        if (p.attrs.type === 'removed') daily.lines_removed = p.delta
        else daily.lines_added = p.delta
        break
      case 'claude_code.commit.count':
        daily.commits = p.delta
        break
      case 'claude_code.pull_request.count':
        daily.prs = p.delta
        break
      default:
        return
    }

    try {
      this.db.bumpDaily(d, daily)
      if (d.taskId && Object.keys(task).length > 0) {
        this.db.ensureTask(d.taskId, d.userId, d.taskType, p.resource['workspace.project'] ?? '')
        this.db.bumpTask(d.taskId, task)
      }
    } catch (e) {
      console.error('[analytics] metrik yazılamadı:', e)
    }
  }

  private onLog(e: LogEvent): void {
    const d = this.dims(e.resource, e.timeMs, e.attrs.model ?? '')
    const daily: Partial<Record<DailyCounter, number>> = {}
    const task: Partial<Record<TaskCounter, number>> = {}

    switch (e.name) {
      case 'claude_code.user_prompt':
        daily.prompts = 1
        task.prompts = 1
        break
      case 'claude_code.api_request':
        daily.requests = 1
        task.requests = 1
        break
      case 'claude_code.api_error':
        daily.api_errors = 1
        break
      default:
        return // tool_result/tool_decision: karar sayımı metrikten gelir
    }

    try {
      this.db.bumpDaily(d, daily)
      if (d.taskId && Object.keys(task).length > 0) {
        this.db.ensureTask(d.taskId, d.userId, d.taskType, e.resource['workspace.project'] ?? '')
        this.db.bumpTask(d.taskId, task)
      }
    } catch (err) {
      console.error('[analytics] olay yazılamadı:', err)
    }
  }

  // ── Kaynak C: uygulamanın görev yaşam döngüsü ──────

  handleTaskEvent(ev: AnalyticsTaskEvent): void {
    const userId = this.config.identity.userId
    this.audit(`task_${ev.event}`, {
      taskId: ev.taskId,
      taskType: ev.taskType ?? this.taskTypes.get(ev.taskId) ?? '',
      project: ev.project ?? ''
    })
    try {
      switch (ev.event) {
        case 'start':
          if (ev.taskType) this.taskTypes.set(ev.taskId, ev.taskType)
          this.db.ensureTask(ev.taskId, userId, ev.taskType ?? '', ev.project ?? '')
          if (ev.graph) {
            this.db.run(`UPDATE task_rollup SET graph = 1 WHERE task_id = ?`, [ev.taskId])
          }
          break
        case 'cancel':
          this.db.ensureTask(ev.taskId, userId, this.taskTypes.get(ev.taskId) ?? '', ev.project ?? '')
          this.db.bumpTask(ev.taskId, { cancels: 1 })
          break
        case 'merge':
          this.db.ensureTask(ev.taskId, userId, this.taskTypes.get(ev.taskId) ?? '', ev.project ?? '')
          this.db.setTaskOutcome(ev.taskId, 'merged')
          break
        case 'abandon':
          this.db.ensureTask(ev.taskId, userId, this.taskTypes.get(ev.taskId) ?? '', ev.project ?? '')
          this.db.setTaskOutcome(ev.taskId, 'abandoned')
          break
      }
    } catch (e) {
      console.error('[analytics] görev olayı yazılamadı:', e)
    }
  }

  /**
   * C3 — denetim izi: önemli eylemleri append-only kaydeder. Silme/güncelleme
   * API'si bilinçli olarak yok. detail'e prompt içeriği YAZILMAZ.
   */
  audit(action: string, detail: Record<string, unknown> = {}): void {
    try {
      this.db.run(`INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?, ?, ?, ?)`, [
        Date.now(),
        this.config.identity.userId,
        action,
        JSON.stringify(detail)
      ])
    } catch (e) {
      console.error('[analytics] denetim kaydı yazılamadı:', e)
    }
  }

  /** Denetim izini JSONL olarak dışa aktarır; kayıt sayısını döndürür. */
  exportAudit(toFile: string): number {
    const rows = this.db.all<{ id: number; ts: number; user_id: string; action: string; detail: string }>(
      `SELECT * FROM audit_log ORDER BY id`
    )
    const lines = rows.map((r) =>
      JSON.stringify({
        id: r.id,
        ts: new Date(r.ts).toISOString(),
        user: r.user_id,
        action: r.action,
        detail: JSON.parse(r.detail)
      })
    )
    writeFileSync(toFile, lines.join('\n') + (lines.length ? '\n' : ''), 'utf8')
    return rows.length
  }

  /** A3 — etiketli merge'in izlenebilirlik kaydı. */
  recordAiChange(row: {
    taskId: string
    branch: string
    mergeSha: string
    project: string
    files: number
    insertions: number
    deletions: number
    changedFiles?: string[]
  }): void {
    try {
      this.db.run(
        `INSERT OR REPLACE INTO ai_changes
           (merge_sha, task_id, branch, project, files, insertions, deletions, merged_at, files_list)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.mergeSha,
          row.taskId,
          row.branch,
          row.project,
          row.files,
          row.insertions,
          row.deletions,
          Date.now(),
          JSON.stringify(row.changedFiles ?? [])
        ]
      )
    } catch (e) {
      console.error('[analytics] AI değişiklik kaydı yazılamadı:', e)
    }
  }

  // ── IPC yüzeyi ─────────────────────────────────────

  async dashboard(): Promise<DashboardData> {
    try {
      // Pano açılırken oturum verisi bayatsa tazele.
      if (Date.now() - this.lastScanAt > 2 * 60_000) await this.scanSessions()
      const cfg = this.config
      const from = dayString(new Date(Date.now() - cfg.windowDays * 86400_000))
      return buildDashboard(this.db, cfg, {
        incidents: this.incidents.list(),
        cacheNoRead: this.scanner.noReadShare(from),
        collector: {
          ...this.collector.getStats(),
          endpoint: `http://127.0.0.1:${this.collector.getStats().port}`
        },
        configPath: configFile(this.userDataDir)
      })
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        cards: [],
        totals: {
          inputTokens: 0,
          outputTokens: 0,
          cacheRead: 0,
          cacheCreation: 0,
          costUsd: 0,
          requests: 0,
          sessions: 0,
          activeHours: 0,
          mergedTasks: 0,
          abandonedTasks: 0,
          abandonedTokens: 0,
          costPerMerged: null
        },
        byTaskType: [],
        aiChanges: [],
        incidents: [],
        graphAb: [],
        opportunity: null,
        collector: {
          running: false,
          port: 0,
          endpoint: '',
          metricPoints: 0,
          logEvents: 0,
          lastIngestAt: null
        },
        configPath: configFile(this.userDataDir)
      }
    }
  }

  /** Aktif koçluk kartları — YALNIZCA bu makinenin kullanıcısına. */
  cards(): CoachingCardData[] {
    this.config = loadConfig(this.userDataDir) // eşik düzenlemeleri anında etkisin
    try {
      return this.db.activeCards(this.config.identity.userId).map((r) => ({
        id: r.id,
        metric: r.metric as MetricKey,
        title: COACHING[r.metric as MetricKey]?.title ?? r.metric,
        diagnosis: r.diagnosis,
        tips: JSON.parse(r.tips) as string[],
        value: r.value,
        baseline: r.baseline,
        teamMedian: r.team_median,
        unit: (r.unit as 'ratio' | 'tokens' | 'count') ?? 'ratio',
        createdAt: r.created_at
      }))
    } catch {
      return []
    }
  }

  dismissCard(id: string): void {
    this.db.dismissCard(id)
  }

  info(): AnalyticsInfo {
    return {
      enabled: this.config.enabled,
      userId: this.config.identity.userId,
      teamId: this.config.identity.teamId,
      configPath: configFile(this.userDataDir)
    }
  }
}

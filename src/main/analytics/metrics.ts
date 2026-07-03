import type {
  AiChangeRow,
  DashboardData,
  GraphAbRow,
  IncidentRow,
  MetricCardData,
  TaskTypeRow,
  TrendPoint
} from '../../shared/ipc'
import type { AnalyticsConfig } from './config'
import type { AnalyticsDb } from './db'

// Metrik hesapları. ALTIN KURAL (TALIMAT): ham token sayısı "etkinlik"
// değildir — buradaki asıl sinyaller hep oranlardır (payda = çıktı/sonuç).

export function dayString(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const g = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${g}`
}

export function daysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return dayString(d)
}

export interface DailySums {
  input: number
  output: number
  cacheRead: number
  cacheCreation: number
  cache5m: number
  cache1h: number
  cost: number
  requests: number
  prompts: number
  sessions: number
  activeSecs: number
  accepts: number
  rejects: number
  apiErrors: number
  commits: number
  prs: number
}

const SUM_SQL = `
  SUM(input_tokens) AS input, SUM(output_tokens) AS output,
  SUM(cache_read) AS cacheRead, SUM(cache_creation) AS cacheCreation,
  SUM(cache_5m) AS cache5m, SUM(cache_1h) AS cache1h,
  SUM(cost_usd) AS cost, SUM(requests) AS requests, SUM(prompts) AS prompts,
  SUM(sessions) AS sessions, SUM(active_secs) AS activeSecs,
  SUM(accepts) AS accepts, SUM(rejects) AS rejects, SUM(api_errors) AS apiErrors,
  SUM(commits) AS commits, SUM(prs) AS prs`

function zeroSums(): DailySums {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
    cache5m: 0,
    cache1h: 0,
    cost: 0,
    requests: 0,
    prompts: 0,
    sessions: 0,
    activeSecs: 0,
    accepts: 0,
    rejects: 0,
    apiErrors: 0,
    commits: 0,
    prs: 0
  }
}

function normalize(row: Partial<DailySums> | undefined): DailySums {
  const z = zeroSums()
  if (!row) return z
  for (const k of Object.keys(z) as (keyof DailySums)[]) {
    const v = row[k]
    z[k] = typeof v === 'number' && Number.isFinite(v) ? v : 0
  }
  return z
}

/** [from, to] gün aralığının toplamları (opsiyonel kullanıcı süzgeci). */
export function sumDaily(
  db: AnalyticsDb,
  from: string,
  to: string,
  userId?: string
): DailySums {
  const row = db.get<Partial<DailySums>>(
    `SELECT ${SUM_SQL} FROM daily WHERE day >= ? AND day <= ?${userId ? ' AND user_id = ?' : ''}`,
    userId ? [from, to, userId] : [from, to]
  )
  return normalize(row)
}

/** Gün gün toplamlar — trend serileri için. */
export function sumDailyByDay(
  db: AnalyticsDb,
  from: string,
  to: string
): Map<string, DailySums> {
  const rows = db.all<Partial<DailySums> & { day: string }>(
    `SELECT day, ${SUM_SQL} FROM daily WHERE day >= ? AND day <= ? GROUP BY day ORDER BY day`,
    [from, to]
  )
  return new Map(rows.map((r) => [r.day, normalize(r)]))
}

// ── Oran metrikleri ────────────────────────────────

export const cacheHit = (s: DailySums): number | null =>
  s.input + s.cacheRead > 0 ? s.cacheRead / (s.input + s.cacheRead) : null

export const acceptRate = (s: DailySums): number | null =>
  s.accepts + s.rejects > 0 ? s.accepts / (s.accepts + s.rejects) : null

export const retryRate = (s: DailySums): number | null =>
  s.requests > 0 ? Math.min(1, (s.apiErrors + s.rejects) / s.requests) : null

export const inputPerRequest = (s: DailySums): number | null =>
  s.requests > 0 ? s.input / s.requests : null

/** Basit görev tiplerinde pahalı model maliyet payı (model doğru-boyutlama). */
export function expensiveShare(
  db: AnalyticsDb,
  cfg: AnalyticsConfig,
  from: string,
  to: string,
  userId?: string
): { share: number | null; samples: number } {
  if (cfg.simpleTaskTypes.length === 0) return { share: null, samples: 0 }
  const marks = cfg.simpleTaskTypes.map(() => '?').join(',')
  const row = db.get<{ total: number; exp: number; reqs: number }>(
    `SELECT SUM(cost_usd) AS total, SUM(requests) AS reqs,
            SUM(CASE WHEN LOWER(model) LIKE ? THEN cost_usd ELSE 0 END) AS exp
     FROM daily
     WHERE day >= ? AND day <= ? AND task_type IN (${marks})${userId ? ' AND user_id = ?' : ''}`,
    [
      `%${cfg.expensiveModelPattern.toLowerCase()}%`,
      from,
      to,
      ...cfg.simpleTaskTypes,
      ...(userId ? [userId] : [])
    ]
  )
  const total = row?.total ?? 0
  const samples = row?.reqs ?? 0
  if (total <= 0) return { share: null, samples }
  return { share: (row?.exp ?? 0) / total, samples }
}

// ── Sonuca bağlı metrikler (Kaynak C) ──────────────

export interface TaskOutcomeStats {
  started: number
  merged: number
  abandoned: number
  finished: number
  cancels: number
  abandonedTokens: number
  mergedCost: number
  costPerMerged: number | null
  abandonedShare: number | null
  cancelRate: number | null
}

export function taskOutcomes(
  db: AnalyticsDb,
  sinceMs: number,
  userId?: string,
  taskType?: string
): TaskOutcomeStats {
  const row = db.get<{
    started: number
    merged: number
    abandoned: number
    cancels: number
    abandonedTokens: number
    mergedCost: number
  }>(
    `SELECT COUNT(*) AS started,
            SUM(CASE WHEN outcome = 'merged' THEN 1 ELSE 0 END) AS merged,
            SUM(CASE WHEN outcome = 'abandoned' THEN 1 ELSE 0 END) AS abandoned,
            SUM(CASE WHEN cancels > 0 THEN 1 ELSE 0 END) AS cancels,
            SUM(CASE WHEN outcome = 'abandoned' THEN input_tokens + output_tokens ELSE 0 END) AS abandonedTokens,
            SUM(CASE WHEN outcome = 'merged' THEN cost_usd ELSE 0 END) AS mergedCost
     FROM task_rollup
     WHERE started_at >= ?${userId ? ' AND user_id = ?' : ''}${taskType ? ' AND task_type = ?' : ''}`,
    [sinceMs, ...(userId ? [userId] : []), ...(taskType ? [taskType] : [])]
  )
  const started = row?.started ?? 0
  const merged = row?.merged ?? 0
  const abandoned = row?.abandoned ?? 0
  const finished = merged + abandoned
  return {
    started,
    merged,
    abandoned,
    finished,
    cancels: row?.cancels ?? 0,
    abandonedTokens: row?.abandonedTokens ?? 0,
    mergedCost: row?.mergedCost ?? 0,
    costPerMerged: merged > 0 ? (row?.mergedCost ?? 0) / merged : null,
    abandonedShare: finished > 0 ? abandoned / finished : null,
    cancelRate: started > 0 ? (row?.cancels ?? 0) / started : null
  }
}

/** Görev başına ortalama istek (oturum derinliği / debelenme sinyali). */
export function sessionDepth(
  db: AnalyticsDb,
  sinceMs: number,
  userId?: string,
  taskType?: string
): { value: number | null; samples: number } {
  const row = db.get<{ n: number; avg: number }>(
    `SELECT COUNT(*) AS n, AVG(requests) AS avg
     FROM task_rollup
     WHERE started_at >= ? AND requests > 0${userId ? ' AND user_id = ?' : ''}${taskType ? ' AND task_type = ?' : ''}`,
    [sinceMs, ...(userId ? [userId] : []), ...(taskType ? [taskType] : [])]
  )
  return { value: row && row.n > 0 ? row.avg : null, samples: row?.n ?? 0 }
}

export function taskTypeRows(db: AnalyticsDb, sinceMs: number): TaskTypeRow[] {
  const rows = db.all<{
    taskType: string
    tasks: number
    merged: number
    abandoned: number
    tokens: number
    costUsd: number
    avgRequests: number | null
  }>(
    `SELECT CASE WHEN task_type = '' THEN 'diğer' ELSE task_type END AS taskType,
            COUNT(*) AS tasks,
            SUM(CASE WHEN outcome = 'merged' THEN 1 ELSE 0 END) AS merged,
            SUM(CASE WHEN outcome = 'abandoned' THEN 1 ELSE 0 END) AS abandoned,
            SUM(input_tokens + output_tokens) AS tokens,
            SUM(cost_usd) AS costUsd,
            AVG(CASE WHEN requests > 0 THEN requests END) AS avgRequests
     FROM task_rollup WHERE started_at >= ?
     GROUP BY taskType ORDER BY tokens DESC`,
    [sinceMs]
  )
  return rows.map((r) => ({
    taskType: r.taskType,
    tasks: r.tasks ?? 0,
    merged: r.merged ?? 0,
    abandoned: r.abandoned ?? 0,
    tokens: r.tokens ?? 0,
    costUsd: r.costUsd ?? 0,
    avgRequests: r.avgRequests
  }))
}

/** A3 — son birleşen AI katkıları (en yeni önce). */
export function aiChanges(db: AnalyticsDb, limit = 20): AiChangeRow[] {
  return db
    .all<{
      task_id: string
      branch: string
      merge_sha: string
      project: string
      files: number
      insertions: number
      deletions: number
      merged_at: number
    }>(`SELECT * FROM ai_changes ORDER BY merged_at DESC LIMIT ?`, [limit])
    .map((r) => ({
      taskId: r.task_id,
      branch: r.branch,
      mergeSha: r.merge_sha,
      project: r.project,
      files: r.files,
      insertions: r.insertions,
      deletions: r.deletions,
      mergedAt: r.merged_at
    }))
}

/**
 * Graf A/B (graphify.md §7): "görev başına istek başına girdi token'ı",
 * graf açık ve kapalı görevlerde — özelliğin kazancı kendi verimizle ölçülür.
 */
export function graphAb(db: AnalyticsDb, sinceMs: number): GraphAbRow[] {
  const rows = db.all<{ graph: number; tasks: number; ipr: number | null }>(
    `SELECT graph, COUNT(*) AS tasks, AVG(input_tokens * 1.0 / requests) AS ipr
     FROM task_rollup
     WHERE started_at >= ? AND requests > 0
     GROUP BY graph ORDER BY graph`,
    [sinceMs]
  )
  return rows.map((r) => ({
    graph: r.graph === 1,
    tasks: r.tasks,
    inputPerRequest: r.ipr
  }))
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

// ── Yönetici panosu ────────────────────────────────

function trend(
  byDay: Map<string, DailySums>,
  days: string[],
  f: (s: DailySums) => number | null
): TrendPoint[] {
  return days
    .map((day) => {
      const s = byDay.get(day)
      const v = s ? f(s) : null
      return v === null ? null : { day, value: v }
    })
    .filter((p): p is TrendPoint => p !== null)
}

function deltaOf(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null
  return (cur - prev) / Math.abs(prev)
}

/**
 * Yönetici panosu — TOPLU/ekip görünümü. Bilinçli olarak kişi bazlı hiçbir
 * kırılım içermez (TALIMAT §5: isim-sıralaması yapılmaz).
 */
export function buildDashboard(
  db: AnalyticsDb,
  cfg: AnalyticsConfig,
  extras: {
    incidents: IncidentRow[]
    cacheNoRead: { share: number | null; samples: number }
    collector: DashboardData['collector']
    configPath: string
  }
): DashboardData {
  const w = cfg.windowDays
  const today = daysAgo(0)
  const curFrom = daysAgo(w - 1)
  const prevFrom = daysAgo(2 * w - 1)
  const prevTo = daysAgo(w)
  const trendFrom = daysAgo(27)

  const cur = sumDaily(db, curFrom, today)
  const prev = sumDaily(db, prevFrom, prevTo)
  const byDay = sumDailyByDay(db, trendFrom, today)
  const days: string[] = []
  for (let i = 27; i >= 0; i--) days.push(daysAgo(i))

  const curExp = expensiveShare(db, cfg, curFrom, today)
  const prevExp = expensiveShare(db, cfg, prevFrom, prevTo)

  const sinceMs = Date.now() - w * 86400_000
  const prevSinceMs = Date.now() - 2 * w * 86400_000
  const outcomes = taskOutcomes(db, sinceMs)

  const cards: MetricCardData[] = [
    {
      // C2 — yönetici ekip harcamasını görür (toplam; kişi kırılımı YOK).
      key: 'team_cost',
      label: 'Ekip harcaması (7 gün)',
      value: cur.cost > 0 ? cur.cost : null,
      unit: 'usd',
      trend: trend(byDay, days, (s) => (s.cost > 0 ? s.cost : null)),
      higherIsBetter: false,
      delta: deltaOf(cur.cost || null, prev.cost || null)
    },
    {
      key: 'cache_hit',
      label: 'Cache isabet oranı',
      value: cacheHit(cur),
      unit: 'ratio',
      trend: trend(byDay, days, cacheHit),
      higherIsBetter: true,
      delta: deltaOf(cacheHit(cur), cacheHit(prev))
    },
    {
      key: 'accept_rate',
      label: 'Kabul oranı',
      value: acceptRate(cur),
      unit: 'ratio',
      trend: trend(byDay, days, acceptRate),
      higherIsBetter: true,
      delta: deltaOf(acceptRate(cur), acceptRate(prev))
    },
    {
      key: 'retry_rate',
      label: 'Boşa iş oranı',
      value: retryRate(cur),
      unit: 'ratio',
      trend: trend(byDay, days, retryRate),
      higherIsBetter: false,
      delta: deltaOf(retryRate(cur), retryRate(prev))
    },
    {
      key: 'expensive_share',
      label: 'Basit işte pahalı model',
      value: curExp.share,
      unit: 'ratio',
      trend: [],
      higherIsBetter: false,
      delta: deltaOf(curExp.share, prevExp.share)
    },
    {
      key: 'context_bloat',
      label: 'İstek başına girdi',
      value: inputPerRequest(cur),
      unit: 'tokens',
      trend: trend(byDay, days, inputPerRequest),
      higherIsBetter: false,
      delta: deltaOf(inputPerRequest(cur), inputPerRequest(prev))
    },
    {
      key: 'cost_per_merged',
      label: 'Birleşen görev başına maliyet',
      value: outcomes.costPerMerged,
      unit: 'usd',
      trend: trend(byDay, days, (s) => (s.cost > 0 ? s.cost : null)),
      higherIsBetter: false,
      delta: deltaOf(
        outcomes.costPerMerged,
        taskOutcomes(db, prevSinceMs).costPerMerged
      )
    },
    {
      key: 'cache_noread',
      label: 'Cache yazıp okumayan oturum',
      value: extras.cacheNoRead.share,
      unit: 'ratio',
      trend: [],
      higherIsBetter: false,
      delta: null
    }
  ]

  return {
    ok: true,
    cards,
    totals: {
      inputTokens: cur.input,
      outputTokens: cur.output,
      cacheRead: cur.cacheRead,
      cacheCreation: cur.cacheCreation,
      costUsd: cur.cost,
      requests: cur.requests,
      sessions: cur.sessions,
      activeHours: cur.activeSecs / 3600,
      mergedTasks: outcomes.merged,
      abandonedTasks: outcomes.abandoned,
      abandonedTokens: outcomes.abandonedTokens,
      costPerMerged: outcomes.costPerMerged
    },
    byTaskType: taskTypeRows(db, sinceMs),
    aiChanges: aiChanges(db),
    incidents: extras.incidents,
    graphAb: graphAb(db, Date.now() - 28 * 86400_000),
    opportunity: findOpportunity(cards, outcomes.abandonedShare),
    collector: extras.collector,
    configPath: extras.configPath
  }
}

// "Önce sistemi düzelt, sonra kişiyi" (TALIMAT §6.4): en çok kanayan ekip
// metriği için sistemik (şablon/varsayılan/cache ayarı) öneri üret.
const OPPORTUNITY: Record<string, string> = {
  cache_hit:
    'Ekip genelinde cache isabeti düşük — paylaşılan sistem bağlamını/şablonları sabitleyin (sabit içerik başta, değişken sonda) ve çoklu-agent akışlarında 1 saatlik cache TTL değerlendirin.',
  accept_rate:
    'Öneriler sık geri çevriliyor — görev şablonlarına beklenen sonuç, kısıtlar ve bir örnek ekleyin; bu pano genelinde ortak bir kazanım.',
  retry_rate:
    'Boşa iş yüksek — ekipçe prompt şablonlarını netleştirin ve hata mesajını yapıştırma alışkanlığı kazandırın.',
  expensive_share:
    'Rutin işlerde pahalı model kullanılıyor — basit görev tipleri için varsayılan modeli Sonnet/Haiku yapın; Opus zor muhakemeye kalsın.',
  context_bloat:
    'İstek başına bağlam şişiyor — temiz oturum (/clear) alışkanlığı ve görevleri ilgili dizinle sınırlama ekip genelinde girdi maliyetini düşürür.',
  cost_per_merged:
    'Birleşen iş başına maliyet artıyor — görevleri daha küçük ve tamamlanabilir tanımlayın; yarım kalan işleri kapatın.',
  cache_noread:
    "Cache'e yazılıp hiç okunmayan oturumlar var — kısa işlerde aynı oturumda kalın; oturumu hemen kapatmak yazma primini boşa harcar.",
  abandoned_share:
    'Terk edilen iş payı yüksek — swarm planlarını daha küçük görevlere bölün ve inceleme kapısında bekleyenleri sonuçlandırın.'
}

function findOpportunity(
  cards: MetricCardData[],
  abandonedShare: number | null
): { metric: string; message: string } | null {
  let worst: { metric: string; score: number } | null = null
  for (const c of cards) {
    if (c.delta === null) continue
    // Kötüleşme skoru: iyi yön hesaba katılarak negatif = kötüleşme.
    const score = c.higherIsBetter ? c.delta : -c.delta
    if (score < -0.15 && (!worst || score < worst.score)) {
      worst = { metric: c.key, score }
    }
  }
  if (abandonedShare !== null && abandonedShare > 0.4) {
    const score = -abandonedShare
    if (!worst || score < worst.score) worst = { metric: 'abandoned_share', score }
  }
  if (!worst) return null
  return { metric: worst.metric, message: OPPORTUNITY[worst.metric] ?? '' }
}

import { Database } from 'node-sqlite3-wasm'

// Toplulaştırılmış metrik deposu (TALIMAT §8): ham olaylar DEĞİL,
// gün/kişi/görev-tipi/model bazında toplanmış satırlar tutulur.
// node-sqlite3-wasm = gerçek SQLite, native derleme gerektirmez
// (projenin "npm install → derleme adımı yok" ilkesine uygun).

/** daily tablosunda arttırılabilir sayaç kolonları. */
export const DAILY_COUNTERS = [
  'input_tokens',
  'output_tokens',
  'cache_read',
  'cache_creation',
  'cache_5m',
  'cache_1h',
  'cost_usd',
  'requests',
  'prompts',
  'sessions',
  'active_secs',
  'accepts',
  'rejects',
  'api_errors',
  'lines_added',
  'lines_removed',
  'commits',
  'prs'
] as const

export type DailyCounter = (typeof DAILY_COUNTERS)[number]

export interface DailyDims {
  day: string // YYYY-MM-DD (yerel)
  userId: string
  teamId: string
  department: string
  taskType: string // '' = görev dışı / bilinmiyor
  model: string // '' = modelden bağımsız sayaç
}

export const TASK_COUNTERS = [
  'input_tokens',
  'output_tokens',
  'cache_read',
  'cache_creation',
  'cost_usd',
  'requests',
  'prompts',
  'cancels'
] as const

export type TaskCounter = (typeof TASK_COUNTERS)[number]

export interface CoachingCardRow {
  id: string
  user_id: string
  metric: string
  diagnosis: string
  tips: string // JSON dizi
  value: number
  baseline: number | null
  team_median: number | null
  unit: string
  created_at: number
  dismissed_at: number | null
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL,
  user_id TEXT NOT NULL,
  team_id TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  task_type TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  ${DAILY_COUNTERS.map((c) => `${c} REAL NOT NULL DEFAULT 0`).join(',\n  ')},
  PRIMARY KEY (day, user_id, task_type, model)
);
CREATE INDEX IF NOT EXISTS idx_daily_day ON daily(day);

CREATE TABLE IF NOT EXISTS task_rollup (
  task_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  task_type TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  ${TASK_COUNTERS.map((c) => `${c} REAL NOT NULL DEFAULT 0`).join(',\n  ')},
  outcome TEXT NOT NULL DEFAULT 'open', -- open | merged | abandoned
  started_at INTEGER,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS baselines (
  user_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  task_type TEXT NOT NULL DEFAULT '',
  personal REAL,
  team_median REAL,
  samples REAL,
  computed_at INTEGER,
  PRIMARY KEY (user_id, metric, task_type)
);

CREATE TABLE IF NOT EXISTS coaching_cards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  diagnosis TEXT NOT NULL,
  tips TEXT NOT NULL,
  value REAL NOT NULL,
  baseline REAL,
  team_median REAL,
  unit TEXT NOT NULL DEFAULT 'ratio',
  created_at INTEGER NOT NULL,
  dismissed_at INTEGER
);

-- A3: AI üretimi değişikliklerin görev → merge commit eşlemesi.
CREATE TABLE IF NOT EXISTS ai_changes (
  merge_sha TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  project TEXT NOT NULL DEFAULT '',
  files INTEGER NOT NULL DEFAULT 0,
  insertions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  merged_at INTEGER NOT NULL
);

-- C3: append-only denetim izi (kim, ne, ne zaman; model dahil).
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
);

-- Kaynak B: oturum JSONL dosyalarının artımlı tarama durumu.
CREATE TABLE IF NOT EXISTS session_scan (
  file TEXT PRIMARY KEY,
  offset INTEGER NOT NULL DEFAULT 0,
  mtime REAL NOT NULL DEFAULT 0,
  day TEXT NOT NULL DEFAULT '',
  cache_read_total REAL NOT NULL DEFAULT 0,
  cache_creation_total REAL NOT NULL DEFAULT 0
);
`

export class AnalyticsDb {
  private db: Database

  constructor(file: string) {
    this.db = new Database(file)
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec('PRAGMA synchronous = NORMAL;')
    this.db.exec(SCHEMA)
    // Göç: graf A/B etiketi (graphify entegrasyonu) — kolon yoksa ekle.
    try {
      this.db.exec(`ALTER TABLE task_rollup ADD COLUMN graph INTEGER NOT NULL DEFAULT 0`)
    } catch {
      /* kolon zaten var */
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch {
      /* zaten kapalı */
    }
  }

  /** Gün/kişi/tip/model satırındaki sayaçları arttırır (upsert). */
  bumpDaily(dims: DailyDims, counters: Partial<Record<DailyCounter, number>>): void {
    const cols = Object.keys(counters).filter(
      (c) => DAILY_COUNTERS.includes(c as DailyCounter) && Number.isFinite(counters[c as DailyCounter])
    ) as DailyCounter[]
    if (cols.length === 0) return
    const sql = `
      INSERT INTO daily (day, user_id, team_id, department, task_type, model, ${cols.join(', ')})
      VALUES (?, ?, ?, ?, ?, ?, ${cols.map(() => '?').join(', ')})
      ON CONFLICT(day, user_id, task_type, model) DO UPDATE SET
        team_id = excluded.team_id,
        department = excluded.department,
        ${cols.map((c) => `${c} = ${c} + excluded.${c}`).join(',\n        ')}
    `
    this.db.run(sql, [
      dims.day,
      dims.userId,
      dims.teamId,
      dims.department,
      dims.taskType,
      dims.model,
      ...cols.map((c) => counters[c] as number)
    ])
  }

  /** Görev satırını (yoksa) açar — Kaynak C eşlemesinin çapası. */
  ensureTask(taskId: string, userId: string, taskType: string, project: string): void {
    this.db.run(
      `INSERT INTO task_rollup (task_id, user_id, task_type, project, started_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         user_id = excluded.user_id,
         task_type = CASE WHEN excluded.task_type != '' THEN excluded.task_type ELSE task_rollup.task_type END,
         project = CASE WHEN excluded.project != '' THEN excluded.project ELSE task_rollup.project END`,
      [taskId, userId, taskType, project, Date.now()]
    )
  }

  bumpTask(taskId: string, counters: Partial<Record<TaskCounter, number>>): void {
    const cols = Object.keys(counters).filter(
      (c) => TASK_COUNTERS.includes(c as TaskCounter) && Number.isFinite(counters[c as TaskCounter])
    ) as TaskCounter[]
    if (cols.length === 0) return
    this.db.run(
      `UPDATE task_rollup SET ${cols.map((c) => `${c} = ${c} + ?`).join(', ')} WHERE task_id = ?`,
      [...cols.map((c) => counters[c] as number), taskId]
    )
  }

  setTaskOutcome(taskId: string, outcome: 'merged' | 'abandoned'): void {
    this.db.run(`UPDATE task_rollup SET outcome = ?, ended_at = ? WHERE task_id = ?`, [
      outcome,
      Date.now(),
      taskId
    ])
  }

  // ── Genel sorgu yardımcıları ───────────────────────

  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    return this.db.all(sql, params as never) as T[]
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    return this.db.get(sql, params as never) as T | undefined
  }

  run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params as never)
  }

  // ── Taban çizgileri ve koçluk kartları ─────────────

  saveBaseline(
    userId: string,
    metric: string,
    taskType: string,
    personal: number | null,
    teamMedian: number | null,
    samples: number
  ): void {
    this.db.run(
      `INSERT INTO baselines (user_id, metric, task_type, personal, team_median, samples, computed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, metric, task_type) DO UPDATE SET
         personal = excluded.personal,
         team_median = excluded.team_median,
         samples = excluded.samples,
         computed_at = excluded.computed_at`,
      [userId, metric, taskType, personal, teamMedian, samples, Date.now()]
    )
  }

  insertCard(row: Omit<CoachingCardRow, 'dismissed_at'>): void {
    this.db.run(
      `INSERT INTO coaching_cards (id, user_id, metric, diagnosis, tips, value, baseline, team_median, unit, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.user_id,
        row.metric,
        row.diagnosis,
        row.tips,
        row.value,
        row.baseline,
        row.team_median,
        row.unit,
        row.created_at
      ]
    )
  }

  /** Kullanıcının kapatılmamış kartları (yalnızca kendisine gösterilir). */
  activeCards(userId: string): CoachingCardRow[] {
    return this.db.all(
      `SELECT * FROM coaching_cards WHERE user_id = ? AND dismissed_at IS NULL ORDER BY created_at DESC`,
      [userId]
    ) as unknown as CoachingCardRow[]
  }

  dismissCard(id: string): void {
    this.db.run(`UPDATE coaching_cards SET dismissed_at = ? WHERE id = ?`, [Date.now(), id])
  }

  /** Aynı metrik için en son kart zamanı (cooldown denetimi). */
  lastCardAt(userId: string, metric: string): number | null {
    const row = this.db.get(
      `SELECT MAX(created_at) AS t FROM coaching_cards WHERE user_id = ? AND metric = ?`,
      [userId, metric]
    ) as { t: number | null } | undefined
    return row?.t ?? null
  }

  hasOpenCard(userId: string, metric: string): boolean {
    const row = this.db.get(
      `SELECT COUNT(*) AS n FROM coaching_cards WHERE user_id = ? AND metric = ? AND dismissed_at IS NULL`,
      [userId, metric]
    ) as { n: number } | undefined
    return (row?.n ?? 0) > 0
  }
}

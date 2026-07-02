import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { promisify } from 'util'
import type { AnalyticsDb } from './db'
import type { AnalyticsConfig } from './config'

const run = promisify(execFile)

// Pişmanlık takibi (A4): birleşen AI değişikliği kısa sürede geri alınıyor
// ya da baştan yazılıyorsa bu bir kalite sinyalidir — koçluk motoruna
// beslenir. A3'ün ai_changes eşlemesi üzerine kurulur; git geçmişinden
// yalnızca sayısal veri okunur (içerik değil).

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024
  })
  return stdout
}

interface AiChangeScanRow {
  merge_sha: string
  task_id: string
  branch: string
  project: string
  insertions: number
  merged_at: number
  regret: number
  checked_at: number | null
}

export interface RegretConfig {
  /** Merge sonrası izlenen pencere (gün). 0 = kapalı. */
  windowDays: number
  /** AI eklemelerinin bu oranı sonradan değiştiyse "yeniden yazıldı" say. */
  rewriteRatio: number
  /** Bu kadar satırın altındaki merge'ler değerlendirilmez (gürültü). */
  minInsertions: number
}

export class RegretScanner {
  constructor(
    private db: AnalyticsDb,
    private cfg: () => AnalyticsConfig
  ) {
    // A3 tablosu bu kolonlar olmadan oluşmuş olabilir — göçü sessizce yap.
    for (const sql of [
      `ALTER TABLE ai_changes ADD COLUMN regret INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE ai_changes ADD COLUMN checked_at INTEGER`
    ]) {
      try {
        this.db.run(sql)
      } catch {
        /* kolon zaten var */
      }
    }
  }

  /** İzleme penceresindeki AI merge'lerini tarar; pişmanlık sinyali üretir. */
  async scan(): Promise<void> {
    const cfg = this.cfg()
    const rc = cfg.regret
    if (!rc.windowDays || rc.windowDays <= 0) return

    const rows = this.db.all<AiChangeScanRow>(
      `SELECT merge_sha, task_id, branch, project, insertions, merged_at,
              regret, checked_at
       FROM ai_changes
       WHERE checked_at IS NULL AND insertions >= ?`,
      [rc.minInsertions]
    )

    for (const row of rows) {
      const windowOver = Date.now() - row.merged_at > rc.windowDays * 86400_000
      try {
        if (row.regret === 0) {
          const regret = await this.evaluate(row, rc)
          if (regret) {
            this.db.run(`UPDATE ai_changes SET regret = 1 WHERE merge_sha = ?`, [row.merge_sha])
            this.openCard(row, regret)
          }
        }
      } catch {
        /* depo taşınmış/silinmiş olabilir — pencere bitince kapanır */
      }
      if (windowOver) {
        this.db.run(`UPDATE ai_changes SET checked_at = ? WHERE merge_sha = ?`, [
          Date.now(),
          row.merge_sha
        ])
      }
    }
  }

  /** revert ya da yoğun yeniden yazım var mı? Açıklama metni döndürür. */
  private async evaluate(row: AiChangeScanRow, rc: RegretConfig): Promise<string | null> {
    const dir = row.project
    // 1) Doğrudan revert: sonraki commit mesajlarında merge sha'sı geçiyor mu?
    const messages = await git(dir, 'log', `${row.merge_sha}..HEAD`, '--pretty=%B')
    if (messages.includes(row.merge_sha.slice(0, 7))) {
      return 'değişiklik geri alındı (revert)'
    }

    // 2) Yeniden yazım: merge'in dokunduğu dosyalarda sonradan değişen satır
    //    sayısı, AI eklemelerinin rewriteRatio'sunu aşıyor mu?
    const files = (await git(dir, 'diff', '--name-only', `${row.merge_sha}^1`, row.merge_sha))
      .split('\n')
      .filter(Boolean)
    if (files.length === 0) return null
    const numstat = await git(
      dir,
      'log',
      `${row.merge_sha}..HEAD`,
      '--numstat',
      '--pretty=',
      '--',
      ...files
    )
    let touched = 0
    for (const line of numstat.split('\n').filter(Boolean)) {
      const [ins, del] = line.split('\t')
      touched += (Number(ins) || 0) + (Number(del) || 0)
    }
    if (touched >= row.insertions * rc.rewriteRatio) {
      return `dokunulan dosyalarda ${touched} satır sonradan değişti (AI eklemesi: ${row.insertions})`
    }
    return null
  }

  private openCard(row: AiChangeScanRow, reason: string): void {
    const cfg = this.cfg()
    const userId = cfg.identity.userId
    if (this.db.hasOpenCard(userId, 'rework')) return
    const last = this.db.lastCardAt(userId, 'rework')
    if (last !== null && Date.now() - last < cfg.coachingCooldownHours * 3600_000) return

    this.db.insertCard({
      id: randomUUID(),
      user_id: userId,
      metric: 'rework',
      diagnosis: `"${row.branch}" birleştikten kısa süre sonra ${reason} — iş kalıcı olmamış.`,
      tips: JSON.stringify([
        'Görevi daha küçük ve net tarif et; kabul kriterlerini baştan yaz.',
        'İnceleme kapısına test/typecheck kontrolleri ekle (politika) — kalıcı olmayan iş çoğu kez orada yakalanır.',
        'Merge öncesi ± Diff ile insan gözü geçir; şüphen varsa birleştirmeyi beklet.'
      ]),
      value: 1,
      baseline: null,
      team_median: null,
      unit: 'count',
      created_at: Date.now()
    })
    this.db.run(`INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?, ?, ?, ?)`, [
      Date.now(),
      userId,
      'regret_detected',
      JSON.stringify({ branch: row.branch, mergeSha: row.merge_sha, reason })
    ])
  }
}

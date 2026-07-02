import type { IncidentRow } from '../../shared/ipc'
import type { AnalyticsConfig } from './config'
import type { AnalyticsDb } from './db'

// Olay bağı (D3): merge'leri gözlemlenebilirlik olaylarına bağlar — AI kod
// kalitesinin nihai ölçümü. Sentry Issues API'siyle uyumlu bir uç okunur;
// merge penceresi içinde İLK KEZ görülen olaylar zaman bazlı (zayıf),
// culprit/başlık dosya-yolu eşleşmesiyle (güçlü) göreve bağlanır.

export interface IncidentsConfig {
  enabled: boolean
  /** Sentry-uyumlu API kökü (örn. https://sentry.io). */
  baseUrl: string
  authToken: string | null
  organization: string
  project: string
  /** Merge sonrası izlenen pencere (saat). */
  windowHours: number
}

interface SentryIssue {
  id: string
  title?: string
  culprit?: string
  permalink?: string
  firstSeen?: string
}

interface PendingMerge {
  merge_sha: string
  task_id: string
  branch: string
  merged_at: number
  files_list: string
}

export class IncidentScanner {
  constructor(
    private db: AnalyticsDb,
    private cfg: () => AnalyticsConfig
  ) {
    for (const sql of [
      `ALTER TABLE ai_changes ADD COLUMN files_list TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE ai_changes ADD COLUMN incident_checked INTEGER`,
      `CREATE TABLE IF NOT EXISTS incidents (
         issue_id TEXT NOT NULL,
         merge_sha TEXT NOT NULL,
         task_id TEXT NOT NULL,
         branch TEXT NOT NULL DEFAULT '',
         title TEXT NOT NULL DEFAULT '',
         url TEXT NOT NULL DEFAULT '',
         first_seen INTEGER NOT NULL,
         matched_path TEXT,
         PRIMARY KEY (issue_id, merge_sha)
       )`
    ]) {
      try {
        this.db.run(sql)
      } catch {
        /* kolon/tablo zaten var */
      }
    }
  }

  /** İzleme penceresindeki merge'ler için olay kaynağını sorgular. */
  async scan(): Promise<void> {
    const ic = this.cfg().incidents
    if (!ic.enabled || !ic.authToken || !ic.organization || !ic.project) return

    const windowMs = Math.max(1, ic.windowHours) * 3600_000
    const merges = this.db.all<PendingMerge>(
      `SELECT merge_sha, task_id, branch, merged_at, files_list
       FROM ai_changes WHERE incident_checked IS NULL`
    )
    if (merges.length === 0) return

    let issues: SentryIssue[]
    try {
      issues = await this.fetchIssues(ic)
    } catch (e) {
      console.error('[analytics] olay kaynağı okunamadı:', e)
      return
    }

    for (const m of merges) {
      const windowOver = Date.now() - m.merged_at > windowMs
      let files: string[] = []
      try {
        files = JSON.parse(m.files_list) as string[]
      } catch {
        /* eski kayıt — yol eşleşmesi yapılamaz */
      }
      for (const issue of issues) {
        const firstSeen = Date.parse(issue.firstSeen ?? '')
        if (!Number.isFinite(firstSeen)) continue
        // Yalnızca merge PENCERESİ içinde ilk kez görülen olaylar.
        if (firstSeen < m.merged_at || firstSeen > m.merged_at + windowMs) continue
        const hay = `${issue.culprit ?? ''} ${issue.title ?? ''}`
        const matched = files.find((f) => f && hay.includes(f)) ?? null
        this.db.run(
          `INSERT OR IGNORE INTO incidents
             (issue_id, merge_sha, task_id, branch, title, url, first_seen, matched_path)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            issue.id,
            m.merge_sha,
            m.task_id,
            m.branch,
            issue.title ?? '',
            issue.permalink ?? '',
            firstSeen,
            matched
          ]
        )
        if (matched) {
          // Güçlü bağ — "AI kaynaklı olay olabilir" sinyali denetim izine.
          this.db.run(
            `INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?, ?, ?, ?)`,
            [
              Date.now(),
              this.cfg().identity.userId,
              'incident_linked',
              JSON.stringify({
                issueId: issue.id,
                title: issue.title ?? '',
                branch: m.branch,
                mergeSha: m.merge_sha,
                matchedPath: matched
              })
            ]
          )
        }
      }
      if (windowOver) {
        this.db.run(`UPDATE ai_changes SET incident_checked = ? WHERE merge_sha = ?`, [
          Date.now(),
          m.merge_sha
        ])
      }
    }
  }

  private async fetchIssues(ic: IncidentsConfig): Promise<SentryIssue[]> {
    const url = `${ic.baseUrl.replace(/\/+$/, '')}/api/0/projects/${ic.organization}/${ic.project}/issues/?statsPeriod=14d`
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${ic.authToken}` }
    })
    if (!res.ok) throw new Error(`olay kaynağı ${res.status} döndü`)
    const json = (await res.json()) as unknown
    return Array.isArray(json) ? (json as SentryIssue[]) : []
  }

  /** Pano için son bağlanan olaylar (güçlü bağlar önce). */
  list(limit = 20): IncidentRow[] {
    return this.db
      .all<{
        issue_id: string
        merge_sha: string
        task_id: string
        branch: string
        title: string
        url: string
        first_seen: number
        matched_path: string | null
      }>(
        `SELECT * FROM incidents
         ORDER BY (matched_path IS NULL), first_seen DESC LIMIT ?`,
        [limit]
      )
      .map((r) => ({
        issueId: r.issue_id,
        title: r.title,
        url: r.url,
        firstSeen: r.first_seen,
        taskId: r.task_id,
        branch: r.branch,
        mergeSha: r.merge_sha,
        matchedPath: r.matched_path
      }))
  }
}

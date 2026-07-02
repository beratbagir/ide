import { promises as fs } from 'fs'
import { join } from 'path'
import os from 'os'
import type { AnalyticsDb } from './db'

// Kaynak B — Claude Code oturum JSONL dosyaları (~/.claude/projects/**).
// Her asistan mesajının `usage` nesnesindeki cache tür kırılımını
// (ephemeral_5m / ephemeral_1h) hassas okur; OTel'de bu ayrım yoktur.
// Dosyalar artımlı okunur (bayt ofseti saklanır) — çift sayım olmaz.
// Yalnızca `usage` alanları okunur; prompt/yanıt İÇERİĞİ asla işlenmez.

interface ScanRow {
  file: string
  offset: number
  mtime: number
  day: string
  cache_read_total: number
  cache_creation_total: number
}

interface UsageLine {
  timestamp?: string
  type?: string
  message?: {
    model?: string
    usage?: {
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
      cache_creation?: {
        ephemeral_5m_input_tokens?: number
        ephemeral_1h_input_tokens?: number
      }
    }
  }
}

function toDay(iso: string | undefined, fallbackMs: number): string {
  const d = iso ? new Date(iso) : new Date(fallbackMs)
  const t = isNaN(d.getTime()) ? new Date(fallbackMs) : d
  const y = t.getFullYear()
  const m = String(t.getMonth() + 1).padStart(2, '0')
  const g = String(t.getDate()).padStart(2, '0')
  return `${y}-${m}-${g}`
}

export class SessionScanner {
  constructor(
    private db: AnalyticsDb,
    private identity: () => { userId: string; teamId: string; department: string },
    private root = join(os.homedir(), '.claude', 'projects')
  ) {}

  /** Değişen oturum dosyalarını artımlı tarar; yeni cache kırılımını yazar. */
  async scan(): Promise<void> {
    let projectDirs: string[]
    try {
      projectDirs = (await fs.readdir(this.root, { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => join(this.root, e.name))
    } catch {
      return // Claude Code hiç çalışmamış — kaynak yok
    }

    for (const dir of projectDirs) {
      let files: string[]
      try {
        files = (await fs.readdir(dir)).filter((f) => f.endsWith('.jsonl'))
      } catch {
        continue
      }
      for (const f of files) {
        const path = join(dir, f)
        try {
          await this.scanFile(path)
        } catch {
          /* tek dosya hatası taramayı durdurmaz */
        }
      }
    }
  }

  private async scanFile(path: string): Promise<void> {
    const stat = await fs.stat(path)
    const prev = this.db.get<ScanRow>(`SELECT * FROM session_scan WHERE file = ?`, [path])
    let offset = prev?.offset ?? 0
    if (stat.size < offset) offset = 0 // dosya kısalmış (sıfırlanmış) — baştan
    if (stat.size === offset && prev && prev.mtime === stat.mtimeMs) return

    const fh = await fs.open(path, 'r')
    let text: string
    try {
      const len = stat.size - offset
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, offset)
      text = buf.toString('utf8')
    } finally {
      await fh.close()
    }

    // Yalnızca tamamlanmış satırları işle; kuyruk sonraki taramaya kalır.
    const lastNl = text.lastIndexOf('\n')
    if (lastNl < 0) return
    const consumed = Buffer.byteLength(text.slice(0, lastNl + 1), 'utf8')
    const lines = text.slice(0, lastNl).split('\n')

    const id = this.identity()
    let readTotal = prev?.cache_read_total ?? 0
    let creationTotal = prev?.cache_creation_total ?? 0
    let lastDay = prev?.day ?? ''

    // Önce bellekte gün/model bazında topla — satır başına DB yazmak
    // büyük oturum dosyalarında dakikalar sürer (her run ayrı fsync).
    const agg = new Map<string, { day: string; model: string; c5: number; c1: number }>()

    for (const line of lines) {
      if (!line.includes('"usage"')) continue
      let obj: UsageLine
      try {
        obj = JSON.parse(line)
      } catch {
        continue
      }
      const usage = obj.message?.usage
      if (obj.type !== 'assistant' || !usage) continue
      const day = toDay(obj.timestamp, stat.mtimeMs)
      lastDay = day
      readTotal += usage.cache_read_input_tokens ?? 0
      creationTotal += usage.cache_creation_input_tokens ?? 0
      const c5 = usage.cache_creation?.ephemeral_5m_input_tokens ?? 0
      const c1 = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
      if (c5 > 0 || c1 > 0) {
        const model = obj.message?.model ?? ''
        const key = `${day}|${model}`
        const cur = agg.get(key) ?? { day, model, c5: 0, c1: 0 }
        cur.c5 += c5
        cur.c1 += c1
        agg.set(key, cur)
      }
    }

    // Yalnızca TTL kırılım kolonları — token toplamları OTel'den gelir,
    // burada tekrar sayılmaz.
    for (const { day, model, c5, c1 } of agg.values()) {
      this.db.bumpDaily(
        {
          day,
          userId: id.userId,
          teamId: id.teamId,
          department: id.department,
          taskType: '',
          model
        },
        { cache_5m: c5, cache_1h: c1 }
      )
    }

    this.db.run(
      `INSERT INTO session_scan (file, offset, mtime, day, cache_read_total, cache_creation_total)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(file) DO UPDATE SET
         offset = excluded.offset,
         mtime = excluded.mtime,
         day = excluded.day,
         cache_read_total = excluded.cache_read_total,
         cache_creation_total = excluded.cache_creation_total`,
      [path, offset + consumed, stat.mtimeMs, lastDay, readTotal, creationTotal]
    )
  }

  /**
   * Cache yazıp-okumama oranı: cache'e yazmış ama hiç okumamış, en az
   * 1 saattir hareketsiz oturumların payı (boşa cache masrafı sinyali).
   */
  noReadShare(sinceDay: string): { share: number | null; samples: number } {
    const idleBefore = Date.now() - 60 * 60 * 1000
    const row = this.db.get<{ total: number; noread: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN cache_read_total = 0 THEN 1 ELSE 0 END) AS noread
       FROM session_scan
       WHERE cache_creation_total > 0 AND mtime < ? AND day >= ?`,
      [idleBefore, sinceDay]
    )
    const total = row?.total ?? 0
    if (total === 0) return { share: null, samples: 0 }
    return { share: (row?.noread ?? 0) / total, samples: total }
  }
}

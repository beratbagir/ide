import http from 'http'

// Gömülü OTLP/HTTP alıcısı (Kaynak A). Claude Code, pty ortamına basılan
// env değişkenleriyle metrik ve olay loglarını http/json protokolüyle buraya
// (127.0.0.1) akıtır. Kümülatif sayaçlar akış başına delta'ya çevrilir;
// istenirse gövde şirket collector'ına aynen iletilir (fan-out).
//
// GİZLİLİK: prompt/yanıt içeriği hiçbir zaman işlenmez ya da saklanmaz —
// OTEL_LOG_USER_PROMPTS açılmaz, olayların yalnızca sayısal/kategorik
// alanları okunur.

/** Kümülatiften delta'ya çevrilmiş tek metrik noktası. */
export interface MetricPoint {
  name: string
  /** Bu bildirimde eklenen miktar (delta). */
  delta: number
  /** Veri noktası nitelikleri (type, model, decision …). */
  attrs: Record<string, string>
  /** Kaynak nitelikleri (user.id, workspace.task_id …). */
  resource: Record<string, string>
  /** Olayın zaman damgası (ms). */
  timeMs: number
}

/** Olay logu (claude_code.user_prompt / api_request / api_error …). */
export interface LogEvent {
  name: string
  attrs: Record<string, string>
  resource: Record<string, string>
  timeMs: number
}

export interface CollectorStats {
  running: boolean
  port: number
  metricPoints: number
  logEvents: number
  lastIngestAt: number | null
}

const MAX_BODY = 8 * 1024 * 1024

/** OTLP JSON AnyValue → düz string. */
function anyValue(v: unknown): string {
  if (v === null || v === undefined) return ''
  const o = v as Record<string, unknown>
  if (typeof o.stringValue === 'string') return o.stringValue
  if (o.intValue !== undefined) return String(o.intValue)
  if (o.doubleValue !== undefined) return String(o.doubleValue)
  if (o.boolValue !== undefined) return String(o.boolValue)
  return ''
}

function attrList(list: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!Array.isArray(list)) return out
  for (const kv of list) {
    const k = (kv as { key?: string }).key
    if (typeof k === 'string') out[k] = anyValue((kv as { value?: unknown }).value)
  }
  return out
}

function pointValue(dp: Record<string, unknown>): number {
  if (typeof dp.asDouble === 'number') return dp.asDouble
  if (dp.asInt !== undefined) return Number(dp.asInt)
  return NaN
}

function pointTimeMs(dp: Record<string, unknown>): number {
  const nano = dp.timeUnixNano ?? dp.observedTimeUnixNano
  const n = Number(nano)
  return Number.isFinite(n) && n > 0 ? n / 1e6 : Date.now()
}

export class OtlpCollector {
  private server: http.Server | null = null
  private port = 0
  /** Akış anahtarı → son görülen kümülatif değer. */
  private lastSeen = new Map<string, number>()
  private stats: CollectorStats = {
    running: false,
    port: 0,
    metricPoints: 0,
    logEvents: 0,
    lastIngestAt: null
  }

  constructor(
    private onMetric: (p: MetricPoint) => void,
    private onLog: (e: LogEvent) => void,
    private forwardEndpoint: () => string | null
  ) {}

  getStats(): CollectorStats {
    return { ...this.stats, running: this.server !== null, port: this.port }
  }

  /** 127.0.0.1 üzerinde dinlemeye başlar; port doluysa sonrakileri dener. */
  async start(preferredPort: number): Promise<number> {
    for (let port = preferredPort; port < preferredPort + 10; port++) {
      try {
        await this.listen(port)
        this.port = port
        return port
      } catch {
        /* port dolu — sıradakini dene */
      }
    }
    throw new Error(`OTLP alıcısı için boş port yok (${preferredPort}+)`)
  }

  private listen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handle(req, res))
      server.once('error', (err) => reject(err))
      server.listen(port, '127.0.0.1', () => {
        this.server = server
        resolve()
      })
    })
  }

  stop(): void {
    this.server?.close()
    this.server = null
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const path = (req.url ?? '').split('?')[0]
    if (req.method !== 'POST' || (path !== '/v1/metrics' && path !== '/v1/logs')) {
      res.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        res.writeHead(413).end()
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      try {
        const json = JSON.parse(body.toString('utf8'))
        if (path === '/v1/metrics') this.ingestMetrics(json)
        else this.ingestLogs(json)
        this.stats.lastIngestAt = Date.now()
        this.forward(path, body)
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      } catch {
        // protobuf ya da bozuk gövde — sessizce reddet
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end('{"error":"beklenen içerik: OTLP JSON"}')
      }
    })
  }

  /** Gövdeyi şirket collector'ına aynen iletir (ayarlıysa, en-iyi-çaba). */
  private forward(path: string, body: Buffer): void {
    const base = this.forwardEndpoint()
    if (!base) return
    fetch(base.replace(/\/+$/, '') + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: new Uint8Array(body)
    }).catch(() => {
      /* şirket collector'ına ulaşılamıyor — yerel akış etkilenmez */
    })
  }

  private ingestMetrics(json: Record<string, unknown>): void {
    const resourceMetrics = (json.resourceMetrics ?? []) as Record<string, unknown>[]
    for (const rm of resourceMetrics) {
      const resource = attrList((rm.resource as Record<string, unknown> | undefined)?.attributes)
      const resKey = JSON.stringify(
        Object.entries(resource).sort(([a], [b]) => a.localeCompare(b))
      )
      const scopes = (rm.scopeMetrics ?? []) as Record<string, unknown>[]
      for (const sm of scopes) {
        for (const metric of (sm.metrics ?? []) as Record<string, unknown>[]) {
          const name = String(metric.name ?? '')
          if (!name.startsWith('claude_code.')) continue
          const data = (metric.sum ?? metric.gauge) as Record<string, unknown> | undefined
          if (!data) continue
          const isCumulative =
            metric.sum === undefined ||
            (data.aggregationTemporality ?? 2) === 2 ||
            data.aggregationTemporality === 'AGGREGATION_TEMPORALITY_CUMULATIVE'
          for (const dp of (data.dataPoints ?? []) as Record<string, unknown>[]) {
            const value = pointValue(dp)
            if (!Number.isFinite(value)) continue
            const attrs = attrList(dp.attributes)
            let delta = value
            if (isCumulative) {
              const key = `${resKey}|${name}|${JSON.stringify(
                Object.entries(attrs).sort(([a], [b]) => a.localeCompare(b))
              )}`
              const last = this.lastSeen.get(key)
              // Sayaç geriye düştüyse süreç yeniden başlamıştır → tam değer delta'dır.
              delta = last !== undefined && value >= last ? value - last : value
              this.lastSeen.set(key, value)
            }
            if (delta <= 0) continue
            this.stats.metricPoints++
            this.onMetric({ name, delta, attrs, resource, timeMs: pointTimeMs(dp) })
          }
        }
      }
    }
  }

  private ingestLogs(json: Record<string, unknown>): void {
    const resourceLogs = (json.resourceLogs ?? []) as Record<string, unknown>[]
    for (const rl of resourceLogs) {
      const resource = attrList((rl.resource as Record<string, unknown> | undefined)?.attributes)
      for (const sl of (rl.scopeLogs ?? []) as Record<string, unknown>[]) {
        for (const rec of (sl.logRecords ?? []) as Record<string, unknown>[]) {
          const attrs = attrList(rec.attributes)
          // Olay adı sürüme göre değişik yerlerde olabilir — sırayla dene.
          const body = anyValue(rec.body)
          let name = attrs['event.name'] ?? attrs['event_name'] ?? ''
          if (!name && typeof rec.eventName === 'string') name = rec.eventName
          if (!name && /^claude_code\./.test(body)) name = body
          if (!name.startsWith('claude_code.')) name = name ? `claude_code.${name}` : ''
          if (!name) continue
          this.stats.logEvents++
          this.onLog({ name, attrs, resource, timeMs: pointTimeMs(rec) })
        }
      }
    }
  }
}

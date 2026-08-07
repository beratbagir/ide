import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CacheHealthResult,
  DashboardData,
  MetricCardData,
  PortalStatusView,
  TrendPoint
} from '../../../shared/ipc'
import { TASK_TYPE_LABEL } from './Board'

// Yönetici panosu (TALIMAT §5): TOPLU ekip görünümü — verimlilik kartları,
// trendler ve "ortak bir düzeltme nerede işe yarar" vurgusu.
// Bilinçli tasarım kararları:
//  • Kişi ismiyle sıralama tablosu YOK (ilke: taban çizgisi, ceza değil).
//  • Gösterilen her metriğin bir kaldıracı var (fırsat bandı + kart açıklamaları).
//  • Ham token sayıları yalnızca bağlam bölümünde, "etkinlik" olarak sunulmaz.

function fmtValue(v: number | null, unit: MetricCardData['unit']): string {
  if (v === null || !Number.isFinite(v)) return '—'
  switch (unit) {
    case 'ratio':
      return `%${(v * 100).toFixed(v < 0.1 ? 1 : 0)}`
    case 'usd':
      return `$${v >= 100 ? v.toFixed(0) : v.toFixed(2)}`
    case 'tokens':
      return compact(v)
    default:
      return v >= 100 ? compact(v) : v.toFixed(1)
  }
}

function compact(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (v >= 10_000) return `${(v / 1_000).toFixed(0)}K`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return String(Math.round(v))
}

/** Stat tile sparkline — son 12 gün, sönük seride; uç nokta vurgulu. */
function Sparkline({ points }: { points: TrendPoint[] }): JSX.Element | null {
  const data = points.slice(-12)
  if (data.length < 2) return null
  const w = 96
  const h = 28
  const pad = 4
  const min = Math.min(...data.map((p) => p.value))
  const max = Math.max(...data.map((p) => p.value))
  const span = max - min || 1
  const x = (i: number): number => pad + (i / (data.length - 1)) * (w - 2 * pad)
  const y = (v: number): number => h - pad - ((v - min) / span) * (h - 2 * pad)
  const d = data.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const lastX = x(data.length - 1)
  const lastY = y(data[data.length - 1].value)
  return (
    <svg className="tile-spark" width={w} height={h} aria-hidden="true">
      <path d={d} fill="none" stroke="var(--text-dim)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="4" fill="var(--surface)" />
      <circle cx={lastX} cy={lastY} r="2.5" fill="var(--accent)" />
    </svg>
  )
}

/** Delta rozeti: yön × "yukarı iyi mi" → renk. */
function Delta({ card }: { card: MetricCardData }): JSX.Element | null {
  if (card.delta === null) return null
  const improving = card.higherIsBetter ? card.delta > 0 : card.delta < 0
  const neutral = Math.abs(card.delta) < 0.02
  const cls = neutral ? 'tile-delta' : improving ? 'tile-delta tile-delta-good' : 'tile-delta tile-delta-bad'
  return (
    <span className={cls} title="Önceki döneme göre değişim">
      {card.delta > 0 ? '▲' : '▼'} %{Math.abs(card.delta * 100).toFixed(0)}
    </span>
  )
}

/** 28 günlük trend çizgisi — tek seri, hover kılavuz çizgisi + ipucu. */
function TrendChart({
  title,
  points,
  unit
}: {
  title: string
  points: TrendPoint[]
  unit: MetricCardData['unit']
}): JSX.Element {
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const w = 320
  const h = 120
  const padL = 8
  const padR = 14
  const padY = 12

  const geometry = useMemo(() => {
    if (points.length < 2) return null
    const min = Math.min(...points.map((p) => p.value))
    const max = Math.max(...points.map((p) => p.value))
    const span = max - min || 1
    const x = (i: number): number => padL + (i / (points.length - 1)) * (w - padL - padR)
    const y = (v: number): number => h - padY - ((v - min) / span) * (h - 2 * padY)
    return { x, y, min, max }
  }, [points])

  if (!geometry) {
    return (
      <div className="trend-chart">
        <h4>{title}</h4>
        <div className="trend-empty">Henüz yeterli veri yok</div>
      </div>
    )
  }

  const { x, y } = geometry
  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(' ')
  const area = `${line} L${x(points.length - 1).toFixed(1)},${h - padY} L${padL},${h - padY} Z`
  const lastI = points.length - 1
  const hi = hover !== null && hover >= 0 && hover < points.length ? hover : null

  const onMove = (e: React.MouseEvent<SVGSVGElement>): void => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const px = ((e.clientX - rect.left) / rect.width) * w
    const i = Math.round(((px - padL) / (w - padL - padR)) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, i)))
  }

  return (
    <div className="trend-chart">
      <h4>{title}</h4>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={title}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* sessiz kılavuz çizgileri */}
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={padL}
            x2={w - padR}
            y1={padY + f * (h - 2 * padY)}
            y2={padY + f * (h - 2 * padY)}
            stroke="var(--border)"
            strokeWidth="1"
          />
        ))}
        <path d={area} fill="var(--accent)" opacity="0.1" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {/* uç nokta: yüzey halkalı işaretçi */}
        <circle cx={x(lastI)} cy={y(points[lastI].value)} r="5.5" fill="var(--surface)" />
        <circle cx={x(lastI)} cy={y(points[lastI].value)} r="3.5" fill="var(--accent)" />
        {hi !== null && (
          <g>
            <line x1={x(hi)} x2={x(hi)} y1={padY} y2={h - padY} stroke="var(--border-strong)" strokeWidth="1" />
            <circle cx={x(hi)} cy={y(points[hi].value)} r="5.5" fill="var(--surface)" />
            <circle cx={x(hi)} cy={y(points[hi].value)} r="3.5" fill="var(--accent)" />
          </g>
        )}
      </svg>
      <div className="trend-caption">
        {hi !== null ? (
          <>
            <span>{points[hi].day}</span>
            <span className="trend-caption-value">{fmtValue(points[hi].value, unit)}</span>
          </>
        ) : (
          <>
            <span>{points[0].day} → {points[lastI].day}</span>
            <span className="trend-caption-value">son: {fmtValue(points[lastI].value, unit)}</span>
          </>
        )}
      </div>
    </div>
  )
}

// Kart anahtarı → "bu sayının kaldıracı ne" açıklaması (aksiyonsuz sayı olmasın).
const CARD_HINT: Record<string, string> = {
  team_cost: 'Tahmini ekip toplamı (yönsel) — kişi kırılımı gösterilmez; kişisel bütçe uyarısı herkese kendi kartında gider.',
  cache_hit: 'Yapılandırma sağlığının tek en iyi göstergesi — cache okuması normal girdiden ~%90 ucuz.',
  accept_rate: 'Reddedilen çıktı, boşa harcanan token demektir.',
  retry_rate: 'Başarısız araç çağrıları + reddedilen düzenlemeler / istek.',
  expensive_share: 'Basit görev tiplerinde pahalı modelin maliyet payı.',
  context_bloat: 'İstek başına ortalama girdi — tırmanıyorsa bağlam şişiyor.',
  cost_per_merged: 'Sonuca bağlı maliyet: yalnızca birleşen iş sayılır.',
  cache_noread: 'Cache yazma primi ödenmiş ama hiç okunmamış oturumlar.'
}

interface Props {
  visible: boolean
  /** Aktif proje — cache sağlık taraması (C4) bu klasörde koşar. */
  projectDir: string
  onOpenConfig: (path: string) => void
}

export function AnalyticsDashboard({ visible, projectDir, onOpenConfig }: Props): JSX.Element {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [health, setHealth] = useState<CacheHealthResult | null>(null)
  const [scanning, setScanning] = useState(false)
  // Aşama 11 — portal durumu; token asla buraya gelmez, yalnız özet.
  const [portal, setPortal] = useState<PortalStatusView | null>(null)

  const portalTitle = !portal
    ? 'Kovan doküman portalını yapılandır (Aşama 11)'
    : !portal.configured
      ? 'Portal kapalı — url, token ve projectKey doldurulunca merge kayıtları gönderilir'
      : `Portal etkin${portal.queued > 0 ? ` — ${portal.queued} kayıt gönderilmeyi bekliyor` : ''}`

  const scanHealth = useCallback(() => {
    if (!projectDir) return
    setScanning(true)
    window.api
      .cacheHealth(projectDir)
      .then(setHealth)
      .catch(() => {})
      .finally(() => setScanning(false))
  }, [projectDir])

  const load = useCallback(() => {
    setLoading(true)
    window.api
      .analyticsDashboard()
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (visible) load()
  }, [visible, load])

  useEffect(() => {
    if (!visible) return
    window.api
      .portalStatus()
      .then(setPortal)
      .catch(() => {})
  }, [visible])

  if (!visible) return <></>

  const cacheCard = data?.cards.find((c) => c.key === 'cache_hit')
  const bloatCard = data?.cards.find((c) => c.key === 'context_bloat')
  const hasData = (data?.totals.requests ?? 0) > 0 || (data?.totals.inputTokens ?? 0) > 0

  return (
    <div className="analytics">
      <header className="analytics-head">
        <div>
          <h2>Verimlilik</h2>
          <span className="analytics-sub">
            Son 7 gün, ekip toplamı — kişi sıralaması yok; amaç iyileştirme, ceza değil.
          </span>
        </div>
        <div className="analytics-head-actions">
          <span
            className={`chip ${data?.collector.running ? 'chip-ok' : 'chip-bad'}`}
            title={
              data
                ? `OTLP alıcısı: ${data.collector.endpoint}\nMetrik noktası: ${data.collector.metricPoints}\nOlay: ${data.collector.logEvents}`
                : ''
            }
          >
            {data?.collector.running ? '● Telemetri akıyor' : '○ Telemetri kapalı'}
          </span>
          <button className="btn" onClick={load} disabled={loading}>
            {loading ? '⟳ Yükleniyor…' : '⟳ Yenile'}
          </button>
          {data && (
            <button
              className="btn"
              title={`Eşikleri düzenle: ${data.configPath}`}
              onClick={() => onOpenConfig(data.configPath)}
            >
              ⚙ Eşikler
            </button>
          )}
          <button
            className="btn"
            title="Slack/Teams webhook bildirimlerini yapılandır (B4)"
            onClick={() => void window.api.notifyConfig().then(onOpenConfig)}
          >
            🔔 Bildirimler
          </button>
          <button
            className="btn"
            title={portalTitle}
            onClick={() => void window.api.portalConfig().then(onOpenConfig)}
          >
            🔗 Portal{portal && portal.queued > 0 ? ` (${portal.queued})` : ''}
          </button>
          {portal?.configured && (
            <button
              className="btn"
              title="Bağlantıyı sına ve bekleyen kayıtları göndermeyi dene"
              onClick={() => {
                void window.api.portalPing().then(async (r) => {
                  const flushed = r.ok ? await window.api.portalFlush() : null
                  setPortal(await window.api.portalStatus())
                  window.alert(
                    r.ok
                      ? `${r.message}${flushed && flushed.sent > 0 ? `\n${flushed.sent} bekleyen kayıt gönderildi.` : ''}`
                      : `Portal bağlantısı başarısız:\n${r.message}`
                  )
                })
              }}
            >
              ⇅ Sına
            </button>
          )}
          <button
            className="btn"
            title="Denetim izini JSONL olarak dışa aktar (C3)"
            onClick={() =>
              void window.api.auditExport().then((r) => {
                if (r.ok) window.alert(`${r.count} kayıt dışa aktarıldı:\n${r.path}`)
                else if (r.error !== 'İptal edildi.') window.alert(`Dışa aktarma başarısız:\n${r.error}`)
              })
            }
          >
            🧾 Denetim izi
          </button>
        </div>
      </header>

      {data?.opportunity && (
        <div className="analytics-opportunity">
          <span className="analytics-opportunity-icon">🎯</span>
          <div>
            <strong>Ortak düzeltme fırsatı</strong>
            <p>{data.opportunity.message}</p>
          </div>
        </div>
      )}

      {!hasData && (
        <div className="analytics-empty">
          <p>
            Henüz telemetri verisi yok. Bir panelde ajan çalıştığında Claude Code
            metrikleri buraya akmaya başlar (telemetri panel ortamında otomatik açılır).
          </p>
          <p className="analytics-empty-dim">
            Prompt/yanıt içeriği hiçbir zaman toplanmaz — yalnızca sayısal kullanım
            metrikleri işlenir.
          </p>
        </div>
      )}

      <section className="tile-grid">
        {(data?.cards ?? []).map((card) => (
          <article key={card.key} className="tile" title={CARD_HINT[card.key] ?? ''}>
            <span className="tile-label">{card.label}</span>
            <div className="tile-row">
              <span className="tile-value">{fmtValue(card.value, card.unit)}</span>
              <Delta card={card} />
            </div>
            <Sparkline points={card.trend} />
            <span className="tile-hint">{CARD_HINT[card.key] ?? ''}</span>
          </article>
        ))}
      </section>

      <section className="trend-row">
        {cacheCard && (
          <TrendChart title="Cache isabet oranı — 28 gün" points={cacheCard.trend} unit="ratio" />
        )}
        {bloatCard && (
          <TrendChart
            title="İstek başına girdi token'ı — 28 gün"
            points={bloatCard.trend}
            unit="tokens"
          />
        )}
      </section>

      {data && data.byTaskType.length > 0 && (
        <section className="analytics-table-wrap">
          <h3>Görev tipine göre (elmayla elma)</h3>
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Tip</th>
                <th>Görev</th>
                <th>Birleşen</th>
                <th>Terk</th>
                <th>Token</th>
                <th>Maliyet</th>
                <th>Görev başına istek</th>
              </tr>
            </thead>
            <tbody>
              {data.byTaskType.map((r) => (
                <tr key={r.taskType}>
                  <td>{TASK_TYPE_LABEL[r.taskType as keyof typeof TASK_TYPE_LABEL] ?? r.taskType}</td>
                  <td>{r.tasks}</td>
                  <td>{r.merged}</td>
                  <td className={r.abandoned > 0 ? 'analytics-warn' : ''}>{r.abandoned}</td>
                  <td>{compact(r.tokens)}</td>
                  <td>{fmtValue(r.costUsd, 'usd')}</td>
                  <td>{r.avgRequests === null ? '—' : r.avgRequests.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data && data.aiChanges.length > 0 && (
        <section className="analytics-table-wrap">
          <h3>AI katkısı — birleşen işler (git'te AI-Assisted etiketli)</h3>
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Dal</th>
                <th>Commit</th>
                <th>Dosya</th>
                <th>+ / −</th>
                <th>Tarih</th>
              </tr>
            </thead>
            <tbody>
              {data.aiChanges.map((c) => (
                <tr key={c.mergeSha}>
                  <td title={c.project}>🌿 {c.branch}</td>
                  <td title={c.mergeSha}>{c.mergeSha.slice(0, 8)}</td>
                  <td>{c.files}</td>
                  <td>
                    <span className="analytics-ins">+{compact(c.insertions)}</span>{' '}
                    <span className="analytics-del">−{compact(c.deletions)}</span>
                  </td>
                  <td>{new Date(c.mergedAt).toLocaleDateString('tr-TR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data && data.incidents.length > 0 && (
        <section className="analytics-table-wrap">
          <h3>Merge sonrası olaylar (D3 — olay bağı)</h3>
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Olay</th>
                <th>Dal</th>
                <th>Bağ</th>
                <th>İlk görülme</th>
              </tr>
            </thead>
            <tbody>
              {data.incidents.map((inc) => (
                <tr key={`${inc.issueId}-${inc.mergeSha}`}>
                  <td title={inc.url}>{inc.title || inc.issueId}</td>
                  <td>🌿 {inc.branch}</td>
                  <td>
                    {inc.matchedPath ? (
                      <span className="chip chip-bad" title={`Eşleşen dosya: ${inc.matchedPath}`}>
                        dosya eşleşti
                      </span>
                    ) : (
                      <span className="chip" title="Yalnızca zaman penceresi — zayıf bağ">
                        zaman
                      </span>
                    )}
                  </td>
                  <td>{new Date(inc.firstSeen).toLocaleString('tr-TR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {data && data.graphAb.length > 0 && (
        <section className="analytics-table-wrap">
          <h3>Graf A/B — istek başına girdi token&apos;ı (son 28 gün, görev bazında)</h3>
          <table className="analytics-table">
            <thead>
              <tr>
                <th>Kod grafiği</th>
                <th>Görev</th>
                <th>İstek başına girdi</th>
              </tr>
            </thead>
            <tbody>
              {data.graphAb.map((r) => (
                <tr key={String(r.graph)}>
                  <td>{r.graph ? '🕸 açık' : 'kapalı'}</td>
                  <td>{r.tasks}</td>
                  <td>{r.inputPerRequest === null ? '—' : compact(r.inputPerRequest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="health-hint">
            Graf açıkken bu sayının düşmesi beklenir — ajan grep yerine grafı sorguladığında
            keşif için taşınan bağlam küçülür. Kanıtı kendi verinle gör.
          </p>
        </section>
      )}

      <section className="analytics-table-wrap">
        <div className="health-head">
          <h3>Cache / bağlam sağlığı</h3>
          <button className="btn" disabled={scanning || !projectDir} onClick={scanHealth}>
            {scanning ? '🔎 Taranıyor…' : '🔎 Tara'}
          </button>
        </div>
        {health === null ? (
          <p className="health-hint">
            CLAUDE.md ve prompt şablonlarını cache-öldüren desenler (öneke gömülü tarih,
            oturum kimliği, kullanıcı değişkeni) için tarar. Önekteki en küçük değişiklik
            sonrasının tamamını geçersiz kılar — sabit içerik başta, değişken içerik sonda.
          </p>
        ) : health.findings.length === 0 ? (
          <p className="health-hint">
            ✓ Sorun bulunamadı ({health.scanned.length > 0 ? health.scanned.join(', ') : 'taranacak dosya yok'}).
          </p>
        ) : (
          <div className="health-findings">
            {health.findings.map((f, i) => (
              <div key={i} className={`health-item health-${f.severity}`}>
                <div className="health-item-top">
                  <b>
                    {f.severity === 'kritik' ? '⛔' : '⚠'} {f.pattern}
                  </b>
                  <span className="health-loc">
                    {f.file}:{f.line}
                  </span>
                </div>
                <code className="health-snippet">{f.snippet}</code>
                <p className="health-suggestion">{f.suggestion}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {data && (
        <footer className="analytics-foot">
          <span title="Ham sayılar bağlamdır — tek başına etkinlik ölçüsü değildir.">
            Bağlam: {compact(data.totals.inputTokens)} girdi ·{' '}
            {compact(data.totals.outputTokens)} çıktı · {compact(data.totals.cacheRead)} cache
            okuma · {fmtValue(data.totals.costUsd, 'usd')} tahmini maliyet ·{' '}
            {data.totals.mergedTasks} birleşen / {data.totals.abandonedTasks} terk (
            {compact(data.totals.abandonedTokens)} token yandı) ·{' '}
            {data.totals.activeHours.toFixed(1)} sa aktif
          </span>
          <span className="analytics-foot-dim">
            Maliyetler yaklaşıktır (yönsel) — gerçek fatura için Console/faturalama ile
            mutabakat gerekir. Prompt içeriği loglanmaz.
          </span>
        </footer>
      )}
    </div>
  )
}

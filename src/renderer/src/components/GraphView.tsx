import { useCallback, useEffect, useRef, useState } from 'react'
import type { GraphStatus } from '../../../shared/ipc'

// Graf sekmesi (graphify entegrasyonu): kod tabanının bilgi grafiği.
// graph.html gömülü gösterilir; kurulum/kurma arka planda ilerleme akışıyla
// yürür. Python/graphify yoksa özellik ZARİFÇE "kullanılamıyor" der —
// uygulama kilitlenmez (graphify.md ön koşullar).

interface Props {
  visible: boolean
  projectDir: string
}

export function GraphView({ visible, projectDir }: Props): JSX.Element {
  const [status, setStatus] = useState<GraphStatus | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [installing, setInstalling] = useState(false)
  const [htmlKey, setHtmlKey] = useState(0) // kurulumdan sonra iframe tazele
  const [report, setReport] = useState<string | null>(null)
  const logRef = useRef<HTMLPreElement>(null)

  const refresh = useCallback(() => {
    if (!projectDir) return
    void window.api.graphStatus(projectDir).then((st) => {
      setStatus(st)
      // Görselleştirme yoksa (büyük graf) rapor gösterilir — onu da getir.
      if (st.built && !st.hasHtml) void window.api.graphReport(projectDir).then(setReport)
    })
  }, [projectDir])

  useEffect(() => {
    if (visible) refresh()
  }, [visible, refresh])

  // Kurulum ilerlemesi: satırları akıt; bitince durumu ve iframe'i tazele.
  useEffect(() => {
    return window.api.onGraphProgress((p) => {
      if (p.projectDir !== projectDir) return
      setLog((prev) => [...prev.slice(-400), p.line])
      if (p.done) {
        refresh()
        if (p.ok) setHtmlKey((k) => k + 1)
      }
    })
  }, [projectDir, refresh])

  useEffect(() => {
    logRef.current?.scrollTo(0, logRef.current.scrollHeight)
  }, [log])

  if (!visible) return <></>

  const build = (update: boolean): void => {
    setLog([])
    void window.api.graphBuild(projectDir, update).then((r) => {
      if (!r.ok && r.error) setLog((prev) => [...prev, `✗ ${r.error}`])
      refresh()
    })
  }

  return (
    <div className="graphview">
      <header className="graphview-head">
        <div>
          <h2>🕸 Kod bilgi grafiği</h2>
          <span className="analytics-sub">
            Ajanlar depoyu grep&apos;lemek yerine grafı sorgular — keşif token&apos;ı düşer.
            Kod çıkarımı yereldir (AST), token harcamaz.
          </span>
        </div>
        <div className="analytics-head-actions">
          {status?.graphifyOk && (
            <span className="chip chip-ok" title={`graphify ${status.graphifyVersion} · pin ${status.pinnedVersion}`}>
              ● graphify hazır
            </span>
          )}
          {status?.mcpConfigured && (
            <span className="chip" title="Ajanlar .mcp.json üzerinden query_graph / get_neighbors / shortest_path araçlarını görür">
              MCP bağlı
            </span>
          )}
          <button className="btn" onClick={refresh}>
            ⟳
          </button>
        </div>
      </header>

      {/* Kullanılamıyor durumu — kısa kurulum rehberi, kilitleme yok */}
      {status && !status.graphifyOk && (
        <div className="hero">
          <div className="hero-emoji">🕸</div>
          <h2>Graf özelliği henüz kullanılamıyor</h2>
          <p>{status.reason}</p>
          {status.pythonOk && (
            <div className="hero-actions">
              <button
                className="btn btn-primary"
                disabled={installing}
                onClick={() => {
                  setInstalling(true)
                  setLog(['graphify kuruluyor (uygulamaya özel venv)…'])
                  void window.api.graphInstall().then((r) => {
                    setInstalling(false)
                    setLog((prev) => [
                      ...prev,
                      ...r.log.split('\n').slice(-60),
                      r.ok
                        ? '✓ Kurulum tamam — durum yenileniyor.'
                        : '✗ KURULUM BAŞARISIZ — yukarıdaki günlüğe bak; genelde python3 eksikliği ya da ağ sorunudur.'
                    ])
                    refresh()
                  })
                }}
              >
                {installing ? '⏳ Kuruluyor…' : `⬇ graphify ${status.pinnedVersion} kur`}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Kurulum/kurma günlüğü — kullanılamıyor ekranında da görünür,
          başarısızlığın NEDENİ asla saklanmaz. */}
      {log.length > 0 && !status?.graphifyOk && (
        <pre ref={logRef} className="graph-log">
          {log.join('\n')}
        </pre>
      )}

      {/* Kullanılabilir: kontroller + graf */}
      {status?.graphifyOk && (
        <>
          <div className="graph-controls">
            <button
              className="btn btn-primary"
              disabled={status.building}
              title="Grafı kur/yenile — kod çıkarımı yerel AST ile, token harcamaz"
              onClick={() => build(status.built)}
            >
              {status.building ? '⏳ Kuruluyor…' : status.built ? '⟳ Grafı güncelle' : '🕸 Grafı kur'}
            </button>
            <label
              className="task-form-check"
              title="Doküman/PDF/görsel çıkarımı modele gider ve token harcar; ajan oturumunda /graphify --update ile çalışır (kullanıcının aboneliği — API anahtarı yok). Varsayılan kapalı."
            >
              <input
                type="checkbox"
                checked={status.docExtraction}
                onChange={(e) =>
                  void window.api.graphSetDocs(e.target.checked).then(refresh)
                }
              />
              Doküman çıkarımı — ajanla, opt-in (token harcar)
            </label>
            {status.built && status.lastBuildAt && (
              <span className="graph-meta">
                Son kurulum: {new Date(status.lastBuildAt).toLocaleString('tr-TR')} ·
                graphify-out/ git ile paylaşılır · commit&apos;te otomatik güncellenir
              </span>
            )}
          </div>

          {(status.building || log.length > 0) && (
            <pre ref={logRef} className="graph-log">
              {log.join('\n')}
            </pre>
          )}

          {status.built && status.frameUrl ? (
            <iframe
              key={htmlKey}
              className="graph-frame"
              src={status.frameUrl}
              title="Kod bilgi grafiği"
            />
          ) : status.built ? (
            /* Graf VAR ama görselleştirme atlandı (>5000 düğüm) → rapor. */
            <div className="graph-report-wrap">
              <div className="analytics-opportunity">
                <span className="analytics-opportunity-icon">🕸</span>
                <div>
                  <strong>Graf hazır — görselleştirme atlandı</strong>
                  <p>
                    graphify, 5000 düğümden büyük graflarda graph.html üretmez (tarayıcıyı
                    zorlar). Graf yine tam olarak çalışıyor: ajanlar MCP&apos;den sorguluyor,
                    rapor aşağıda. İstersen görselleştirmeyi yine de üretebilirsin.
                  </p>
                  <button
                    className="btn"
                    disabled={status.building}
                    title="GRAPHIFY_VIZ_NODE_LIMIT=50000 ile yeniden kurar — büyük graf tarayıcıda yavaş açılabilir"
                    onClick={() => {
                      setLog([])
                      void window.api.graphBuild(projectDir, true, true).then(refresh)
                    }}
                  >
                    🖼 Görselleştirmeyi yine de üret (yavaş olabilir)
                  </button>
                </div>
              </div>
              {report && <pre className="graph-report">{report}</pre>}
            </div>
          ) : (
            !status.building && (
              <div className="hero">
                <div className="hero-emoji">🕸</div>
                <h2>Bu projede henüz graf yok</h2>
                <p>
                  <b>Grafı kur</b> — kod, yerel AST ile (token harcamadan) sorgulanabilir
                  bir bilgi grafiğine dönüşür. Bitince ajanlar MCP üzerinden{' '}
                  <b>query_graph</b> ile keşif yapar; çıktı <b>graphify-out/</b> klasöründe
                  git ile ekibe paylaşılır.
                </p>
              </div>
            )
          )}
        </>
      )}
    </div>
  )
}

import { useState } from 'react'

// Rehberli mod (B2): ilk açılışta kısa bir tur. AI'ı hiç kullanmamış
// geliştirici için giriş eşiğini düşürür; son adımda tek tıkla çalıştırılabilir
// deneme görevleri Pano'ya eklenir. Tur bir kez gösterilir (ui.tourDone).

interface Props {
  onAddStarterTasks: () => void
  onFinish: () => void
}

const STEPS: { emoji: string; title: string; body: string }[] = [
  {
    emoji: '⚡',
    title: 'Agent Workspace’e hoş geldin',
    body: 'Burada resmi Claude Code ajanları terminal panellerinde çalışır — kendi Max hesabınla, ek maliyet yok. Bu kısa tur sana ana akışı gösterir (1 dakika).'
  },
  {
    emoji: '▣',
    title: 'Terminaller',
    body: 'Her panel bağımsız bir terminaldir. Panel başlığındaki “✦ Claude” ile ajan başlat; Ctrl+Shift+T yeni panel açar. Panel ortamında telemetri otomatik ayarlıdır — prompt içeriğin asla loglanmaz.'
  },
  {
    emoji: '📋',
    title: 'Pano (kanban)',
    body: 'İşleri görev olarak tanımla: tip (özellik/hata/refactor/rutin) seç, istersen izole worktree’de çalıştır. “▶ Başlat” bir panelde ajanı doğru talimatla açar; biten iş inceleme kapısından geçmeden birleşmez.'
  },
  {
    emoji: '🛡',
    title: 'Kalite kapısı + politika',
    body: 'Kenar çubuğundaki 🛡 Politika bölümünden lint/tip/test kontrollerini ve DoD kurallarını aç — Reviewer onayından önce objektif kontroller koşar, düşen kapı merge’i bloke eder.'
  },
  {
    emoji: '💡',
    title: 'Prompt kütüphanesi + Verimlilik',
    body: 'Kenar çubuğundaki şablonlar ekiple paylaşılır, tek tıkla panele yazılır. 📈 Verimlilik sekmesi cache isabeti ve kabul oranı gibi oranları gösterir; sapma olursa yalnızca sana görünen koçluk kartı gelir — amaç yardım, ceza değil.'
  }
]

export function Onboarding({ onAddStarterTasks, onFinish }: Props): JSX.Element {
  const [step, setStep] = useState(0)
  const last = step === STEPS.length - 1
  const s = STEPS[step]

  return (
    <div className="tour-backdrop">
      <div className="tour-card">
        <div className="tour-emoji">{s.emoji}</div>
        <h3>{s.title}</h3>
        <p>{s.body}</p>

        <div className="tour-dots">
          {STEPS.map((_, i) => (
            <span key={i} className={`tour-dot${i === step ? ' tour-dot-active' : ''}`} />
          ))}
        </div>

        <div className="tour-actions">
          <button className="btn" onClick={onFinish}>
            Geç
          </button>
          <span className="tour-actions-right">
            {step > 0 && (
              <button className="btn" onClick={() => setStep(step - 1)}>
                ← Geri
              </button>
            )}
            {last ? (
              <>
                <button
                  className="btn"
                  title="Panoya güvenli, küçük deneme görevleri ekler"
                  onClick={() => {
                    onAddStarterTasks()
                    onFinish()
                  }}
                >
                  🚀 Deneme görevleriyle başla
                </button>
                <button className="btn btn-primary" onClick={onFinish}>
                  Bitir
                </button>
              </>
            ) : (
              <button className="btn btn-primary" onClick={() => setStep(step + 1)}>
                İleri →
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}

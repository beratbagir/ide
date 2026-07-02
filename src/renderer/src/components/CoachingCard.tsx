import { useEffect, useState } from 'react'
import type { CoachingCardData } from '../../../shared/ipc'

// Geliştirici koçluk kartı (TALIMAT §5): bir metrik sapınca YALNIZCA ilgili
// geliştiriciye görünen küçük kart — işaretli metrik + kıyas, tek cümle
// teşhis, 2–3 somut ipucu. Amaç ceza değil, iyileştirme.

const POLL_MS = 3 * 60_000

function fmt(value: number, unit: CoachingCardData['unit']): string {
  if (unit === 'ratio') return `%${Math.round(value * 100)}`
  if (unit === 'tokens') {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
    return String(Math.round(value))
  }
  return value.toFixed(1)
}

export function CoachingCards(): JSX.Element | null {
  const [cards, setCards] = useState<CoachingCardData[]>([])

  useEffect(() => {
    let alive = true
    const load = (): void => {
      window.api
        .analyticsCards()
        .then((c) => {
          if (alive) setCards(c)
        })
        .catch(() => {})
    }
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  if (cards.length === 0) return null
  // Aynı anda en fazla iki kart göster — kaygı üretmek değil, yardım etmek amaç.
  const visible = cards.slice(0, 2)

  return (
    <div className="coach-stack">
      {visible.map((card) => (
        <aside key={card.id} className="coach-card">
          <header className="coach-head">
            <span className="coach-title">💡 {card.title}</span>
            <button
              className="icon-btn"
              title="Kartı kapat"
              onClick={() => {
                window.api.analyticsDismiss(card.id)
                setCards((prev) => prev.filter((c) => c.id !== card.id))
              }}
            >
              ✕
            </button>
          </header>

          <div className="coach-compare">
            <span className="coach-value">{fmt(card.value, card.unit)}</span>
            {card.baseline !== null && (
              <span className="coach-ref">
                senin tabanın {fmt(card.baseline, card.unit)}
              </span>
            )}
            {card.teamMedian !== null && (
              <span className="coach-ref">ekip medyanı {fmt(card.teamMedian, card.unit)}</span>
            )}
          </div>

          <p className="coach-diagnosis">{card.diagnosis}</p>

          <ul className="coach-tips">
            {card.tips.map((tip, i) => (
              <li key={i}>{tip}</li>
            ))}
          </ul>

          <footer className="coach-foot">Bu kartı yalnızca sen görüyorsun.</footer>
        </aside>
      ))}
    </div>
  )
}

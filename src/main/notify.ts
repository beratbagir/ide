import { promises as fsp, readFileSync } from 'fs'
import { join } from 'path'

// Slack/Teams bildirimleri (B4): "görev bitti / inceleme bekliyor /
// ajan takıldı / kapı düştü" olaylarını webhook'a iletir. Gövde {text}
// biçimindedir — Slack incoming webhook ve Teams ile uyumlu.
// Yapılandırma: userData/notifications.json (URL + olay aç/kapa).

export type NotifyEvent = 'task_done' | 'review_needed' | 'agent_stuck' | 'gate_failed'

export interface NotifyConfig {
  /** Slack/Teams incoming webhook adresi. null = bildirim kapalı. */
  webhookUrl: string | null
  /** Olay bazında aç/kapa. */
  events: Record<NotifyEvent, boolean>
}

const DEFAULT: NotifyConfig = {
  webhookUrl: null,
  events: { task_done: true, review_needed: true, agent_stuck: true, gate_failed: true }
}

export function notifyConfigFile(userDataDir: string): string {
  return join(userDataDir, 'notifications.json')
}

export function loadNotifyConfig(userDataDir: string): NotifyConfig {
  try {
    const raw = JSON.parse(readFileSync(notifyConfigFile(userDataDir), 'utf8'))
    return {
      webhookUrl: typeof raw.webhookUrl === 'string' && raw.webhookUrl ? raw.webhookUrl : null,
      events: { ...DEFAULT.events, ...raw.events }
    }
  } catch {
    return DEFAULT
  }
}

export async function ensureNotifyConfigFile(userDataDir: string): Promise<string> {
  const file = notifyConfigFile(userDataDir)
  try {
    await fsp.access(file)
  } catch {
    await fsp.writeFile(
      file,
      JSON.stringify(
        {
          _aciklama:
            'Slack/Teams bildirimleri — webhookUrl doldurulunca açılır; events ile olay bazında kapatılır.',
          ...DEFAULT
        },
        null,
        2
      ),
      'utf8'
    )
  }
  return file
}

/**
 * Olayı webhook'a gönderir (en-iyi-çaba; uygulamayı asla bloke etmez).
 * Metne prompt/kod içeriği koyma — başlık düzeyinde bilgi yeter.
 */
export function sendNotification(userDataDir: string, event: NotifyEvent, text: string): void {
  const cfg = loadNotifyConfig(userDataDir) // her seferinde oku → düzenleme anında etkir
  if (!cfg.webhookUrl || !cfg.events[event]) return
  fetch(cfg.webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text })
  }).catch(() => {
    /* webhook ulaşılamaz — sessizce geç */
  })
}

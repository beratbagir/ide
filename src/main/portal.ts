import { promises as fsp, readFileSync } from 'fs'
import { join } from 'path'

// Aşama 11 — Kovan doküman portalına değişiklik kaydı gönderimi.
// Yön kuralı: portal AI'ı çağırmaz, AI portalı çağırır. Buradan dışarı
// yalnız başlık/özet/istatistik gider; kod içeriği, prompt metni, sır gitmez.
//
// İlke: bu modül uygulamayı ASLA bloke etmez ve ASLA throw etmez. Portal
// erişilemezse kayıt kuyruğa yazılır, merge akışı hiç etkilenmez.
// Deseni notify.ts'ten alır (her çağrıda yapılandırmayı yeniden okur →
// kullanıcı dosyayı düzenleyince anında etkir).

export interface PortalConfig {
  /** Kovan taban adresi, örn. https://kovan.sirket.local — null = kapalı. */
  url: string | null
  /** Proje token'ı (pk_…), kapsam: write:entries. */
  token: string | null
  /** Kovan proje anahtarı, örn. "SWARMIST". */
  projectKey: string | null
  /** Kapalıysa hiçbir istek yapılmaz. */
  enabled: boolean
  /** Merge diff'inden haiku ile 1–3 cümlelik özet üretilsin mi? */
  aiSummary: boolean
}

/** Kovan `POST /entries` gövdesi. Zorunlu: title, mergeSha, occurredAt. */
export interface PortalEntry {
  taskId?: string
  title: string
  summary?: string
  type?: 'feature' | 'bugfix' | 'refactor' | 'chore'
  branch?: string
  mergeSha: string
  files?: number
  insertions?: number
  deletions?: number
  changedFiles?: string[]
  model?: string
  gateOk?: boolean
  reviewNotes?: string
  actor?: string
  /** ISO-8601 UTC. */
  occurredAt: string
}

export type PortalSendResult =
  | { ok: true; duplicate: boolean }
  /** Geçici hata — kayıt kuyruğa alındı, sonra tekrar denenecek. */
  | { ok: false; queued: true; reason: string }
  /** Kalıcı hata ya da kapalı yapılandırma — kuyruğa alınmadı. */
  | { ok: false; queued: false; reason: string }

export interface PortalStatus {
  configured: boolean
  /** Son gönderim/deneme başarılı mıydı? Hiç denenmediyse null. */
  reachable: boolean | null
  queued: number
}

const DEFAULT: PortalConfig = {
  url: null,
  token: null,
  projectKey: null,
  enabled: false,
  aiSummary: true
}

/** Kuyruk üst sınırı — aşılırsa en eski kayıt düşer. */
const QUEUE_LIMIT = 500
const TIMEOUT_MS = 8000
/** Kovan tarafındaki sınırlar; 422 yememek için burada da kırpılır. */
const MAX_CHANGED_FILES = 500
const MAX_PATH_LEN = 400

// ── Yapılandırma ────────────────────────────────────────

export function portalConfigFile(userDataDir: string): string {
  return join(userDataDir, 'portal.json')
}

export function portalQueueFile(userDataDir: string): string {
  return join(userDataDir, 'portal-queue.json')
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

export function loadPortalConfig(userDataDir: string): PortalConfig {
  try {
    const raw = JSON.parse(readFileSync(portalConfigFile(userDataDir), 'utf8'))
    return {
      url: str(raw.url)?.replace(/\/+$/, '') ?? null,
      token: str(raw.token),
      projectKey: str(raw.projectKey),
      enabled: raw.enabled === true,
      aiSummary: raw.aiSummary !== false
    }
  } catch {
    return DEFAULT // dosya yoksa ya da bozuksa portal kapalıdır
  }
}

/** Yapılandırma tamam mı — üç alan da dolu ve etkin mi? */
export function isConfigured(cfg: PortalConfig): boolean {
  return cfg.enabled && !!cfg.url && !!cfg.token && !!cfg.projectKey
}

export async function ensurePortalConfigFile(userDataDir: string): Promise<string> {
  const file = portalConfigFile(userDataDir)
  try {
    await fsp.access(file)
  } catch {
    await fsp.writeFile(
      file,
      JSON.stringify(
        {
          _aciklama:
            'Kovan doküman portalı — url + token + projectKey doldurulup enabled:true yapılınca ' +
            'her merge portala bir değişiklik kaydı olarak gider. Token Ayarlar > Token\'lar ' +
            'ekranından üretilir, kapsam: write:entries. aiSummary kapatılırsa özet üretilmez, ' +
            'kayıt yalnız görev başlığıyla gider.',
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

// ── Kuyruk ──────────────────────────────────────────────

async function readQueue(userDataDir: string): Promise<PortalEntry[]> {
  try {
    const raw = JSON.parse(await fsp.readFile(portalQueueFile(userDataDir), 'utf8'))
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (e): e is PortalEntry =>
        typeof e === 'object' && e !== null && typeof e.mergeSha === 'string' && !!e.mergeSha
    )
  } catch {
    return []
  }
}

async function writeQueue(userDataDir: string, queue: PortalEntry[]): Promise<void> {
  try {
    await fsp.writeFile(portalQueueFile(userDataDir), JSON.stringify(queue, null, 2), 'utf8')
  } catch {
    /* kuyruk yazılamadıysa kayıt kaybolur — uygulamayı bloke etmeye değmez */
  }
}

async function enqueue(userDataDir: string, entry: PortalEntry): Promise<void> {
  const queue = await readQueue(userDataDir)
  // Aynı sha zaten kuyrukta ise tekrar ekleme.
  if (queue.some((e) => e.mergeSha === entry.mergeSha)) return
  queue.push(entry)
  if (queue.length > QUEUE_LIMIT) {
    const dropped = queue.length - QUEUE_LIMIT
    queue.splice(0, dropped)
    console.warn(`[portal] kuyruk doldu, en eski ${dropped} kayıt düştü`)
  }
  await writeQueue(userDataDir, queue)
}

// ── Gönderim ────────────────────────────────────────────

/** Kovan'ın alan sınırlarına göre kırp — 422 yemeyelim. */
function normalize(entry: PortalEntry): PortalEntry {
  const files = entry.changedFiles
    ?.slice(0, MAX_CHANGED_FILES)
    .map((f) => (f.length > MAX_PATH_LEN ? f.slice(0, MAX_PATH_LEN) : f))
  return { ...entry, changedFiles: files }
}

/** Son gönderim denemesinin sonucu — yalnız durum göstergesi için. */
let lastReachable: boolean | null = null

/**
 * Tek bir kaydı portala gönderir. ASLA throw etmez.
 * Geçici hatada kuyruğa alır; kalıcı hatada (401/403/422) almaz —
 * yanlış token'la sonsuza kadar yeniden denemek anlamsızdır.
 */
export async function sendEntry(
  userDataDir: string,
  entry: PortalEntry
): Promise<PortalSendResult> {
  const cfg = loadPortalConfig(userDataDir)
  if (!isConfigured(cfg)) {
    return { ok: false, queued: false, reason: 'Portal yapılandırılmamış.' }
  }

  const res = await post(cfg, normalize(entry))
  if (res.ok) {
    lastReachable = true
    void flushQueue(userDataDir) // başarılı gönderim → kuyruğu da dene
    return res
  }
  if (res.queued) {
    lastReachable = false
    await enqueue(userDataDir, entry)
  }
  return res
}

/** Ham HTTP gönderimi. Kuyruğa dokunmaz. */
async function post(cfg: PortalConfig, entry: PortalEntry): Promise<PortalSendResult> {
  const url = `${cfg.url}/api/v1/projects/${encodeURIComponent(cfg.projectKey!)}/entries`
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${cfg.token}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify(entry),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })

    // 201 yeni kayıt, 200 zaten vardı (duplicate) — ikisi de başarı.
    if (r.status === 201 || r.status === 200) {
      return { ok: true, duplicate: r.status === 200 }
    }
    // Kalıcı hatalar: yeniden denemek durumu değiştirmez.
    if (r.status === 401 || r.status === 403 || r.status === 422) {
      console.warn(`[portal] kayıt reddedildi (${r.status}) — yapılandırmayı kontrol edin`)
      return { ok: false, queued: false, reason: `HTTP ${r.status}` }
    }
    // 429 / 5xx / diğer: geçici say.
    return { ok: false, queued: true, reason: `HTTP ${r.status}` }
  } catch (e) {
    // Ağ hatası, zaman aşımı, DNS — hepsi geçici.
    return { ok: false, queued: true, reason: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * Kuyruğu boşaltmayı dener. Sırayla ve tek tek gider; ilk geçici hatada
 * durur, kalan kayıtlar kuyrukta bekler. Kalıcı hata alan kayıt düşürülür.
 */
export async function flushQueue(userDataDir: string): Promise<{ sent: number; left: number }> {
  const cfg = loadPortalConfig(userDataDir)
  const queue = await readQueue(userDataDir)
  if (!isConfigured(cfg) || queue.length === 0) {
    return { sent: 0, left: queue.length }
  }

  let sent = 0
  let i = 0
  for (; i < queue.length; i++) {
    const res = await post(cfg, normalize(queue[i]))
    if (res.ok) {
      sent++
      continue
    }
    if (res.queued) break // geçici hata — sıra bozulmasın, dur
    // Kalıcı hata: bu kayıt hiç kabul edilmeyecek, düşür ve devam et.
    console.warn(`[portal] kuyruktaki kayıt kalıcı hatayla düştü: ${res.reason}`)
  }

  const left = queue.slice(i === queue.length ? queue.length : i)
  await writeQueue(userDataDir, left)
  lastReachable = sent > 0 ? true : lastReachable
  return { sent, left: left.length }
}

/** Ayarlar kartı için durum özeti. Token'ı asla dışarı vermez. */
export async function portalStatus(userDataDir: string): Promise<PortalStatus> {
  const cfg = loadPortalConfig(userDataDir)
  return {
    configured: isConfigured(cfg),
    reachable: lastReachable,
    queued: (await readQueue(userDataDir)).length
  }
}

/** "Bağlantıyı sına" — /health + token doğrulaması. Token dönmez. */
export async function portalPing(userDataDir: string): Promise<{ ok: boolean; message: string }> {
  const cfg = loadPortalConfig(userDataDir)
  if (!isConfigured(cfg)) {
    return { ok: false, message: 'Portal yapılandırılmamış (url, token, projectKey, enabled).' }
  }
  try {
    const health = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!health.ok) return { ok: false, message: `Sunucuya ulaşıldı ama /health ${health.status}.` }

    // Token gerçekten bu projeye mi ait — Kovan'ın /whoami ucu söylüyor.
    const who = await fetch(`${cfg.url}/api/v1/whoami`, {
      headers: { authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (who.status === 401) return { ok: false, message: 'Token geçersiz ya da iptal edilmiş.' }
    if (!who.ok) return { ok: false, message: `Token doğrulanamadı (HTTP ${who.status}).` }

    const info = (await who.json()) as { projectKey?: string; scopes?: string[] }
    if (info.projectKey && info.projectKey !== cfg.projectKey) {
      return {
        ok: false,
        message: `Token "${info.projectKey}" projesine ait, yapılandırmada "${cfg.projectKey}" yazıyor.`
      }
    }
    if (info.scopes && !info.scopes.includes('write:entries')) {
      return { ok: false, message: `Token'da write:entries kapsamı yok (${info.scopes.join(', ')}).` }
    }
    lastReachable = true
    return { ok: true, message: `Bağlantı tamam — ${info.projectKey ?? cfg.projectKey}.` }
  } catch (e) {
    lastReachable = false
    return { ok: false, message: e instanceof Error ? e.message : String(e) }
  }
}

/** Yalnız testler için — modül düzeyindeki durum göstergesini sıfırlar. */
export function __resetPortalState(): void {
  lastReachable = null
}

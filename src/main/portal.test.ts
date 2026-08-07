import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fsp, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  __resetPortalState,
  ensurePortalConfigFile,
  flushQueue,
  loadPortalConfig,
  portalQueueFile,
  portalStatus,
  sendEntry,
  type PortalEntry
} from './portal'

// Aşama 11 testleri (TALIMAT-swarmist-portal-entegrasyonu.md §9).
// En kritik iddia: portal ne yaparsa yapsın sendEntry ASLA throw etmez —
// merge akışının bozulmadığının garantisi budur.

let dir: string

function config(over: Record<string, unknown> = {}): void {
  const value = {
    url: 'https://kovan.test',
    token: 'pk_test_token',
    projectKey: 'SWARMIST',
    enabled: true,
    aiSummary: false,
    ...over
  }
  writeFileSync(join(dir, 'portal.json'), JSON.stringify(value, null, 2), 'utf8')
}

function entry(sha: string): PortalEntry {
  return { title: 'Test görevi', mergeSha: sha, occurredAt: '2026-07-31T10:00:00.000Z' }
}

function queue(): PortalEntry[] {
  try {
    return JSON.parse(readFileSync(portalQueueFile(dir), 'utf8'))
  } catch {
    return []
  }
}

/** fetch'i verilen yanıt dizisiyle taklit eder; çağrıları kaydeder. */
function mockFetch(...responses: (number | Error)[]): { calls: number } {
  const state = { calls: 0 }
  vi.stubGlobal('fetch', async () => {
    const r = responses[Math.min(state.calls, responses.length - 1)]
    state.calls++
    if (r instanceof Error) throw r
    return new Response(r === 200 || r === 201 ? '{"id":"x"}' : '', { status: r })
  })
  return state
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'swarmist-portal-'))
  __resetPortalState()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('yapılandırma', () => {
  it('dosya yoksa portal kapalıdır', () => {
    expect(loadPortalConfig(dir).enabled).toBe(false)
  })

  it('bozuk JSON portal kapalı sayılır, throw etmez', () => {
    writeFileSync(join(dir, 'portal.json'), '{bozuk', 'utf8')
    expect(loadPortalConfig(dir).enabled).toBe(false)
  })

  it('şablon dosyası oluşturur ve varsayılanı kapalıdır', async () => {
    const path = await ensurePortalConfigFile(dir)
    expect(loadPortalConfig(dir).enabled).toBe(false)
    expect(readFileSync(path, 'utf8')).toContain('_aciklama')
  })

  it('adresin sonundaki eğik çizgiler kırpılır', () => {
    config({ url: 'https://kovan.test///' })
    expect(loadPortalConfig(dir).url).toBe('https://kovan.test')
  })
})

describe('sendEntry', () => {
  it('yapılandırma yoksa hiçbir istek yapmaz ve throw etmez', async () => {
    const f = mockFetch(201)
    const res = await sendEntry(dir, entry('a1'))
    expect(f.calls).toBe(0)
    expect(res.ok).toBe(false)
    expect(queue()).toHaveLength(0)
  })

  it('enabled:false ise gönderim yapmaz', async () => {
    config({ enabled: false })
    const f = mockFetch(201)
    await sendEntry(dir, entry('a2'))
    expect(f.calls).toBe(0)
  })

  it('201 → başarı, kuyruk boş kalır', async () => {
    config()
    mockFetch(201)
    const res = await sendEntry(dir, entry('b1'))
    expect(res).toMatchObject({ ok: true, duplicate: false })
    expect(queue()).toHaveLength(0)
  })

  it('200 duplicate → başarı sayılır, kuyruğa girmez', async () => {
    config()
    mockFetch(200)
    const res = await sendEntry(dir, entry('b2'))
    expect(res).toMatchObject({ ok: true, duplicate: true })
    expect(queue()).toHaveLength(0)
  })

  it('401 kalıcı hatadır → kuyruğa GİRMEZ', async () => {
    config()
    mockFetch(401)
    const res = await sendEntry(dir, entry('c1'))
    expect(res).toMatchObject({ ok: false, queued: false })
    expect(queue()).toHaveLength(0)
  })

  it('422 kalıcı hatadır → kuyruğa girmez', async () => {
    config()
    mockFetch(422)
    expect(await sendEntry(dir, entry('c2'))).toMatchObject({ ok: false, queued: false })
    expect(queue()).toHaveLength(0)
  })

  it('500 geçici hatadır → kuyruğa girer', async () => {
    config()
    mockFetch(500)
    expect(await sendEntry(dir, entry('d1'))).toMatchObject({ ok: false, queued: true })
    expect(queue().map((e) => e.mergeSha)).toEqual(['d1'])
  })

  it('429 geçici hatadır → kuyruğa girer', async () => {
    config()
    mockFetch(429)
    await sendEntry(dir, entry('d2'))
    expect(queue()).toHaveLength(1)
  })

  it('ağ hatası → kuyruğa girer, throw etmez', async () => {
    config()
    mockFetch(new Error('ECONNREFUSED'))
    const res = await sendEntry(dir, entry('d3'))
    expect(res).toMatchObject({ ok: false, queued: true })
    expect(queue()).toHaveLength(1)
  })

  it('aynı sha iki kez kuyruğa yazılmaz', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('d4'))
    await sendEntry(dir, entry('d4'))
    expect(queue()).toHaveLength(1)
  })

  it('changedFiles Kovan sınırlarına kırpılır', async () => {
    config()
    let body: PortalEntry | null = null
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      body = JSON.parse(init.body as string)
      return new Response('{}', { status: 201 })
    })
    await sendEntry(dir, {
      ...entry('e1'),
      changedFiles: Array.from({ length: 600 }, () => 'x'.repeat(500))
    })
    expect(body!.changedFiles).toHaveLength(500)
    expect(body!.changedFiles![0]).toHaveLength(400)
  })
})

describe('kuyruk', () => {
  it('bekleyen kayıtları boşaltır', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('f1'))
    await sendEntry(dir, entry('f2'))
    expect(queue()).toHaveLength(2)

    mockFetch(201)
    const res = await flushQueue(dir)
    expect(res).toEqual({ sent: 2, left: 0 })
    expect(queue()).toHaveLength(0)
  })

  it('ilk geçici hatada durur, kalanlar kuyrukta bekler', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('g1'))
    await sendEntry(dir, entry('g2'))
    await sendEntry(dir, entry('g3'))

    mockFetch(201, 500) // ilki gider, ikincide dur
    const res = await flushQueue(dir)
    expect(res.sent).toBe(1)
    expect(queue().map((e) => e.mergeSha)).toEqual(['g2', 'g3'])
  })

  it('kalıcı hata alan kayıt düşürülür, sıradaki denenir', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('h1'))
    await sendEntry(dir, entry('h2'))

    mockFetch(422, 201) // ilki kalıcı hata → düşer, ikincisi gider
    const res = await flushQueue(dir)
    expect(res).toEqual({ sent: 1, left: 0 })
    expect(queue()).toHaveLength(0)
  })

  it('501. kayıtta en eski düşer, uzunluk 500 kalır', async () => {
    config()
    const many = Array.from({ length: 500 }, (_, i) => entry(`sha-${i}`))
    await fsp.writeFile(portalQueueFile(dir), JSON.stringify(many), 'utf8')

    mockFetch(500)
    await sendEntry(dir, entry('sha-yeni'))

    const q = queue()
    expect(q).toHaveLength(500)
    expect(q[0].mergeSha).toBe('sha-1') // en eski (sha-0) düştü
    expect(q[q.length - 1].mergeSha).toBe('sha-yeni')
  })

  it('portal kapalıyken kuyruk boşaltılmaz, kayıtlar korunur', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('i1'))

    config({ enabled: false })
    const res = await flushQueue(dir)
    expect(res).toEqual({ sent: 0, left: 1 })
    expect(queue()).toHaveLength(1)
  })
})

describe('durum', () => {
  it('yapılandırma yokken configured:false, kuyruk 0', async () => {
    expect(await portalStatus(dir)).toEqual({ configured: false, reachable: null, queued: 0 })
  })

  it('bekleyen kayıt sayısını bildirir', async () => {
    config()
    mockFetch(500)
    await sendEntry(dir, entry('j1'))
    const s = await portalStatus(dir)
    expect(s).toMatchObject({ configured: true, reachable: false, queued: 1 })
  })
})

describe('merge akışı korunur', () => {
  // TALIMAT §9'un son satırı: portal çökükken merge bozulmamalı.
  // Mekanizma: sendEntry hiçbir koşulda reject etmez.
  it('her hata sınıfında reject etmez', async () => {
    config()
    for (const r of [500, 401, 429, 418, new Error('ağ yok')]) {
      mockFetch(r as number | Error)
      await expect(sendEntry(dir, entry(`k-${String(r)}`))).resolves.toBeDefined()
    }
  })

  it('fetch senkron patlasa bile reject etmez', async () => {
    config()
    vi.stubGlobal('fetch', () => {
      throw new Error('senkron patlama')
    })
    await expect(sendEntry(dir, entry('k9'))).resolves.toMatchObject({ ok: false })
  })

  it('kuyruk dosyası bozuksa gönderim yine çalışır', async () => {
    config()
    await fsp.writeFile(portalQueueFile(dir), 'bozuk json', 'utf8')
    mockFetch(201)
    await expect(sendEntry(dir, entry('k10'))).resolves.toMatchObject({ ok: true })
  })
})

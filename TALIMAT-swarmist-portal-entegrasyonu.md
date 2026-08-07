# TALİMAT — Aşama 11: Kovan portalına yazma

> Tarih: 2026-07-29
> Bu talimat **Swarmist reposunda** uygulanır. Karşı taraf: `TALIMAT-portal.md`
> (yeni repo, Kovan). Dayanak: `ANALIZ-dokumantasyon-katmani.md`.
> **Ön koşul: Kovan Aşama 3 (token + `POST /entries`) bitmiş olmalı.**

---

## 1. Amaç ve sınır

Her başarılı merge, Kovan'a bir **değişiklik kaydı** olarak gider. Swarmist'te
doküman arayüzü **yok**; okuma yok, gösterme yok. Tek yön: dışarı yazma.

**Sınırlar (pazarlık yok):**
- Portal erişilemezse merge **asla** etkilenmez — kayıt kuyruğa girer, sonra gider.
- Portal yapılandırılmamışsa kod hiçbir şey yapmaz (`enabled: false` varsayılan).
- Prompt/kod içeriği gönderilmez. Başlık, özet, istatistik, sha — o kadar.
- Yeni görünüm, yeni sekme, yeni IPC görünümü yok. Sadece Ayarlar'da küçük bir form.

Toplam beklenen boyut: **~200 satır** (yeni `portal.ts` + birkaç satır kanca).

**Swarmist tek çağıran değil, zengin çağırandır.** Portala yazmanın asıl yolu
`kovan` CLI + `post-merge` git hook'udur (bkz. `TALIMAT-portal.md` Aşama 3.5) —
terminalden `claude` kullanan da, elle geliştiren de böyle kayıt gönderir.
Swarmist'in farkı, çıplak bir commit'ten çıkarılamayan alanları taşıması:
görev tipi, model, kalite kapısı sonucu, inceleme notları. İkisi aynı anda
çalışsa bile `mergeSha` benzersizliği tek kayıt garantiler.

---

## 2. Yapılandırma — `userData/portal.json`

`notify.ts`'in deseni birebir izlenir (aynı yapı, aynı hata toleransı, aynı
"her seferinde oku" davranışı).

```ts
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
```

Varsayılan: `{ url: null, token: null, projectKey: null, enabled: false, aiSummary: true }`.
Dosya yoksa `ensurePortalConfigFile` bir açıklama satırıyla oluşturur
(`ensureNotifyConfigFile` ile aynı biçim).

**Token gizliliği:** Token `userData` içinde durur, log'a **yazılmaz**, denetim izine
**yazılmaz**, IPC üzerinden renderer'a **dönmez** (Ayarlar formu yalnızca
`token: '••••'` maskesi ve "değiştir" alanı görür).

---

## 3. Yeni dosya: `src/main/portal.ts`

```ts
import { promises as fsp, readFileSync } from 'fs'
import { join } from 'path'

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
  occurredAt: string   // ISO-8601
}
```

Dışa açılan fonksiyonlar:

| Fonksiyon | Görev |
|---|---|
| `portalConfigFile(userDataDir)` | Yol |
| `loadPortalConfig(userDataDir)` | Senkron oku, bozuksa varsayılan |
| `ensurePortalConfigFile(userDataDir)` | Yoksa açıklamalı şablon yaz |
| `sendEntry(userDataDir, entry)` | **Bloklamaz.** Gönderemezse kuyruğa yazar. Hiçbir durumda `throw` etmez |
| `flushQueue(userDataDir)` | Kuyruğu boşaltmayı dener; kaç kayıt gitti döner |
| `portalStatus(userDataDir)` | `{ configured, reachable, queued }` — Ayarlar formu için |

### 3.1 Gönderim davranışı

```
POST {url}/api/v1/projects/{projectKey}/entries
Authorization: Bearer {token}
Content-Type: application/json
```

- Zaman aşımı **8 sn** (`AbortSignal.timeout(8000)`).
- `201` veya `200` (duplicate) → **başarı**. Duplicate hata değildir.
- `401 / 403 / 422` → **kalıcı hata**: kuyruğa **koyma**, sadece logla. (Yanlış
  token'la sonsuza kadar yeniden denemek anlamsız; kullanıcı Ayarlar'da düzeltir.)
- `429 / 5xx / ağ hatası` → **geçici hata**: kuyruğa ekle.

### 3.2 Çevrimdışı kuyruk — `userData/portal-queue.json`

Masaüstü uygulaması: VPN dışında, uçakta, sunucu bakımda olabilir.

- Biçim: `PortalEntry[]`, en fazla **500 kayıt** (aşarsa en eski düşer, bir uyarı loglanır).
- Boşaltma anları: (1) uygulama açılışında, (2) her başarılı gönderimden sonra,
  (3) Ayarlar'daki "Şimdi dene" düğmesine basılınca.
- Boşaltma **sırayla ve tek tek** yapılır; ilk geçici hatada durur, kalan kayıtlar kuyrukta kalır.
- Yeniden gönderim güvenlidir: Kovan'da `(project_id, merge_sha)` benzersiz →
  tekrar `200 duplicate` döner, çift satır oluşmaz. **Kuyruğun tüm tasarımı bu
  garantiye dayanır.**

---

## 4. Kanca noktası — `src/main/index.ts`

Tek yer: `IPC.TASK_MERGE` işleyicisi, mevcut `recordAiChange` bloğunun hemen ardı
(bugün `src/main/index.ts:274-285`). Merge sonucu zaten gereken her şeye sahip.

```ts
if (res.ok && res.mergeSha && taskId) {
  analytics?.recordAiChange({ /* mevcut kod, dokunma */ })

  // Aşama 11 — Kovan'a değişiklik kaydı (en-iyi-çaba, asla bloklamaz).
  const task = /* tasks.json'daki görev: title, taskType, model, review */
  void sendEntry(app.getPath('userData'), {
    taskId,
    title: task?.title ?? branch,
    summary: '',                       // 5. bölüm: opsiyonel AI özeti
    type: mapTaskType(task?.taskType), // feature|bugfix|refactor|chore
    branch,
    mergeSha: res.mergeSha,
    files: res.files, insertions: res.insertions, deletions: res.deletions,
    changedFiles: res.changedFiles,
    model: task?.model || '',
    gateOk: task?.review?.gate?.ok,
    reviewNotes: task?.review?.notes ?? '',
    actor: os.userInfo().username,
    occurredAt: new Date().toISOString()
  })
}
```

**Dikkat — veri erişimi:** Ana süreç `Task` nesnesini tutmuyor (durum renderer'da,
kalıcılık `store.ts`). İki seçenek:

| Seçenek | Nasıl | Değerlendirme |
|---|---|---|
| **A** | `TASK_MERGE` IPC gövdesine `task` alanı eklenir (renderer zaten elinde tutuyor) | ✅ **Önerilen** — 3 satır; `src/shared/ipc.ts`'de `TaskMergeArgs` genişletilir |
| B | Ana süreç `store.loadState()` ile `tasks.json`'dan okur | Diskten yeniden okuma, yarış ihtimali |

Seçenek A'yı uygula: `src/shared/ipc.ts` → `{ projectDir, branch, taskId, task? }`.

`mapTaskType`: Swarmist'in `TaskType` değerleri (`feature|bugfix|refactor|chore`)
Kovan'ın `entries.type` değerleriyle zaten birebir — eşleme kimlik fonksiyonudur,
yine de bilinmeyen değerler `chore`'a düşer.

---

## 5. Opsiyonel: AI özeti (`aiSummary: true`)

Kayıt başlığı tek başına yeterli değil ("Portal entegrasyonu" ne demek?). Merge
diff'inden 1–3 cümlelik insan okunur özet üretilir.

- `src/main/agents.ts` içine `summarizeMerge(projectDir, mergeSha, title)`.
- Mevcut `runClaude` kullanılır, model **haiku**, zaman aşımı 60 sn.
- Girdi: `git show --stat --format=%s <sha>` + diff'in ilk 8.000 karakteri.
- Prompt: *"Bu merge'i teknik olmayan bir okuyucunun anlayacağı 1–3 cümleyle özetle.
  Ne değişti ve ne işe yarıyor. Diff'te olmayan hiçbir şey iddia etme. Sadece özeti
  yaz, başlık veya madde işareti kullanma."*
- Başarısız olursa özet boş gider — kayıt yine gönderilir. Özet için merge beklenmez
  (`void`, arka planda; özet hazır olunca kayıt gönderilir).
- Maliyet: merge başına ~1–2 bin token. `aiSummary: false` ile kapatılır.

**Kimlik — abonelik, API anahtarı değil.** `runClaude` resmi Claude Code'u
(`claude -p`) geliştiricinin kendi makinesinde, kendi Max oturumuyla başlatır.
Bu yüzden özet üretimi ek token maliyeti doğurmaz ve `DOKUMAN.md` §3 sınırının
içinde kalır. Portala giden şey yalnızca hazır metindir; Kovan sunucusunda
hiçbir zaman API anahtarı bulunmaz (bkz. `TALIMAT-portal.md` §12).

**Sonuç olarak yazma anı, insanın makinesine bağlıdır:** merge olur, ajan orada
koşar, kayıt gider. Makine kapalıysa kayıt kuyrukta bekler — özet de o zaman
üretilir. Bu kısıtı aşmak (örn. sunucuda gece çalışan bir özetleyici) abonelikle
mümkün değildir, API anahtarı gerektirir; öyle bir ihtiyaç doğarsa ayrı karar
konusudur.

---

## 6. Opsiyonel: "Portal için genel bakış taslağı üret"

Kenar çubuğunda tek düğme (yeni görünüm değil, mevcut proje bölümüne bir satır).

- Ajan (`runClaude`, sonnet, 5 dk) depoyu okur → `genel-bakis` sayfası için markdown
  taslağı üretir (Kovan şablonundaki başlıklara göre: özet, problem, kullanıcı, durum).
- `POST /pages/genel-bakis/revisions` ile `status: 'taslak'` olarak gönderilir —
  bunun için token'da ayrıca `write:pages` kapsamı gerekir.
- İnsan tarayıcıdan düzeltip yayımlar. **AI kendi yazdığını yayımlayamaz.**
- Bu madde Kovan Aşama 2 bittikten sonra yapılabilir; Aşama 11'in geri kalanını bloklamaz.

---

## 7. Ayarlar formu

Yeni sekme yok. Kenar çubuğundaki mevcut ayar/politika bölgesine küçük bir kart:

```
🔗 Kovan portalı
   Adres        [https://kovan.sirket.local     ]
   Proje anahtarı [SWARMIST                     ]
   Token        [••••••••••••]  (değiştir)
   [x] Etkin      [x] AI özeti üret
   Durum: ✅ bağlı · kuyrukta 0 kayıt        [Bağlantıyı sına] [Şimdi dene]
```

- "Bağlantıyı sına" → `GET /health` + token doğrulaması için `GET /entries?limit=1`.
- Durum satırı `portalStatus()`'tan gelir; kuyrukta kayıt varsa sayı sarı gösterilir.

---

## 8. Denetim ve gizlilik

- Her gönderim `analytics.audit('portal_send', { mergeSha, ok, queued })` olarak
  denetim izine düşer. **Token asla detaya yazılmaz.**
- Gönderilen alanlar sabittir (bkz. `PortalEntry`). Prompt metni, dosya içeriği,
  diff gövdesi, kullanıcı e-postası gönderilmez.
- `changedFiles` yol listesi gönderilir — kod içeriği değil. Gizli repo yollarının
  hassas olduğu bir durum varsa `policy.json` → `portal.sendFilePaths: false` ile
  kapatılabilir (varsayılan açık).

---

## 9. Testler (bu aşamada test yazımı zorunlu)

Swarmist'in "0 test" durumu bu modülde kırılır — dışarı veri gönderen ilk kod bu.

| Test | Beklenen |
|---|---|
| Yapılandırma yok | `sendEntry` hiçbir istek yapmaz, hata fırlatmaz |
| `201` yanıtı | Kuyruk boş kalır |
| `200 duplicate` | Başarı sayılır, kuyruğa girmez |
| `401` | Kuyruğa **girmez**, loglanır |
| `500` / ağ hatası | Kuyruğa girer, dosyada görünür |
| Kuyruk boşaltma | İki bekleyen kayıt, sunucu ayakta → ikisi de gider, kuyruk boşalır |
| Kuyruk sınırı | 501. kayıt eklenince en eski düşer, uzunluk 500 |
| Merge kancası | Portal kapalı/çökmüş iken `TASK_MERGE` yine `ok: true` döner |

Son satır en kritik olanı: **portal çökükken merge akışının bozulmadığı** test edilmeden
bu aşama kapanmaz.

---

## 10. Çıkış kriterleri

1. Ayarlarda adres + token + proje anahtarı girilip "Bağlantıyı sına" ✅ veriyor.
2. Bir görev merge edilince kayıt 5 saniye içinde Kovan'ın Değişiklikler ekranında.
3. Ağ kapalıyken merge edilen görev kuyruğa giriyor; ağ gelince "Şimdi dene" ile
   gidiyor, Kovan'da **tek** satır oluşuyor.
4. Portal kapalıyken merge, inceleme, kalite kapısı akışları hiç etkilenmiyor.
5. Testler geçiyor; token hiçbir logda/denetim kaydında görünmüyor.
6. `DOKUMAN.md`'ye "Aşama 11 ✅" olarak işlendi.

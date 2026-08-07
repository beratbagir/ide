# ANALİZ — Web Tabanlı Proje Doküman Portalı (Swarmist yazar, herkes okur)

> Tarih: 2026-07-29
> Amaç: Her projenin ne olduğu/ne işe yaradığı tarayıcıdan okunabilsin; AI'ın yaptığı
> geliştirmeler sürüm sürüm oraya yazılsın.
> **Karar özeti: Ayrı, self-hosted bir web uygulaması. Swarmist arayüz sunmaz —
> yalnızca merge sonrası portalın API'sine yazar. İskelet (giriş, kullanıcı, proje)
> ortak kurulur; ilk modül "Dökümanlar", iş takibi (Jira alternatifi) ileride
> ikinci modül olur.**

---

## 1. Değişen kurgu

Önceki taslakta doküman repo içinde yaşıyor, Swarmist içinden okunuyordu. Yeni yön:

| | Eski taslak | **Yeni kurgu** |
|---|---|---|
| Ana yüzey | Swarmist'te 📚 sekmesi | **Tarayıcı** — herkes erişir, kurulum yok |
| Doğruluk kaynağı | Repo içi markdown (`.workspace/docs/`) | **Portal veritabanı** |
| Swarmist'in rolü | Okur + yazar + gösterir | **Yalnızca yazar** (merge sonrası bildirim) |
| Kitle | Mühendisler | Mühendis + ürün + yönetim + yeni gelen |

Bu doğru karar: dokümanın asıl değeri **kodu açmayan insanlar** için. Onlara
Electron uygulaması kurdurmak amaçla çelişirdi.

---

## 2. Portalda ne duracak — iki farklı içerik

Bu ayrım tüm tasarımı belirliyor; karıştırılırsa sistem işlemez.

### 2.1 Anlatı (insan yazar, yavaş değişir)

"Bu proje ne yapıyor, ne işe yarıyor, kim kullanıyor, nasıl çalışıyor."
Wiki tarzı sayfalar; tarayıcıdan düzenlenir, her kayıt bir revizyon oluşturur.

Proje açılırken otomatik gelen **sayfa iskeleti** (boş wiki en büyük başarısızlık
nedeni — şablon zorunlu):

| Sayfa | Neyi cevaplar |
|---|---|
| **Genel Bakış** | Tek paragraf özet · hangi problemi çözüyor · kim kullanıyor · şu anki durum |
| **Nasıl Çalışır** | Ana akış, kullanıcı yolculuğu, ekranlar/komutlar |
| **Mimari** | Katmanlar, bağımlılıklar, teknoloji seçimleri |
| **Kararlar** | Neden böyle yapıldı — bilinçli ödünler (Swarmist'teki karar günlüğünün insan okunur hali) |
| **Sözlük** | Projeye özel terimler |
| **Kurulum / Çalıştırma** | Geliştirici tarafı |

Bu sayfaların ilk taslağını AI üretebilir: Swarmist'te tek düğme → ajan depoyu
okur → portala **taslak revizyon** olarak gönderir → insan tarayıcıdan düzeltip
yayımlar. Beyaz sayfa problemi böyle çözülür.

### 2.2 Değişiklik akışı (AI yazar, hızlı akar)

Her AI merge'i bir kayıt. Swarmist'in `mergeTaskBranch` fonksiyonu bu verinin
**tamamına zaten sahip** — yeni bir şey hesaplanmıyor:

| Alan | Kaynak (mevcut kod) |
|---|---|
| `mergeSha`, `files`, `insertions`, `deletions` | `mergeTaskBranch` dönüş değeri |
| `taskId`, `title`, `taskType`, `model` | `Task` nesnesi |
| `branch` | `task/<slug>` |
| `gateOk`, `reviewNotes` | `runQualityGate` + Reviewer kararı |
| `actor` | `os.userInfo().username` |

Eksik olan tek şey **insan okunur özet cümlesi**. İki seçenek: (a) görev başlığını
kullan — sıfır token; (b) merge diff'inden `haiku` ile 2 cümlelik özet — görev başına
birkaç yüz token. Önerim: (b), ama `policy.json`'dan kapatılabilir.

---

## 3. Versiyonlama — üç düzey

| Düzey | Ne cevaplar | Nasıl |
|---|---|---|
| **Revizyon** | Bu sayfa ne zaman, kim tarafından, ne şekilde değişti? | Her kayıt yeni satır (`revisions`); yan yana diff; geri alma |
| **Değişiklik kaydı** | Şu commit'te AI ne geliştirdi? | `entries` tablosu; `mergeSha` ile git'e bağ |
| **Sürüm** | v1.3 → v1.4 arasında ne oldu? | `releases`; sürüm kesilince aradaki kayıtlar otomatik gruplanır, sürüm notu üretilir |

Sürüm notu ekranı, senin istediğin "AI ne geliştirdi, sürümüyle takip edeyim"in
karşılığı:

```
v1.4 — 29 Tem 2026                                    23 değişiklik · 7 görev · %94 kapı
├ ✨ Özellik  Doküman portalı yazma API'si       task-2f9c · 6f3e397 · +312/−18 · sonnet ✅
├ 🐞 Hata      Panel kapanınca pty sızıntısı       task-8a11 · 3799ea5 · +14/−9   · haiku  ✅
└ 🧹 Refactor  styles.css tek katmana indirildi    task-51c0 · e1aab28 · +802/−1140· opus  ✅
```

Her satır tıklanınca: görev talimatı, inceleme notları, kalite kapısı sonucu,
değişen dosya listesi. Yani **"bu kodu AI yazdı" iddiası kanıtıyla birlikte** duruyor.

---

## 4. Mimari

```
┌──────────────┐        okur/yazar (oturum)
│  Tarayıcı     │──────────────────────┐
│  (herkes)     │                      ▼
└──────────────┘        ┌────────────────────────────────┐
                        │  Portal (şirket içi sunucu)     │
┌──────────────┐        │  Node.js + TS + Fastify         │
│  Swarmist     │──────▶│  REST API + Postgres            │
│ (masaüstü)    │ token │  Modül 1: Dökümanlar            │
└──────────────┘  yazar │  Modül 2 (ileride): İş takibi    │
                        │  Ortak: giriş · kullanıcı · proje│
┌──────────────┐        └────────────────────────────────┘
│  CI / gh action│──────▶  (opsiyonel: repo türevi içerik)
└──────────────┘
```

- **Yığın:** Node.js + TypeScript + Fastify + Postgres (pilot için SQLite yeterli),
  React SPA. Ekip TS biliyor → öğrenme maliyeti sıfır; Jira alternatifi kararı
  çıkarsa aynı sunucuya ikinci modül olarak girer.
- **Kimlik:** İnsanlar için e-posta/parola veya Google OAuth. **Makineler için
  proje bazlı token** — Swarmist kurulumunda bir kez girilir.
- **Yetki:** `admin / editor / viewer`, proje bazında. Token'lar dar kapsamlı:
  `write:entries` (Swarmist'e bu yeter), `write:pages` (AI taslağı için), `read`.
- İskelet ortak kurulur: `users`, `projects`, `memberships`, `tokens`, `audit`.
  İş takibi modülü eklenmezse de hiçbir şey kaybedilmez.

### 4.1 Veri modeli

```
Project   { id, key ("SWARMIST"), name, repoUrl, summary, visibility }
Page      { id, projectId, slug, title, kind, currentRevisionId, order }
Revision  { id, pageId, body(md), authorType (human|ai), authorId,
            model, taskId, note, status (taslak|yayin), createdAt }
Entry     { id, projectId, type, title, summary(md), taskId, branch,
            mergeSha ⭐UNIQUE, files, insertions, deletions, model,
            gateOk, reviewNotes, actor, occurredAt, releaseId }
Release   { id, projectId, name ("v1.4"), notes(md), cutAt }
Token     { id, projectId, name, hash, scopes[], lastUsedAt }
```

⭐ `mergeSha` benzersiz → Swarmist aynı kaydı iki kez gönderirse (yeniden deneme,
çevrimdışı kuyruk) çift kayıt oluşmaz. Bu tek satır, dağıtık yazmanın en sinsi
hatasını kapatır.

### 4.2 API — "her projenin API katmanı" burası

Sürümlü ve her projede aynı: `/api/v1/projects/:key/...`

| Uç | Kim | Ne |
|---|---|---|
| `POST /entries` | **Swarmist** | Merge sonrası değişiklik kaydı (idempotent: `mergeSha`) |
| `POST /pages/:slug/revisions` | Swarmist / AI | Sayfa taslağı gönder (`status: taslak`) |
| `GET /pages/:slug` · `GET /pages` | İnsan + AI | Sayfa oku |
| `GET /entries?since=&release=` | İnsan + AI | Değişiklik akışı |
| `GET /search?q=` | İnsan + AI | Arama |
| `POST /releases` | İnsan | Sürüm kes → aradaki kayıtlar gruplanır |

Not: "AI okusun" isteği için ayrı bir sisteme gerek yok — aynı `GET` uçları yeter.
İleride ince bir **MCP sunucusu** bu uçları sarmalar (`docs_get`, `docs_search`),
ajan portala doğrudan sorar. Bu Faz 4 işi, önce yazma tarafı çalışsın.

---

## 5. Swarmist tarafındaki değişiklik — kasıtlı olarak küçük

Toplam ~200 satır; hiçbir görünüm eklenmiyor.

| Ne | Nerede | Ayrıntı |
|---|---|---|
| **HTTP istemcisi** | yeni `src/main/portal.ts` | `notify.ts`'in webhook deseni birebir kullanılır (aynı yapı, aynı hata toleransı) |
| **Yapılandırma** | `userData/portal.json` | `{ url, token, projectKey, enabled, aiSummary }` — Ayarlar'a küçük bir form |
| **Tetikleyici** | `mergeTaskBranch` başarı yolu | Merge olur olmaz kayıt gönderilir |
| **Çevrimdışı kuyruk** | `userData/portal-queue.json` | Masaüstü uygulaması: VPN dışında, uçakta olabilir. Gönderilemeyen kayıt kuyruğa yazılır, açılışta ve her başarılı istekte boşaltılır. `mergeSha` benzersizliği tekrarı zararsız kılar |
| **Özet üretimi** (ops.) | `agents.ts` | Merge diff'i → `haiku` ile 2 cümle → kaydın `summary` alanı |
| **Sayfa taslağı** (ops.) | Kenar çubuğunda tek düğme | "Portal için genel bakış taslağı üret" → ajan depoyu okur → `POST /pages/genel-bakis/revisions` (taslak) |

Kritik ilke: **portal erişilemezse Swarmist'te hiçbir şey bozulmaz.** Merge tamamlanır,
kayıt kuyruğa girer. Doküman katmanı asla geliştirme akışını bloke etmez.

---

## 6. Ekranlar (portal)

1. **Projeler** — kart listesi: ad, tek cümle özet, son değişiklik, AI katkı oranı.
2. **Proje ana sayfası** — Genel Bakış sayfası + sağda "son 10 değişiklik" + üyeler.
   Yeni gelen birinin ilk açtığı ekran budur.
3. **Sayfalar** — sol ağaç, ortada render, düzenle (markdown editör), sağda içindekiler.
   Sayfa üstünde: son güncelleyen, revizyon geçmişi, iki revizyon arası diff.
4. **Değişiklikler** — zaman tüneli; filtre: tip / kişi / model / yalnızca AI / sürüm.
5. **Sürüm notu** — v1.4 sayfası; dışa aktar (markdown/PDF) → yönetime gidecek rapor.
6. **Ayarlar** — üyeler, token üret/iptal, proje anahtarı.

---

## 7. Yol haritası

| Faz | Kapsam | Çıkış kriteri |
|---|---|---|
| **1 — İskelet + okuma** | Giriş, kullanıcı, proje, sayfa + revizyon, markdown editör/render, şablon sayfalar, arama | Bir projenin "ne işe yaradığı" tarayıcıdan okunuyor |
| **2 — Yazma API + Swarmist** | Token, `POST /entries` (idempotent), Swarmist `portal.ts` + kuyruk + merge kancası, değişiklik zaman tüneli | Her AI merge'i 5 sn içinde portalda görünüyor, elle müdahale yok |
| **3 — Sürümler** | `releases`, sürüm kesme, otomatik sürüm notu, dışa aktarma | "v1.4'te AI ne geliştirdi" tek ekranda, rapor olarak paylaşılabiliyor |
| **4 — AI okuması** | MCP sunucusu (portal API'sini sarmalar), Swarmist prompt satırı, "genel bakış taslağı üret" düğmesi | Ajan göreve başlarken portalı sorguluyor; token kazancı ölçülüyor |
| **5 — Olgunlaştırma** | Bayatlık uyarısı (sayfa↔dosya bağı), yorum, bildirim (`notify.ts` uyarlanır), CI'dan repo türevi içerik, iş takibi modülü | — |

Faz 1+2 minimum anlamlı ürün. **Faz 1'i tek proje (Swarmist) ile pilotla**, iyi
görünürse yay.

---

## 8. Dürüst maliyet notu

| Seçenek | Artı | Eksi |
|---|---|---|
| **Kendi yazmak** | Değişiklik akışı ↔ görev ↔ commit ↔ kalite kapısı bağı hiçbir hazır üründe yok; iskelet iş takibiyle paylaşılıyor; Türkçe ve şirkete özel | 4 fazlık gerçek bir web uygulaması; bakım maliyeti |
| **Hazır wiki** (Wiki.js, Outline, BookStack) | Faz 1 bugün hazır: web editör, revizyon, arama, yetki — hepsi var; API'leri de var, Swarmist onlara da yazabilir | Değişiklik akışı/sürüm notu ekranı zorlama olur; iş takibi modülü ayrı ürün kalır; şemayı sen belirleyemezsin |
| **Karma** | Faz 1'i hazır wiki ile 1 haftada pilotla, benimsenirse kendi portalını yaz | İki kez taşınma (içerik göçü küçük, sayfa sayısı az) |

**Değerlendirme:** İskelet kararı verildiği (ileride iş takibi de aynı sunucuda
olacağı) için kendi yazmak tutarlı. Ama **Faz 1'in tamamı hazır bir wiki ile
denenebilir** — asıl özgün değer Faz 2–3'te (AI değişiklik akışı + sürüm notu).
Benimseme riskini ucuza test etmek istersen sıralamayı ters çevir: önce hazır
wiki + Swarmist yazma entegrasyonu, sonra kendi portalın.

---

## 9. Riskler

| Risk | Önlem |
|---|---|
| **Anlatı sayfaları boş kalır** (klasik wiki ölümü) | Şablon zorunlu; AI ilk taslağı üretir; proje ana sayfası "Genel Bakış boş" uyarısı gösterir |
| **Doküman kodla uyumsuzlaşır** | Faz 5 bayatlık uyarısı: sayfa hangi dosyaları anlatıyorsa, o dosyalar değişince sayfa "güncellenmeli" işaretlenir |
| **Akış gürültüye boğulur** (her merge bir satır) | Varsayılan görünüm sürüm/görev bazında gruplu; ham akış filtreyle |
| **AI özeti uydurur** | Özet yalnızca diff'ten üretilir, "değişen dosyalar" kanıtı yanında durur; insan düzeltebilir |
| **Token sızması** | Token proje bazlı ve dar kapsamlı (`write:entries`), `userData`'da tutulur, portalden iptal edilebilir, denetim izine düşer |
| **Portal çökünce geliştirme durur** | Swarmist'te kuyruk + `enabled: false`; portal asla merge'i bloke etmez |
| **Tek sunucu / veri kaybı** | Günlük otomatik DB yedeği; revizyonlar silinmez (append-only) |
| **Kapsam şişmesi** (Confluence yazmaya kalkmak) | Sayfa tipleri Faz 1'de dondurulur; izin sistemi 3 rolde kalır |

---

## 10. Sonuç

1. **Ayrı bir web uygulaması** — self-hosted, tarayıcıdan herkese açık. Swarmist
   arayüz sunmaz.
2. **Swarmist yalnızca yazar:** merge sonrası ~200 satırlık bir istemci, veriyi
   `mergeTaskBranch`'ten hazır alır, çevrimdışıysa kuyruğa yazar. `mergeSha`
   benzersizliği tekrarları zararsız kılar.
3. **İki içerik, tek portal:** insanın yazdığı "proje nedir" anlatısı + AI'ın
   yazdığı değişiklik akışı. Sürüm kesildiğinde ikisi bir sürüm notunda buluşur.
4. **İskelet ortak** (giriş, kullanıcı, proje, token) — iş takibi modülü ileride
   aynı sunucuya girer; girmezse de kayıp yok.
5. **Benimseme riskini ucuza test et:** Faz 1'i hazır bir wiki ile pilotlamak
   mümkün; özgün değer Faz 2–3'te.
6. Sonraki adım: istenirse **`TALIMAT-portal.md`** — Faz 1+2'nin teknik tasarımı
   (DB şeması, API sözleşmesi + örnek istek/yanıtlar, ekran listesi, Swarmist
   `portal.ts` arayüzü).

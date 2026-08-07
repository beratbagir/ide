# ANALİZ — Jira Alternatifi: Ayrı Uygulama mı, Swarmist İçinde mi?

> Tarih: 2026-07-28
> Amaç: Şirketin Jira'dan çıkıp kendi iş takip çözümüne geçme kararı için teknik analiz.
> Gerekçe: Dijital dönüşüm + lisans maliyeti.
> **Karar özeti: Ayrı, web tabanlı, self-hosted bir uygulama geliştirilmeli; Swarmist bu uygulamanın istemcisi olmalı.**

---

## 1. Mevcut Uygulamanın (Swarmist) Analizi

### 1.1 Ne işe yarıyor?

Swarmist, çalışan başına kurulan bir **masaüstü geliştirme ortamı**: resmi Claude Code
agent'larını paralel terminal panellerinde "sürü" halinde çalıştırır. 6 ana görünüm:

| Görünüm | İşlev |
|---|---|
| ▣ Terminaller | Alan başına 8'e kadar pty paneli, tek tıkla Claude başlatma |
| 📋 Pano | Kanban: Sırada / Devam / İnceleme / Bitti; görevden agent başlatma |
| 🐝 Swarm | Görev cümlesi → Koordinatör agent alt görevlere böler → dosya sahipliğiyle paralel çalışma |
| ✎ Editör | CodeMirror 6 + HEAD↔worktree diff |
| 📈 Verimlilik | Yönetici panosu + kişisel koçluk kartı |
| 🕸 Graf | graphify kod bilgi grafı |

### 1.2 Teknik yapı

- **Yığın:** Electron 33 + React 18 + TypeScript 5.7, electron-vite. ~13.600 satır
  (10.400 TS/TSX + 3.250 CSS). Native derleme yok ilkesi geçerli
  (`@lydell/node-pty` prebuilt, `node-sqlite3-wasm`).
- **Ana süreç:** 22 modül — `agents.ts` (Claude CLI köprüsü: planlama, inceleme, merge),
  `qualitygate.ts` (policy.json tabanlı objektif kalite kapısı), `git.ts` (worktree),
  `cihost.ts` (`gh` CLI ile PR/CI), `notify.ts` (Slack/Teams webhook),
  `analytics/` (10 dosya, SQLite'lı verimlilik metriği).
- **Renderer:** 1.283 satırlık tek `App.tsx` tüm state'i tutuyor (19 useState);
  state kütüphanesi, router, UI kit yok. 10 sunumsal bileşen.
- **IPC:** `src/shared/ipc.ts` tek sözleşme — 47 kanal, ~46 arayüz.
- **Kalıcılık:** Tüm uygulama durumu (görevler dahil) her değişiklikte **tek bir
  `tasks.json`** dosyasına komple yazılıyor. Yalnızca analitik SQLite'ta.
- **Kalite:** 0 test, 0 linter, tek geliştiricili geçmiş, arayüz tamamen Türkçe.

### 1.3 Çok kullanıcılık durumu

**Hiç yok — ve bilinçli olarak yok.** DOKUMAN.md §2 merkezi sunucuyu açıkça reddediyor
(herkesin Claude aboneliğini tek yerde çalıştırmak = maliyet + ToS riski). Kimlik
`os.userInfo().username`'den ibaret; auth, yetki, senkronizasyon, ortak veri deposu yok.
Ekip paylaşımı yalnızca git üzerinden (`.workspace/policy.json`, karar günlüğü vb.).

> Kritik nüans: "Merkezi sunucu yok" kuralının gerekçesi **agent çalıştırma katmanına**
> özgü (abonelik/ToS). Düz görev verisi için merkezi sunucu kurmak bu ilkeyi **ihlal etmez**.

### 1.4 Görev modeli: Jira ile örtüşme haritası

Swarmist'te `Task` var ama **"agent'ın çalıştıracağı iş parçası"** olarak modellenmiş:

| Var olan | Eksik olan (Jira için şart) |
|---|---|
| id, başlık, açıklama | assignee (atanan kişi), reporter |
| 4 sabit durum (koda gömülü) | özelleştirilebilir iş akışı |
| projectDir (klasör yolu!) | üyeli/yetkili organizasyonel proje |
| worktree, branch, paneId, model | öncelik, etiket, son tarih, tahmin |
| swarmId (tekil gruplama) | epic/alt-görev hiyerarşisi |
| review sonucu | yorumlar, ek dosyalar, görev geçmişi |
| — | PROJ-123 tarzı numara, arama/filtre |

---

## 2. Karar: Ayrı Uygulama — Gerekçeler

1. **Özler çelişiyor.** Jira'nın özü paylaşımlı merkezi durum (herkes aynı işleri görür,
   atar, günceller); Swarmist'in özü yerel-tekil agent ortamı. Birleştirmek Swarmist'in
   kuruluş ilkesini tersine çevirmek olur.
2. **Kitle farklı.** Jira'yı ürün, operasyon, yönetim de kullanır. Bu kişilere terminal
   panelli bir Electron uygulaması kurdurmak dönüşüm hedefiyle çelişir; web uygulaması
   tarayıcıdan herkese ulaşır.
3. **Teknik zemin taşımaz.** Her değişiklikte tüm state'i tek JSON'a yazan kalıcılık ve
   1.283 satırlık tek bileşen, yüzlerce iş kaydı + yorum + geçmiş yükünü kaldırmaz;
   önce büyük refactor gerekirdi.
4. **Modeller çakışır ama örtüşmez.** "Agent iş parçası" ile "organizasyonel iş kaydı"nı
   aynı tipe sıkıştırmak iki tarafı da bozar.
5. **Risk izolasyonu.** Şirketin tüm iş kayıtları, hızlı deneysel iterasyonla gelişen
   (testsiz) bir masaüstü uygulamasına konmamalı. Ayrı servis = kendi yedekleme, yetki,
   sürüm döngüsü.

**Ama:** iki uygulama alakasız olmayacak — Swarmist, yeni uygulamanın **istemcisi** olacak.
Vizyon: **Yeni uygulama = işin NE olduğu · Swarmist = işin NASIL (AI ile) yapıldığı.**

---

## 3. Önerilen Çözüm: "Hive" (çalışma adı)

Self-hosted iş takip servisi + web arayüzü + Swarmist entegrasyonu.

### 3.1 Mimari

```
┌─────────────┐     ┌──────────────────────────────┐
│  Tarayıcı    │────▶│  Hive Sunucusu (şirket içi)  │
│  (herkes)    │     │  Node.js + TS + Fastify      │
└─────────────┘     │  REST API + WebSocket/SSE     │
┌─────────────┐     │  Postgres (başlangıç: SQLite) │
│  Swarmist    │────▶│  Auth: e-posta / Google OAuth │
│ (mühendisler)│     └──────────────────────────────┘
└─────────────┘
```

- **Sunucu:** Node.js + TypeScript + Fastify. Ekip zaten TS biliyor → öğrenme maliyeti sıfır.
- **Veritabanı:** Postgres (küçük başlangıç için SQLite yeterli, geçiş yolu açık tutulur).
- **Gerçek zamanlılık:** Pano güncellemeleri için WebSocket veya SSE.
- **Kimlik:** E-posta+parola; Google Workspace varsa Google OAuth (tek tık giriş).
- **Yetki:** Basit tutulur — `admin / member / viewer`, proje bazında üyelik.

### 3.2 Veri modeli (çekirdek)

```
Project   { id, key ("HIVE"), name, members[], workflow[] }
Issue     { id, number (HIVE-123), title, description(md),
            type (epic|story|task|bug), status, priority,
            assigneeId, reporterId, labels[], dueDate,
            parentId, estimate, createdAt, updatedAt }
Comment   { issueId, authorId, body(md), createdAt }
Activity  { issueId, actorId, field, from, to, ts }     ← denetim geçmişi
Sprint    { projectId, name, start, end }               ← faz 4
```

Ders: iş akışı (statüler) proje bazında **yapılandırılabilir** olmalı —
Swarmist'teki koda gömülü 4 kolon hatası tekrarlanmamalı.

### 3.3 Web arayüzü

React + TypeScript. Ekranlar: Kanban panosu, backlog listesi, issue detayı
(yorumlar + geçmiş), proje ayarları, basit filtre/arama. Swarmist'in görsel dili
(tema, pano deneyimi) tasarım olarak taşınabilir — kod değil.

### 3.4 Swarmist Entegrasyonu (asıl kazanç)

Swarmist'in mimarisi buna hazır; `src/shared/ipc.ts` temiz dikiş yeri:

| Akış | Mekanizma |
|---|---|
| **İş çekme** | Pano'ya "Hive'dan içe aktar" → atanmış issue'lar listelenir → seçilen issue Swarmist `Task`'ine dönüşür (`externalId: "HIVE-123"`) → ▶ Başlat ile agent'a verilir |
| **Durum senkronu** | Mevcut `AnalyticsTaskEvent` akışı (start/merge/abandon) zaten yaşam döngüsünü yayınlıyor → bir HTTP çağrısı eklenir, Hive'daki issue otomatik güncellenir |
| **İzlenebilirlik** | Merge commit'lerindeki mevcut `Task-ID:` trailer'ı `HIVE-123` taşır → Hive'da "bu iş şu commit'le, AI destekli kapandı" görünür |
| **Raporlama** | `analytics.db`'deki `task_rollup` verisi issue bazında birleştirilebilir → AI verimlilik raporu issue düzeyinde |

### 3.5 Yol haritası

| Faz | Kapsam | Çıkış kriteri |
|---|---|---|
| **1 — MVP** | Proje + issue CRUD, Kanban, yorum, atama, giriş | Tek ekip pilotu Hive'da çalışıyor |
| **2 — Jira göçü** | Jira CSV/REST export'undan içe aktarma aracı (issue + yorum + geçmiş) | Tüm açık işler taşındı; Jira salt-okunur |
| **3 — Swarmist entegrasyonu** | İş çekme, durum senkronu, Task-ID trailer köprüsü | Mühendisler işi Hive'dan alıp agent'la kapatıyor |
| **4 — Olgunlaştırma** | Sprint'ler, bildirimler (`notify.ts` webhook kodu uyarlanır), rapor, arama, ek dosya | Jira aboneliği iptal |

Jira, faz 2 tamamlanana kadar **paralel** yaşar; kapatma ancak göç doğrulandıktan sonra.

---

## 4. Maliyet Değerlendirmesi (dürüst not)

Dönüşümün gerekçesi maliyet olduğu için alternatifler masada tutulmalı:

| Seçenek | Artı | Eksi |
|---|---|---|
| **Kendi yazmak (Hive)** | Tam sahiplik; Türkçe/şirkete özel akışlar; Swarmist ile derin AI-issue izlenebilirliği | Geliştirme + bakım maliyeti; kapsam disiplini şart |
| **Açık kaynak self-hosted** (Plane, OpenProject, Gitea/Forgejo Issues) | Lisans sıfır, geliştirme sıfır, hemen hazır | Şirkete özel akış sınırlı; Swarmist entegrasyonu onların API'sine bağımlı ve daha yüzeysel |
| **Jira'da kalmak** | Sıfır geçiş maliyeti | Lisans devam; dönüşüm hedefi gerçekleşmez |

**Değerlendirme:** Ekipte TS kapasitesi var ve MVP kapsamı disiplinli tutulursa kendi
yazmak savunulabilir — özellikle Swarmist entegrasyonunun sağladığı "AI destekli iş
kapatma izlenebilirliği" hazır ürünlerde bu kadar doğal kurulamaz. **Kapsam Jira'yı
birebir kopyalamaya kayarsa maliyet avantajı kaybolur** — en büyük risk budur.

## 5. Riskler ve Önlemler

| Risk | Önlem |
|---|---|
| Kapsam şişmesi (Jira klonu yapmaya çalışmak) | MVP listesi dondurulur; her yeni özellik faz 4 sonrasına |
| Göçte veri kaybı | Jira salt-okunur modda saklanır; göç doğrulama raporu |
| Tek sunucu = tek arıza noktası | Günlük otomatik DB yedeği; kurulum dokümante edilir |
| Yeni uygulamada test kültürü eksikliği | Hive'da ilk günden test + CI zorunlu (Swarmist'in aksine — şirket verisi taşıyacak) |
| Benimseme direnci | Faz 1 pilotu gönüllü tek ekiple; geri bildirimle iterasyon |

---

## 6. Sonuç

- **Ayrı uygulama:** Web tabanlı, self-hosted "Hive" — şirketteki herkes tarayıcıdan kullanır.
- **Swarmist olduğu gibi kalır**, Hive'ın istemcisi olur: işi çeker, agent'la yaptırır,
  durumu geri yazar.
- Bu ayrım DOKUMAN.md'deki "merkezi sunucu yok" ilkesiyle çelişmez (o ilke agent
  katmanına özgü) ve Swarmist'in deneysel hızını şirket verisinin operasyonel
  gereksinimlerinden izole eder.
- Bir sonraki adım: **Faz 1 MVP'nin ayrıntılı teknik tasarımı** (API sözleşmesi, DB
  şeması, ekran listesi) — istenirse ayrı bir TALIMAT/TASARIM dokümanı olarak çıkarılır.

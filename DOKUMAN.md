# Agent Workspace — Ürün ve Mimari Dokümanı

> Çalışma adı: **Agent Workspace**. Şirket içi, BridgeMind tarzı, çok-agentlı bir
> masaüstü geliştirme ortamı. Bu doküman ne inşa ettiğimizi, **neden bu şekilde**
> inşa ettiğimizi ve hangi sırayla ilerleyeceğimizi tanımlar.

---

## 1. Tek cümlelik özet

Her çalışanın kendi bilgisayarına kurduğu; kendi Claude Max hesabıyla giriş yapmış
**resmi Claude Code** ajanlarını terminal panellerinde paralel çalıştıran; bunların
üstüne kanban, çoklu-agent koordinasyonu ve dosya ağacı koyan bir masaüstü
uygulaması.

Merkezi sunucu yok. API anahtarı yok. Claude Code aboneliği dışında ek token
maliyeti yok. Kullanım şartları sorunu yok.

---

## 2. Temel kararlar ve gerekçeleri

Bu kararlar tartışıldı ve kilitlendi. Sonraki her teknik seçim bunlara uymalı.

| Karar | Neden |
|---|---|
| **Masaüstü uygulaması** (kullanıcı başına kurulum), merkezi web sunucusu değil | Merkezi sunucu, herkesin aboneliğini tek bir yerde çalıştırmak demek — bu hem token maliyeti hem de kullanım şartı sorunu doğurur. Masaüstü, işi her kişinin kendi makinesinde tutar. |
| **Her kullanıcı kendi Max hesabıyla, resmi Claude Code üzerinden** | Sıfır ek token maliyeti (herkes kendi planından harcar) **ve** kural uyumu (aşağıya bakınız). |
| **Terminal-merkezli tasarım** | BridgeMind'ın da yaptığı budur: asıl yüzey terminal ızgarasıdır; ajanlar (Claude Code) panellerde koşar. Editör ikincil, hafif bir bileşendir. |
| **Ajanları git worktree ile izole et** | Aynı repoda paralel çalışan ajanlar birbirinin dosyasına dokunmasın; her ajan kendi worktree'sinde çalışır. |
| **İnsan döngüde kalır** | Merge öncesi bir inceleme (reviewer) kapısı; hiçbir şey gözden geçirilmeden birleşmez. |

---

## 3. Uyumluluk sınırı (önemli — buradan sapmayın)

Bu bölüm, projeyi yanlış yöne çekebilecek tek şeyi netleştirir.

Anthropic'in **Şubat 2026** politikasına göre, abonelik (OAuth) kimlik bilgileri —
Pro, Max, hatta Team/Enterprise dahil — yalnızca **resmi Claude Code ve Anthropic'in
kendi uygulamaları** içinde kullanılmak içindir.

**Yapılabilir (uyumlu):**
- Kişinin kendi makinesinde, kendi Max girişiyle **resmi Claude Code**'u çalıştırmak.
- Bizim uygulamamızın bu resmi Claude Code'u **sarmalaması / yönetmesi** (Cline ve
  Zed'in yaptığı gibi). Model çağrıları resmi araç üzerinden gider.

**Yapılamaz (kural ihlali / ban riski):**
- Abonelik OAuth token'ını çıkarıp kendi sunucumuzda / kendi servisimizde kullanmak.
- Bir kişinin aboneliğini birden çok kişiye paylaştırmak (tek koltuk, çok kullanıcı).
- Kendi platformumuzu doğrudan Claude'a bağlamak için abonelik kullanmak; bunun
  için **API anahtarı** (Claude Console) veya Bedrock/Vertex gerekir — ki bu da
  token maliyeti demektir.

**Kural:** *Bir insan, bir abonelik, bir fayda sahibi — ve kimlik bilgisi yalnızca
resmi uygulamada.* Bizim modelimiz (herkes kendi makinesinde, kendi girişi, resmi
Claude Code) bu sınırın içinde kalır.

> Not: Bu politikanın mesajlaşması son aylarda birkaç kez değişti. Ölçeklemeden önce
> tam kurgunuzu Anthropic satış/destek ile bir kez teyit etmeniz önerilir.

---

## 4. Mimari

Uygulama üç katmanlı düşünülebilir: **kabuk → paneller → ajanlar**.

```mermaid
flowchart TD
    subgraph Uygulama["Agent Workspace (masaüstü, Electron)"]
        UI["Arayüz kabuğu<br/>ızgara · kanban · dosya ağacı"]
        ORK["Orkestrasyon<br/>görev dağıtımı · roller · inceleme kapısı"]
        PTY["Terminal katmanı<br/>xterm.js + node-pty"]
    end

    CC["Resmi Claude Code<br/>(kullanıcının kendi Max girişi)"]
    WT["git worktree'ler<br/>ajan başına izolasyon"]
    REPO["Yerel repo"]

    UI --> ORK --> PTY --> CC
    CC --> WT --> REPO
```

### Bileşenler

- **Kabuk (Electron):** Pencere, pano düzeni, sekmeler, tema. Uygulamanın kimliği
  buradadır.
- **Terminal katmanı (`xterm.js` + `node-pty`):** Her panel bir pty. Ajanlar bu
  panellerde koşar. (Tohum sürümde bir panel var.)
- **Ajan çalıştırma:** Panelde `claude` komutuyla başlayan resmi Claude Code. Giriş
  kullanıcının kendi Max hesabıdır; oturum ilk seferden sonra hatırlanır.
- **Orkestrasyon / Swarm:** Bir görevi alt görevlere böler, panellere/rollere atar,
  dosya sahipliğini uygular, merge öncesi inceleme yaptırır (bkz. Bölüm 6).
- **Kanban:** Görevleri sütunlarda yönetir; bir görevi seçince ilgili panelde ajanı
  otomatik başlatır.
- **Dosya ağacı:** Sol kenarda proje dosyaları.
- **Hafif editör (opsiyonel):** Sözdizimi renklendirme + dosya izleme. En sona
  bırakılır; gerekirse CodeMirror ile eklenir.

---

## 5. Teknoloji yığını

| Katman | Seçim | Not |
|---|---|---|
| Masaüstü kabuk | **Electron** | Alternatif: Tauri (daha hafif). Bu kategorideki araçların çoğu Electron kullanıyor. |
| Arayüz | **React + TypeScript** | Pano/ızgara/kanban için. |
| Terminal | **xterm.js** (`@xterm/xterm`) | Warp tarzı komut blokları ileride eklenebilir. |
| Terminal arka uç | **@lydell/node-pty** | node-pty'nin önceden derlenmiş (N-API) çatalı; Electron için yeniden derleme ve Windows'ta VS Build Tools **gerektirmez**. API birebir aynı. |
| Derleme/geliştirme | **electron-vite** | main/preload/renderer'ı tek araçla derler; HMR ile hızlı geliştirme. |
| Ajan | **Resmi Claude Code** | Kullanıcının Max girişi ile. |
| İzolasyon | **git worktree** | Ajan başına ayrı çalışma kopyası. |
| Yerel durum | JSON (`tasks.json`) + **SQLite** (`node-sqlite3-wasm`, Aşama 7) | Görevler/pano JSON'da; verimlilik metrikleri ve taban çizgileri SQLite'ta. WASM tabanlı SQLite native derleme **gerektirmez** — "npm install → derleme adımı yok" ilkesi korunur. |
| Telemetri | **Claude Code OpenTelemetry** → gömülü OTLP/HTTP alıcısı *(Aşama 7)* | Ajan panellerine env ile açılır; uygulama kendi 127.0.0.1 alıcısında toplar, istenirse şirket collector'ına aynen iletir. |
| Paylaşılan bağlam | Proje içi dosyalar (örn. `.workspace/`) | Kararların kalıcılığı; git'e commit edilebilir. |

---

## 6. Çoklu-agent (Swarm) modeli

Tek genel amaçlı bir asistan yerine, rol tabanlı bir ekip.

- **Coordinator** — görevi alt görevlere böler, sıralar, durumu izler.
- **Builder(lar)** — kod yazar. Her builder yalnızca kendi dosyalarına sahiptir.
- **Scout** — keşif/araştırma (kod tabanını gezme, bağımlılık analizi).
- **Reviewer** — her birleştirme öncesi doğruluk, güvenlik ve tutarlılık kontrolü.

**İki temel kural:**
1. **Dosya sahipliği:** İki ajan asla aynı dosyaya dokunmaz → merge çakışması
   tasarımca imkânsız. Her görev, dokunduğu dosyaların tek sahibidir.
2. **İnceleme kapısı:** Hiçbir görev, Reviewer onayı olmadan birleşmez.

**Ajanlar arası iletişim — ortak bülten panosu:** Ajanlar birbirleriyle
doğrudan konuşmaz; tek kanal, worktree'lerin DIŞINDA duran ortak dosyadır:
`<repo>.workspace/swarm-panosu.md`. Swarm planlanırken oluşturulur, her
ajanın başlangıç talimatına yolu işlenir (işe başlamadan oku; ortak
kararlarını/bulgularını sonuna ekle; ara ara tekrar oku). Dosya sahipliği
kuralından muaftır. Swarm sekmesindeki "📋 Pano" paneli içeriği canlı
gösterir; insan da not ekleyebilir.

Tipik akış: `prompt → coordinator böler → builder'lar paralel yazar (worktree) →
reviewer inceler → merge`.

---

## 7. Yol haritası (aşamalı)

Her aşama çalışır bir sürüm bırakır; bir sonrakine üstüne eklenir.

### Aşama 0 — Tohum ✅
Tek terminal panelli Electron uygulaması. Panelde `claude` ile resmi Claude Code
çalışır. *(Aşama 1 ile birlikte, baştan React + TS mimarisiyle teslim edildi.)*

### Aşama 1 — Panel ızgarası ✅
1 panel yerine 2×2 / 4 / 6 düzen. Bölme, kapatma, odak yönetimi. Her panel
bağımsız bir ajan/terminal. *(Teslim edildi: en çok 6 panel, otomatik ızgara
düzeni, odak vurgusu, panel başına "✦ Claude" hızlı başlatma düğmesi, çalışma
klasörü seçici.)*

### Aşama 2 — Kanban + otomatik başlatma ✅
Sütunlu görev panosu (Sırada / Devam / İnceleme / Bitti). Bir görev seçilince,
uygun projede bir panelde ajan otomatik başlar. *(Teslim edildi: sürükle-bırak
pano, görev başına proje klasörü, "▶ Başlat" ile panelde `claude '<görev>'`
otomatik başlatma, görevler `userData/tasks.json` dosyasında kalıcı. Görevin
paneli kapatılırsa görev otomatik "İnceleme"ye taşınır.)*

### Aşama 3 — Dosya ağacı + git ✅
Sol kenarda proje ağacı. Worktree yönetimi. Branch/PR ile çalışma.
*(Teslim edildi: tembel yüklenen dosya ağacı, aktif dal göstergesi, görev başına
"worktree'de izole çalıştır" seçeneği — `task/<slug>` dalıyla `<repo>.worktrees/`
yan klasöründe worktree açılır, ajan orada koşar. Kenar çubuğundan worktree
panelde açılabilir / kaldırılabilir; kaydedilmemiş değişiklik varsa zorla
kaldırma onay ister.)*

### Aşama 4 — Swarm ✅
Coordinator / Builder / Scout / Reviewer rolleri, dosya sahipliği ve inceleme
kapısı (Bölüm 6). *(Teslim edildi ve BridgeMind tarzı görsel Swarm sekmesine
taşındı: misyon yazılır → headless Coordinator — `claude -p` — depoyu inceleyip
dosya sahipliği atanmış alt görevlere böler; uygulama sahiplik çakışmasını
ayrıca doğrular. Görevler düğüm haritasında görselleşir: merkezde Coordinator,
üstte Builder'lar, altta Scout/Reviewer; durumlar renk kodlu (gri sırada, yeşil
çalışıyor, sarı incelemede, mavi bitti). Düğüme tıklayınca denetçi paneli:
detay, sahip dosyalar, inceleme notları ve Başlat/İncele/Birleştir/Panele git
eylemleri. Alttaki komut çubuğu @all ya da tek ajan hedefleyip çalışan
ajanların terminaline talimat gönderir (Durum raporu / Toparla kısayolları).
İnceleme kapısı: worktree diff + sahiplik ihlali analizi + headless Reviewer
kararı; yalnızca onaylı görevler merge edilir, çakışmada merge geri alınır,
merge sonrası worktree temizlenir. Görevler kanban'da da izlenebilir.)*

### Aşama 5 — Hafif editör ✅
Diff'e bakmak ve küçük düzenlemeler için CodeMirror tabanlı panel.
*(Teslim edildi: "Editör" sekmesi — dosya ağacından tıklanan dosya CodeMirror 6
ile açılır (TS/JS/JSON/CSS/HTML/MD/PY renklendirme, çoklu sekme, Ctrl+S,
kirli-dosya göstergesi, 1,5 MB / ikili dosya koruması). İnceleme kapısının
insan tarafı: görev kartlarındaki ve swarm denetçisindeki ± Diff düğmesi,
worktree'nin değişen dosyalarını HEAD ↔ worktree yan yana karşılaştırmasıyla
gösterir (@codemirror/merge, salt-okunur).)*

### Aşama 6 — Cila ✅
Temalar, komut blokları, oturum kalıcılığı, çoklu çalışma alanı sekmeleri.
*(Teslim edildi: 3 tema — Mocha/Latte/Nord, terminal renkleri dahil, canlı
geçiş; oturum kalıcılığı — çalışma alanları, paneller (cwd+başlık), tema,
kenar çubuğu ve pencere konumu kapanışta saklanır, açılışta geri yüklenir;
proje → çalışma alanı hiyerarşisi — üst çubukta proje seçici (＋ ile klasörden
yeni proje, projeler arası geçiş), şeritte aktif projenin alanları (proje
başına sınırsız alan, alan başına 6 panel, çift tıkla yeniden adlandırma);
arka plandaki proje/alanların pty'leri çalışmaya devam eder; Swarm sekmesi
aktif projeye bağlıdır; kısayollar —
Ctrl+Shift+T yeni panel, Ctrl+Shift+W panel kapat, Ctrl+1–4 görünüm;
paketleme — `npm run dist` ile NSIS kurulum sihirbazlı .exe. Warp tarzı
komut blokları kapsam dışı bırakıldı — ihtiyaç doğarsa eklenir.)*

### Aşama 7 — Verimlilik metrikleri + koçluk katmanı ✅
Token'ların ne kadar **etkin** kullanıldığını ölçen ve sapma tespitinde
geliştiriciye özel koçluk kartı gösteren katman (bkz. `TALIMAT-verimlilik.md`).
*(Teslim edildi: üç veri kaynağı — **A)** Claude Code OpenTelemetry: ajan
panellerinin ortamına telemetri env'leri basılır (`CLAUDE_CODE_ENABLE_TELEMETRY=1`,
OTLP http/json, kümülatif temporality, session-id kapalı, prompt içerik logu
KAPALI) ve `user.id` / `team.id` / `workspace.project` / `workspace.task_id`
resource attribute'ları eklenir; uygulama 127.0.0.1'de **gömülü bir OTLP
alıcısı** çalıştırır (8 metrik + olay logları, kümülatif→delta çevrimi),
istenirse gövdeleri şirket collector'ına aynen iletir. **B)** Oturum JSONL
dosyalarından cache TTL kırılımı (5 dk / 1 sa) ve "cache yazıp okumama"
tespiti — artımlı, bayt-ofsetli tarama. **C)** Uygulamanın kendi görev verisi:
başlat/iptal/merge/terk olayları `workspace.task_id` ile telemetriye eşlenir —
"görev başına token" ve "birleşen iş başına maliyet" git sağlayıcısından
bağımsız hesaplanır. Depolama: `userData/analytics.db` (SQLite, WASM);
ham olay değil, gün/kişi/görev-tipi/model bazında toplulaştırılmış satırlar.
Metrikler: cache isabet, kabul, boşa iş, model doğru-boyutlama, bağlam
şişkinliği, oturum derinliği, iptal, terk, cache-yazıp-okumama — hepsi oran,
görev tipine göre normalize. Eşikler `userData/analytics-config.json`'dan
değiştirilebilir; taban = kişinin 4 haftalık kayan penceresi + ekip medyanı,
mutlak token hedefi yok. İki yüzey: **📈 Verimlilik** sekmesi (Ctrl+5,
yönetici — toplu kartlar/trendler/görev-tipi tablosu/"ortak düzeltme" vurgusu,
kişi sıralaması bilinçli olarak YOK) ve **koçluk kartı** (sağ altta yüzen,
yalnızca ilgili geliştiriciye; işaretli metrik + taban/medyan kıyası + tek
cümle teşhis + 2–3 somut ipucu, kapatılınca 24 sa cooldown). Görev formuna
tip alanı eklendi (özellik/hata/refactor/rutin).)*

### Aşama 8 — Yeni özellik backlog'u (15 ayrı PR) ✅
`TALIMAT-yeni-ozellikler.md` backlog'u öncelik sırasıyla, her özellik ayrı
dal + merge (PR) olarak teslim edildi:

| PR | Özellik | Özet |
|---|---|---|
| #1 | **A1 Kalite kapısı** | Reviewer'dan önce worktree'de objektif kontroller (lint/typecheck/test/sast, `.workspace/policy.json`); düşen kontrol merge'i bloke eder; çıktılar denetçi panelinde. |
| #2 | **C1 Model yönlendirme** | policy.json → modelPolicy: görev tipine göre model, öner/zorla modu; `claude --model` ile spawn. |
| #3 | **B1 Prompt kütüphanesi** | `.workspace/prompts/*.md` — kenar çubuğundan tek tıkla panele (bracketed paste); 3 küratörlü başlangıç şablonu; git ile paylaşılır. |
| #4 | **A2 Proje politikası/DoD** | Diff tabanlı yerleşik kurallar: requireTests, forbidSecrets (sır maskeli), forbidPatterns; kenar çubuğunda 🛡 durum + şablondan oluşturma. |
| #5 | **A3 AI-etiketleme** | Merge commit'lerinde `AI-Assisted`/`Task-ID` trailer'ları; görev→sha+diffstat SQLite'ta; panoda AI katkısı tablosu. |
| #6 | **C2 Bütçe uyarıları** | Kişisel haftalık limit (config) → %80'de kişiye özel kart; panoda ekip toplamı kartı (kişi kırılımı yok). |
| #7 | **C3 Denetim izi** | Append-only audit_log: agent_spawn (model dahil), görev olayları, review/kapı, merge, PR; 🧾 JSONL dışa aktarma. |
| #8 | **B2 Onboarding** | İlk açılışta 5 adımlı tur + tek tıkla 3 deneme görevi; N gün kullanmayana nazik hatırlatma kartı. |
| #9 | **B3 Görev tarifleri** | 4 yerleşik tarif (test/CI/refactor/doküman) — prompt+model+worktree hazır; `{hedef}` doldur, ⚡ ile başlat; `.workspace/recipes.json` ile ezilebilir. |
| #10 | **B4 Bildirimler** | Slack/Teams webhook (`userData/notifications.json`): görev bitti / inceleme bekliyor / ajan takıldı / kapı düştü; olay bazında aç/kapa. |
| #11 | **A4 Pişmanlık takibi** | Birleşen AI merge'i penceresi içinde revert/yeniden yazım (config eşikli) → 'rework' koçluk kartı + denetim kaydı. |
| #12 | **C4 Cache sağlığı** | CLAUDE.md + şablonlarda cache-öldüren desen taraması (önek bölgesi kritik); düzeltme önerili rapor panoda. |
| #13 | **D1 Karar günlüğü** | `.workspace/karar-gunlugu.md` — ajan talimatına ana kopyanın yolu işlenir (başlarken oku, kararını ekle); git'e commit edilir. |
| #14 | **D2 Git host + CI** | gh CLI ile PR aç + kartta PR/CI rozeti; policy `ciGate` → başarısız CI kapıyı düşürür. |
| #15 | **D3 Olay bağı** | Sentry-uyumlu kaynaktan merge sonrası ilk-görülen olaylar; dosya-yolu eşleşmesi güçlü bağ; panoda tablo + denetim sinyali. |

### Aşama 9 — graphify: kod bilgi grafiği ✅
Kod tabanı, ajanların grep yerine sorguladığı bir bilgi grafiğine çevrildi
(bkz. `graphify.md`; araç: MIT lisanslı `github.com/safishamsi/graphify`,
PyPI `graphifyy`, pin: 0.9.5). *(Teslim edildi: tüm çağrılar `src/main/graph/`
wrapper'ından geçer (araç değiştirilebilir); Python 3.10+ tespiti — yoksa
özellik zarifçe "kullanılamıyor", tek tık kurulum (uv→pipx→pip, pin'li).
Graf, proje açılınca arka planda kod-only kurulur: yerel AST (tree-sitter),
TOKEN SIFIR; doküman/PDF çıkarımı opt-in (config) ve `--backend claude-cli`
ile kullanıcının aboneliğinden — API anahtarı yok. İlk kurulumdan sonra:
`graphify hook install` (commit'te otomatik güncelleme), `.gitattributes`'a
graph.json union-merge, projenin `.mcp.json`'ına graphify MCP sunucusu
(query_graph / get_neighbors / shortest_path) — ajan talimatına "önce grafı
sorgula" notu eklenir. UI: 🕸 Graf sekmesi (Ctrl+6) graph.html'i gömer +
ilerleme günlüğü; kenar çubuğunda GRAPH_REPORT.md özeti. Kazanç ölçümü:
telemetriye `workspace.graph` etiketi — Verimlilik panosunda "Graf A/B"
tablosu, istek başına girdi token'ını graf açık/kapalı görevlerde kıyaslar.
`graphify-out/` git ile ekipçe paylaşılır.)*

### Aşama 10 — Arayüz refactoru ✅
Görsel dil BridgeMind referansına göre yeniden kuruldu; **işleyiş aynen korundu**
(hiçbir görünüm, kısayol, IPC ya da akış kaldırılmadı). *(Teslim edildi:
`styles.css` dört üst üste binmiş "V2/V3/V4 yama katmanı"ndan tek katmanlı bir
tasarım sistemine indirildi — boşluk/köşe/gölge/geçiş artık `--sp-*`, `--r-*`,
`--shadow-*`, `--ease` değişkenlerinden gelir, bileşenler sihirli sayı uydurmaz.
İlke: **krom sessiz, içerik yüksek sesli** — renk yalnızca durum taşır (çalışan
ajan, odaklı panel, kalite kapısı). Panel zemini xterm temasıyla birebir aynı
(`--term-bg`), dikiş izi yok. Yapısal değişiklikler: (1) çalışma alanları üst
çubuktan kenar çubuğuna kart listesi olarak taşındı — kart başına koşan ajan +
panel sayısı rozeti, aktif kartta vurgu şeridi; (2) üst çubuk tek satır: marka →
Proje › Alan kırıntısı → görünüm anahtarı → tema/＋Panel, alan ekleme ve nadir
proje işlemleri "⋯" menüsünde; (3) panel başlığı sadeleşti (durum noktası +
başlık + eylemler), klasör/model bilgisi alt şeride indi.)*

### Aşama 11 — Kovan doküman portalına yazma ✅
Her başarılı merge, şirket içi Kovan portalına bir **değişiklik kaydı** olarak
gider (bkz. `TALIMAT-swarmist-portal-entegrasyonu.md`). Swarmist doküman arayüzü
sunmaz — tek yön: dışarı yazma. *(Teslim edildi: yeni `src/main/portal.ts`
(~250 satır) — `notify.ts`'in webhook desenini izler, yapılandırma her çağrıda
`userData/portal.json`'dan okunur (düzenleme anında etkir), gönderim 8 sn zaman
aşımıyla `POST /api/v1/projects/:key/entries`'e gider. **Hata sınıflandırması
kuyruğun anlamını belirler:** `201`/`200 duplicate` başarı; `401/403/422`
**kalıcı** hata sayılıp kuyruğa alınmaz (yanlış token'la sonsuza kadar yeniden
denemek anlamsız, kullanıcı yapılandırmayı düzeltmeli); `429/5xx`/ağ hatası
geçici sayılıp `userData/portal-queue.json`'a yazılır. Kuyruk en fazla 500 kayıt
tutar (aşarsa en eski düşer), açılışta ve her başarılı gönderimden sonra sırayla
boşaltılır, ilk geçici hatada durur — sıra bozulmasın. Yeniden gönderim güvenlidir:
Kovan tarafındaki `(project_id, merge_sha)` benzersizliği çift kaydı imkânsız
kılar, **kuyruğun tüm tasarımı bu garantiye dayanır.** Kanca noktası tek yer:
`IPC.TASK_MERGE` işleyicisinde `recordAiChange`'in hemen ardı; `publishToPortal()`
`void` ile bırakılır, merge yanıtını bekletmez. Görev verisi için IPC gövdesine
`task` alanı eklendi (ana süreç görev durumunu tutmuyor, renderer zaten elinde
tutuyor) — böylece kayıt görev tipi, model, kalite kapısı sonucu ve inceleme
notunu da taşır; çıplak bir commit'ten çıkarılamayan alanlar bunlar. Özet
`agents.ts:summarizeMerge()` ile, merge diff'inin ilk 8.000 karakterinden,
kullanıcının kendi makinesinde `claude -p --model haiku` ile üretilir — resmi
Claude Code, kendi Max oturumu, API anahtarı yok (§3 sınırının içinde);
üretilemezse kayıt özetsiz gider, düşürülmez. Ayarlar: Verimlilik panosunda
🔗 Portal düğmesi yapılandırma dosyasını editörde açar (🔔 Bildirimler ile aynı
desen), ⇅ Sına düğmesi `/health` + `/api/v1/whoami` ile bağlantıyı ve token'ın
doğru projeye ait olduğunu doğrulayıp bekleyen kuyruğu göndermeyi dener. Token
hiçbir IPC kanalından renderer'a dönmez, denetim izine yazılmaz, loglanmaz;
`analytics.audit('portal_send')` yalnız sha/sonuç/kuyruk durumunu tutar.
**Portal kapalı ya da çökük olduğunda merge, inceleme ve kalite kapısı akışları
hiç etkilenmez** — `sendEntry` hiçbir koşulda throw etmez. Swarmist tek yazan
istemci değildir: `kovan` CLI + `post-merge` git hook'u aynı işi Swarmist'siz
yapar; Swarmist'in farkı yukarıdaki zengin alanları taşımasıdır.)*

> **Test altyapısı bu aşamada kuruldu.** Reponun "0 test" durumu dışarı veri
> gönderen ilk modülde kırıldı: `vitest` eklendi (`npm test`, `npm run typecheck`),
> `src/main/portal.test.ts` 25 test — hata sınıflandırması, kuyruk davranışı,
> 500 kayıt sınırı, alan kırpma, ve en kritik iddia olarak *hiçbir hata sınıfında
> reject etmediği* (merge akışının korunduğunun garantisi budur). Ayrıca canlı
> Kovan sunucusuna karşı duman testi koşuldu: geçersiz token → `401` → kalıcı
> sayılıp kuyruğa alınmadı; ulaşılamayan adres → kuyruğa alındı; `portalPing`
> `/whoami` üzerinden token'ı doğru reddetti.

---

## 8. Proje yapısı

Güncel yapı (electron-vite düzeni):

```
agent-workspace/
├── package.json
├── electron.vite.config.ts
└── src/
    ├── main/              # ana süreç: pencere, IPC, PtyManager
    │   ├── index.ts
    │   ├── ptyManager.ts  # pty havuzu + telemetri env enjeksiyonu
    │   ├── git.ts         # gitInfo, worktree ekle/listele/kaldır
    │   ├── agents.ts      # headless claude -p: coordinator, reviewer, merge, karar günlüğü
    │   ├── qualitygate.ts # A1/A2: kalite kapısı + politika + DoD kuralları
    │   ├── prompts.ts     # B1: paylaşılan prompt şablonları
    │   ├── recipes.ts     # B3: tek-tık görev tarifleri
    │   ├── notify.ts      # B4: Slack/Teams webhook bildirimleri
    │   ├── portal.ts      # Aşama 11: Kovan portalına kayıt + çevrimdışı kuyruk
    │   ├── portal.test.ts # Aşama 11: 25 test (vitest)
    │   ├── cihost.ts      # D2: gh CLI ile PR/CI durumu + PR açma
    │   ├── store.ts       # görevlerin JSON kalıcılığı (userData/tasks.json)
    │   └── analytics/     # verimlilik katmanı (Aşama 7–8)
    │       ├── index.ts   # AnalyticsService: kaynak A/B/C orkestrasyonu + denetim izi
    │       ├── config.ts  # eşikler/kimlik/bütçe/pişmanlık/olay yapılandırması
    │       ├── db.ts      # SQLite (WASM) — günlük/görev/AI-değişiklik/denetim
    │       ├── otlp.ts    # gömülü OTLP http/json alıcısı + delta çevrimi
    │       ├── sessions.ts # oturum JSONL: cache TTL kırılımı (Kaynak B)
    │       ├── metrics.ts # oran metrikleri, trendler, yönetici panosu
    │       ├── coach.ts   # taban çizgisi + sapma kuralları + koçluk kartı
    │       ├── regret.ts  # A4: revert/yeniden yazım (pişmanlık) taraması
    │       ├── incidents.ts # D3: merge sonrası olay bağı (Sentry-uyumlu)
    │       └── cachehealth.ts # C4: cache-öldüren desen taraması
    ├── preload/           # güvenli IPC köprüsü (contextBridge)
    │   └── index.ts
    ├── shared/            # IPC kanal adları ve ortak tipler
    │   └── ipc.ts
    └── renderer/          # React arayüz
        ├── index.html
        └── src/
            ├── App.tsx            # ızgara + pano sekmeleri + üst çubuk
            └── components/
                ├── TerminalPane.tsx
                ├── Board.tsx      # kanban panosu (+ görev tipi alanı)
                ├── SwarmView.tsx  # swarm düğüm haritası + komut çubuğu
                ├── EditorPanel.tsx # CodeMirror editör + HEAD↔worktree diff
                ├── Sidebar.tsx    # dosya ağacı + git/worktree bölümü
                ├── AnalyticsDashboard.tsx # 📈 Verimlilik (yönetici, toplu)
                ├── CoachingCard.tsx       # kişisel koçluk kartları (yüzen)
                └── Onboarding.tsx         # B2: ilk açılış turu + deneme görevleri
```

---

## 9. Çalıştırma

```bash
npm install       # derleme adımı yok — @lydell/node-pty önceden derlenmiş gelir
npm run dev       # geliştirme (HMR ile)
npm run build     # üretim derlemesi (out/)
npm run dist      # kurulabilir Windows .exe (dist/, NSIS) — ilk çalıştırma internet ister
npm run typecheck # tsc --noEmit
npm test          # vitest (Aşama 11'de kuruldu)
```

Uygulama açılınca panelde `claude` yaz **veya** panel başlığındaki **✦ Claude**
düğmesine bas. İlk seferde tarayıcıda kendi Max hesabınla giriş yaparsın;
sonraki açılışlarda oturum hatırlanır.

---

## 10. Açık sorular / kararlar

- **Electron mi, Tauri mi?** Electron ile başlıyoruz; Tauri daha hafif ama ekosistem
  daha küçük.
- **Kaç panel?** Varsayılan ızgara boyutu (4? 6?).
- **Paylaşılan bağlam** nerede tutulacak — proje içi `.workspace/` klasörü mü?
- **Ölçekleme öncesi** Anthropic ile kullanım kurgusunun teyidi.

---

*Tüm aşamalar (0–11) teslim edildi. Sıradaki olası işler: gerçek kullanımdan
gelen geri bildirimler, Warp tarzı komut blokları, ölçekleme öncesi Anthropic
teyidi (bkz. §3 ve §10).*

*Aşama 11'in açık ucu: portal yapılandırması gerçek bir Kovan token'ıyla henüz
uçtan uca denenmedi — taşıma katmanı canlı sunucuya karşı doğrulandı (geçersiz
token → 401 → kuyruğa alınmadı; ulaşılamayan adres → kuyruğa alındı), ama
"gerçek bir merge portalda göründü" adımı için `write:entries` kapsamlı bir
token gerekiyor.*

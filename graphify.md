# Talimat: graphify Entegrasyonu — Kod Bilgi Grafiği

> Bunu Claude Code'a ver. Mevcut **Agent Workspace** projesine, kod tabanını
> sorgulanabilir bir bilgi grafiğine çeviren **graphify**'ı (MIT, `github.com/safishamsi/graphify`)
> entegre edeceksin. Amaç ajanın keşif token'ını düşürmek ve paylaşılan bir kod
> bağlamı katmanı eklemek.
>
> **Önemli:** Kesin komut/flag sözdizimini graphify'ın kendi README/dokümanından
> **doğrula** — aşağıdakiler kavramsaldır, birebir uydurma.

---

## Amaç / neden
- **Keşif token'ını düşür.** Ajan dosyaları grep'leyip tekrar tekrar okumak yerine hazır grafı sorgular. Bu doğrudan verimlilik katmanındaki "bağlam şişkinliği" ve "dosya tekrar-okuma" metriklerini iyileştirir.
- **Paylaşılan bağlam / hafıza.** BridgeMemory benzeri bir kod bilgi katmanı; `graphify-out/` git'e commit edilip ekiple paylaşılır (§10'daki "paylaşılan bağlam" açık sorusunu kapatır).
- **Sıfır ekstra maliyet.** Kod çıkarımı yerel AST (tree-sitter) ile yapılır, token harcamaz; LLM gerektiren tek şey doküman/PDF çıkarımı.

---

## İlkeler (uygula)
1. **Yeniden yazma — entegre et.** Graf çıkarımı bizim farkımız değil; olgun ve MIT olan bu araç kullanılır.
2. **Kendi arayüzünün arkasına al (swappable).** graphify'ı doğrudan her yere serpme; `src/main/graph/` altında ince bir wrapper'ın arkasına koy ve **belirli bir sürümü sabitle (pin) / vendor'la** — ileride değiştirilebilir kalsın.
3. **Maliyetsizliği koru.** Backend olarak **`--backend claude-cli`** kullan (kullanıcının Claude aboneliği, API anahtarı yok). Kod çıkarımı yerel; **doküman/PDF çıkarımı OPT-IN** (varsayılan kapalı, çünkü token harcar).
4. **Örtüşmeyi önle.** Sadece **graf + sorgu çekirdeğini** al. Kendi inceleme kapın, karar günlüğün ve worktree modelin kalır; graphify'ın PR panosu opsiyonel (kendi kanban/kapınla çakışmasın).

---

## Ön koşullar
- graphify **Python 3.10+** ister (uv/pipx ile kurulur). Uygulama açılışında Python'ı tespit et; yoksa kullanıcıya kısa kurulum rehberi göster (uygulamayı kilitleme, özelliği "kullanılamıyor" olarak işaretle).
- Paketleme notu: "npm install → derleme yok" ilkesi korunur; graphify ayrı bir yürütülebilir/venv olarak yönetilir, Electron derlemesine gömülmez.

---

## Entegrasyon adımları

1. **Kurulum wrapper'ı.** `src/main/graph/index.ts` — pin'li graphify sürümünü kur/çağır (`graphify install` veya venv), varlığını ve sürümünü doğrula. Tüm graphify çağrıları bu modülden geçsin.

2. **Grafı kur (arka planda).** Bir proje eklendiğinde veya ilk açıldığında graf kurulumunu arka planda başlat (kabaca `graphify . --backend claude-cli`), çıktı `graphify-out/` (graph.html, GRAPH_REPORT.md, graph.json). Uzun sürebilir → **ilerleme göster, arayüzü engelleme.**

3. **Otomatik güncelleme.** Git commit hook'uyla commit'te grafı **AST-only** (ücretsiz) yeniden kur. Ekip paylaşımı için `graphify-out/`'u git'e ekle ve graphify'ın önerdiği **union-merge** driver'ını `.gitattributes`'a tanımla (graph.json çakışmasın).

4. **MCP ile ajanlara bağla.** graphify'ı **MCP sunucusu** olarak çalıştır ve ajan panellerine bağla (`query_graph`, `get_neighbors`, `shortest_path` vb.). Böylece ajanlar grep yerine grafı sorgular. Bunu `ptyManager`'ın MCP/env yapılandırmasına ekle. Ajan başlangıç talimatına "önce grafı sorgula" notu ekle.

5. **UI.** Yeni bir **"Graf"** sekmesi → `graph.html`'i göm/göster. Kenar çubuğuna `GRAPH_REPORT.md` özetinden küçük bir kart (tanrı düğümleri / şaşırtıcı bağlantılar).

6. **Doküman çıkarımı toggle'ı.** Doküman/PDF/görsel çıkarımı ayrı bir opt-in ayar (token harcadığı için); varsayılan kapalı, config'ten açılır.

7. **Kazancı ölç (kritik).** Verimlilik katmanının telemetrisine bir **"graf açık/kapalı"** etiketi ekle. Böylece "görev başına girdi token'ı" ve "bağlam şişkinliği" metriklerinin graf açıkken gerçekten düştüğünü A/B olarak görebilirsin — özelliğin değerini kendi aracınla kanıtla.

---

## Güvenlik / kurumsal not
- Kod çıkarımı **yerelde** kalır (kurumsal alıcı için artı) — bunu belirt.
- Doküman/PDF çıkarımı modele gider; opt-in olması ve neyin gönderildiğinin şeffaf olması gerekir.

---

## Kabul kriterleri
- Proje eklenince graf arka planda otomatik kuruluyor; `graph.html` "Graf" sekmesinde görünüyor.
- Ajanlar MCP üzerinden grafı sorgulayabiliyor; kod çıkarımı token harcamıyor.
- `--backend claude-cli` kullanılıyor; API anahtarı yok; doküman çıkarımı varsayılan kapalı.
- `graphify-out/` git ile paylaşılıyor; commit hook grafı güncelliyor; graph.json union-merge ile çakışmıyor.
- Tüm graphify çağrıları `src/main/graph/` wrapper'ından geçiyor; sürüm pin'li; araç değiştirilebilir durumda.
- Verimlilik panosunda "graf açık/kapalı" ayrımıyla görev başına girdi token'ı karşılaştırılabiliyor.
- Python yoksa özellik zarifçe "kullanılamıyor" oluyor; uygulama çökmüyor.

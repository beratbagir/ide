# Talimat: Verimlilik Metrikleri + Koçluk Katmanı

> Bunu Claude Code'a olduğu gibi ver. Mevcut **Agent Workspace** projesine
> (Electron + React/TS, Aşama 0–6 tamamlanmış; paneller/kanban/worktree/swarm/editör
> mevcut) yeni bir özellik ekleyeceksin.

---

## Görev

Geliştiricilerin token'ları ne kadar **etkin** kullandığını ölçen ve verimsizlik
tespit edildiğinde geliştiriciye **basit, uygulanabilir bir koçluk kartı** gösteren
bir katman ekle. İki tüketici var: **yönetici** (toplu/ekip görünümü) ve
**geliştiricinin kendisi** (kişisel koçluk). Amaç ceza/sıralama değil, iyileştirme.

**Altın kural: Ham token sayısı "etkinlik" değildir.** Zor iş meşru olarak çok token
harcar. Her metriğin bir paydası (çıktı/sonuç) olmalı.

---

## 1. Veri toplama — üç kaynak

### Kaynak A — Claude Code OpenTelemetry (birincil)
Agent Workspace ajanları başlatırken (pty spawn ederken) şu ortam değişkenlerini bas.
Telemetri varsayılan olarak KAPALIDIR, açman gerekir:

```bash
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_METRICS_EXPORTER=otlp
OTEL_LOGS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=grpc
OTEL_EXPORTER_OTLP_ENDPOINT=<şirketin collector adresi>   # örn. http://collector.local:4317
OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE=cumulative  # delta metriklerin sessizce düşmesini önler
OTEL_METRICS_INCLUDE_SESSION_ID=false                     # 50+ kişide kardinalite patlamasını önler
# GİZLİLİK: prompt/yanıt içeriği varsayılanda loglanmaz. OTEL_LOG_USER_PROMPTS'u AÇMA.
```

Her panele **kaynak niteliği (resource attributes)** ekle ki kişi/proje/görev bazında
ayrıştırılabilsin: `user.id` (geliştirici), `team.id`, `department`, ve bizim özel
alanımız olarak `workspace.project` + `workspace.task_id`.

**Yaydığı 8 metrik** (bunları topla):
- `claude_code.token.usage` — tür bazında: `input`, `output`, `cacheRead`, `cacheCreation`; ayrıca `model`, `query_source` nitelikleriyle. **En kritik metrik bu.**
- `claude_code.cost.usage` — istek başına tahmini USD; nitelikler: `model`, `agent.name`, `query_source`. (Yaklaşıktır — bkz. §7.)
- `claude_code.code_edit_tool.decision` — accept/reject; nitelikler: `source`, `language`.
- `claude_code.session.count`, `claude_code.active_time.total` (kullanıcı-etkileşimi vs CLI-işleme ayrımıyla).
- `claude_code.lines_of_code.count`, `claude_code.commit.count`, `claude_code.pull_request.count`.

**Olaylar** (OTEL_LOGS_EXPORTER ile): `claude_code.user_prompt`, `claude_code.api_request`,
`claude_code.api_error`, `claude_code.tool_result`, `claude_code.tool_decision`.
Hepsi tek bir `prompt.id` ile birbirine bağlanır — bir geliştirici eylemini tetiklediği
tüm API çağrıları/araç çalıştırmalarıyla ilişkilendirmek için bunu kullan.

### Kaynak B — Oturum usage JSON'u (cache kırılımı için)
Her asistan mesajının `usage` nesnesinde cache tür ayrımı gelir; cache metriklerini
buradan hassas hesapla:
```
usage.cache_read_input_tokens
usage.cache_creation_input_tokens
usage.cache_creation.ephemeral_5m_input_tokens
usage.cache_creation.ephemeral_1h_input_tokens
```

### Kaynak C — Agent Workspace'in kendi verisi (bizim avantajımız)
Uygulama görevleri, worktree'leri ve merge'leri zaten biliyor. Ham telemetrinin
bilemeyeceği **sonuca bağlı** metrikleri buradan hesapla: bir görev merge mi oldu,
terk mi edildi, hangi görev tipiydi. `workspace.task_id`'yi telemetriyle eşleyerek
"görev başına token" ve "birleşen PR başına maliyet"i biz üretebiliriz — native
analitiğin GitLab/Bitbucket'ta yapamadığı şey (native contribution metrikleri yalnız
GitHub'da çalışır; biz git sağlayıcısından bağımsız hesaplarız).

---

## 2. Hesaplanacak metrikler (parametreler)

### Ham (bağlam — "ne kadar", tek başına etkinlik değil)
Girdi/çıktı token'ı, tahmini maliyet, oturum/istek sayısı, aktif süre — hepsi model kırılımlı.

### Verimlilik oranları (asıl sinyaller)
- **Cache isabet oranı** = `cacheRead / (input + cacheRead)`. **Yapılandırma sağlığının tek en iyi göstergesi.** Cache okuması normal girdiden ~%90 ucuz.
- **Kabul oranı** = accept / (accept + reject), `code_edit_tool.decision`'dan. Reddedilen çıktı = boşa token.
- **Yeniden deneme / boşa iş oranı** = başarısız araç çağrıları (`api_error`, reject) + aynı oturumda tekrarlanan benzer prompt'lar.
- **Model doğru-boyutlama** = basit görevlerde pahalı model payı (`cost.usage by model` + görev tipi). Basit işte Opus = israf.
- **Bağlam şişkinliği** = istek başına ortalama `input` token trendi; artıyorsa uyar.
- **Oturum derinliği** = görev başına tur/istek sayısı; çok yüksekse debelenme sinyali.
- **İptal oranı** = çalışan ajanın kaç kez yarıda kesildiği (uygulama bunu biliyor).
- **Cache yazıp-okumama** = `cacheCreation` var ama takip eden `cacheRead` yok → boşa cache masrafı.

### Sonuca bağlı (Kaynak C ile)
- **Birleşen PR başına maliyet** / **commit başına token** (output-per-token).
- **Terk edilen worktree token'ı** = hiç merge olmayan dallarda yakılan token.
- Her metriği **görev tipine göre normalize et** (hata düzeltme / özellik / refactor), yoksa elmayla armut kıyaslanır.

---

## 3. Prompt caching gerçekleri (koçluk bunlara dayanmalı)

- **Varsayılan TTL 5 dakikadır** (ephemeral). Cache'e her erişim TTL'i sıfırlar (sliding pencere), yani 5 dk içinde tekrar gelen istek yazma ücreti ödemez.
- **1 saatlik TTL** opsiyoneldir, açıkça istenir: `"cache_control": {"type":"ephemeral","ttl":"1h"}`.
- **Fiyat çarpanları:** okuma = 0.1× girdi (~%90 indirim); yazma 5dk = 1.25× girdi; yazma 1sa = 2.0× girdi.
- **Başabaş:** 5dk TTL'de **tek bir isabetten sonra** yazma primini geri kazanırsın; 1sa TTL daha çok isabet ister ama uzun boşluklarda 5dk'yı sürekli yeniden yazmaktan ucuzdur.
- **Tam eşleşme gerekir:** önekteki en küçük değişiklik (zaman damgası, oturum kimliği, kullanıcıya özel değişken) sonrasının tamamını geçersiz kılar → cache kaçar. **Yerleştirme kuralı:** sabit içerik en başta, değişken içerik en sonda.
- **Çoklu-agent özellikle cezalıdır:** coordinator→alt-agent çağrıları dakikalara yayıldığından 5dk TTL sık kaçar. Alt-agentların paylaştığı sabit sistem bağlamı için 1sa TTL'i düşün (cache'i sıcak tutar).

Koçluğun mantığı: cache isabeti düşük + girdi tırmanıyorsa, tekrar kullanılabilir bağlam tam fiyata ödeniyor demektir.

---

## 4. Eşik / taban çizgisi (mutlak değil)

Kimseye sabit "en fazla X token" hedefi koyma. Her metrik için:
- Kişinin kendi **4 haftalık kayan ortalamasını** ve aynı görev tipindeki **ekip medyanını** taban al.
- Yalnızca anlamlı **sapmayı** işaretle. Örnek tetikleyici: *cache isabeti, kişisel tabanın %40 altına düşer VE haftalık girdi token'ı %25+ artarsa.*
- Eşikler yapılandırılabilir olsun (config dosyası), sabit kodlama yapma.

---

## 5. İki yüzey

### Yönetici panosu (toplu)
Ekip verimlilik kartları (cache isabeti, kabul oranı, PR başına maliyet, terk edilen iş),
trendler, ve "ortak bir düzeltme nerede işe yarar" vurgusu. **Kişi ismiyle sıralama tablosu YAPMA.**
İyileştirme fırsatı olan metriği işaretle (örn. terk edilen iş yüksek).

### Geliştirici koçluk kartı (kişisel, özel)
Bir metrik saptığında, o geliştiriciye (yalnızca ona görünür) küçük bir kart göster:
işaretli metrik + ekip ortalaması, tek cümle teşhis, ve 2–3 somut ipucu.

**Metrik → teşhis → ipucu eşlemesi:**

| Tetikleyen metrik | Teşhis | Geliştiriciye ipucu |
|---|---|---|
| Cache isabeti düşük | Bağlamı her görevde yeniden kuruyor | "Aynı oturumda kal; sık değişmeyen büyük dosyaları en başta ver; alakasız dosyaları çıkar. Değişken içeriği (tarih/kimlik) prompt başına koyma." |
| Kabul oranı düşük | Öneriler geri çevriliyor | "Görevi küçük ve net tarif et; beklenen sonucu, kısıtları ve bir örnek ver." |
| Yeniden deneme yüksek | Aynı işi defalarca deniyor | "İlk prompt'u netleştir; hata mesajını yapıştır; adım adım iste." |
| Pahalı model basit işte | Rutin işte Opus | "Rutin/mekanik işlere Haiku/Sonnet yeter; Opus'u zor muhakemeye sakla." |
| Bağlam şişkinliği | İstek başına bağlam çok büyük | "`/clear` ile temiz başla; sadece ilgili dizini aç; geçmişi biriktirme." |
| Terk edilen görev çok | İşler merge olmadan kalıyor | "Daha küçük, tamamlanabilir görevlerle başla; yarım kalanları kapat." |

---

## 6. Tasarım ilkeleri (uygula)
1. **Taban çizgisi, mutlak değil** — zor işi cezalandırma.
2. **Koçluk önce geliştiriciye ve özel** — yönetici trend görür, isim-sıralaması görmez.
3. **Gösterilen her metriğin bir kaldıracı olsun** — aksiyonu olmayan sayı sadece kaygı üretir.
4. **Önce sistemi düzelt, sonra kişiyi** — panoda ortak kazanımları (şablon, varsayılan model, cache ayarı) öne çıkar.

---

## 7. Gizlilik / doğruluk uyarıları
- Prompt/yanıt içeriği varsayılanda loglanmaz; açık şirket onayı olmadan açma.
- `claude_code.cost.usage` **yaklaşıktır** (yönsel). Gerçek fatura için Console/Bedrock/Vertex ile mutabakat gerekir; Bedrock/Vertex/Foundry'de native maliyet geri akmaz.
- Abonelik (Max) kullanıcılarında Console per-token göstermez; bu yüzden OTel + kendi ölçümlemen tek güvenilir yol.

---

## 8. Teknik yerleşim
- Yeni ana-süreç modülü: `src/main/analytics/` — OTel/usage yakalama, `workspace.task_id` eşleme, metrik hesap, eşik motoru.
- Depolama: metrikleri ve taban çizgilerini SQLite'a yaz (ham olaylar yerine gün/kişi/görev-tipi bazında toplulaştırılmış satırlar tut).
- Yeni renderer bileşenleri: `AnalyticsDashboard.tsx` (yönetici) ve `CoachingCard.tsx` (geliştirici, panel/görev bağlamında açılır).
- Ajan spawn noktasına (`ptyManager`) telemetri env'lerini ve resource attribute'larını ekle.

## 9. Kabul kriterleri
- Bir ajan panelde koştuğunda telemetri collector'a akıyor ve `user.id` + `workspace.task_id` ile etiketleniyor.
- Cache isabet oranı, kabul oranı, görev başına token ve birleşen PR başına maliyet doğru hesaplanıyor ve panoda görünüyor.
- Tanımlı bir sapma gerçekleştiğinde ilgili geliştiriciye doğru koçluk kartı (doğru ipucuyla) çıkıyor; başka kimse o kartı görmüyor.
- Eşikler config'ten değiştirilebiliyor; hiçbir yerde mutlak token hedefi/sıralama tablosu yok.
- Prompt içeriği loglanmıyor (aksi açıkça açılmadıkça).

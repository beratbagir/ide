# Talimat: Yeni Özellikler — Öncelikli Backlog

> Bunu Claude Code'a ver. Mevcut **Agent Workspace** projesine (Electron + React/TS;
> Aşama 0–6 tamamlanmış: paneller, kanban, worktree izolasyonu, swarm [coordinator/
> builder/scout/reviewer + dosya sahipliği + inceleme kapısı], CodeMirror editör/diff,
> temalar, oturum kalıcılığı, proje→çalışma alanı; ayrıca verimlilik & koçluk katmanı
> spec'lendi) yeni özellikler ekleyeceksin.
>
> **Nasıl çalış:** Her özelliği ayrı ve küçük bir PR olarak ekle. Mevcut Aşama 0–6'yı
> ve verimlilik katmanını bozma. Öncelik sırasına uy.

---

## Genel ilkeler (hepsine uygula)
1. **Benimseme + doğru kullanım tek bir döngüdür.** Her özellik ya AI kullanımını kolaylaştırmalı ya da onu daha doğru kılmalı — tercihen ikisini birden.
2. **Koçluk, ceza değil.** Ölçüm ve kontroller geliştiriciye yardım gibi hissettirmeli; gözetim/sıralama gibi değil. Aksi halde benimseme ölür.
3. **Genişlik kovalama.** Amaç genel amaçlı bir vibe-coding aracı olmak değil; şirket için "hızlı ama disiplinli AI kullanımı"nı derinleştirmek.
4. **Taban çizgisi, mutlak değil.** Eşikler kişinin kendi geçmişine ve ekip medyanına göre; sabit hedef/sıralama tablosu yok.
5. **Yapılandırılabilirlik.** Politikalar, eşikler, model kuralları config dosyalarından yönetilsin; sabit kodlama yok.

## Önerilen öncelik sırası
1. **A1** Otomatik kalite kapısı (en yüksek kaldıraç, mevcut inceleme kapısının üstüne oturur)
2. **C1** Model yönlendirme politikası (doğrudan maliyet keser)
3. **B1** Paylaşılan prompt & `CLAUDE.md` kütüphanesi (benimseme + cache + kalite)
4. **A2, A3** Proje politikası + AI-değişiklik etiketleme
5. **C2, C3** Bütçe uyarıları + denetim izi
6. **B2, B3, B4** Onboarding, workflow tarifleri, bildirimler
7. **A4, C4, D\*** Pişmanlık takibi, cache sağlık kontrolü, sonuç döngüsü (ileri)

---

## A) "Doğru kullanım" derinliği

### A1 — Otomatik kalite kapısı
**Ne:** Reviewer ajanı bir görevi onaylamadan önce, worktree diff'i üzerinde objektif kontroller çalıştır: lint, tip kontrolü, test, ve mümkünse güvenlik taraması (SAST). Herhangi biri başarısızsa merge bloke; sonuçlar Reviewer'a girdi olur.
**Neden:** LLM'in "iyi görünüyor" demesi yetmiyor; AI kodu incelemeyi geçip yine de prod'u bozabiliyor ve incelemesiz merge'ler artıyor. Objektif kapı bunu yakalar.
**Nasıl:** Yeni `src/main/qualitygate.ts`. Proje kökünden komutları çalıştır (config'ten: `lint`, `typecheck`, `test`, `sast`). `agents.ts` içindeki inceleme akışına ekle: worktree diff → kontroller → Reviewer kararı. Sonuçları `SwarmView` denetçi panelinde ve görev kartında göster.
**Kabul kriteri:** Başarısız kontrol varken görev "İnceleme"de kalır ve merge engellenir; kontrol çıktıları denetçi panelinde görünür; kontroller config'ten aç/kapa yapılabilir.

### A2 — Proje politikası / "tanımı bitmiş" (DoD) şablonları
**Ne:** Her projede geçerli kurallar (ör. test zorunlu, secret sızıntısı yok, belirli mimari kısıtlar) tanımlanır; her görev bu kapıdan geçer.
**Nasıl:** `.workspace/policy.json` (proje bazlı). A1 kalite kapısı bu politikayı okuyup uygular. Politikayı düzenlemek için basit bir ayar ekranı.
**Kabul kriteri:** Politika ihlali kapıyı düşürür; politika dosyadan düzenlenebilir; proje bazlı çalışır.

### A3 — AI-değişiklik etiketleme + izlenebilirlik
**Ne:** Hangi satır/commit/PR AI üretimi olduğunu işaretle ve sakla; sonra downstream kaliteyle ilişkilendir.
**Nasıl:** Uygulama görev→worktree→commit eşlemesini zaten biliyor; commit'e trailer (ör. `AI-Assisted: task/<slug>`) ekle ve eşlemeyi SQLite'a yaz. Panoda görev başına "AI katkısı" göster.
**Kabul kriteri:** Her AI-üretimi commit etiketli ve göreve bağlı; rapor bu ayrımı gösterebiliyor.

### A4 — Yeniden-yazım / pişmanlık takibi (ileri)
**Ne:** Birkaç gün içinde geri alınan veya baştan yazılan AI kodunu işaretle → koçluk kartına besle.
**Nasıl:** Git geçmişini tara; A3 etiketleriyle eşleştir; kısa ömürlü/geri-alınan AI değişikliklerini tespit et. Verimlilik katmanının koçluk motoruna sinyal gönder.
**Kabul kriteri:** N gün içinde yeniden yazılan AI kodu tespit ediliyor ve ilgili koçluk sinyali üretiliyor.

---

## B) Benimseme / sürtünmeyi azaltma

### B1 — Paylaşılan prompt & `CLAUDE.md` bağlam kütüphanesi
**Ne:** Ekip için küratörlü, etkili prompt ve bağlam şablonları; panele tek tıkla eklenir.
**Neden:** Hem başlamayı kolaylaştırır (benimseme) hem çıktı kalitesini artırır; kararlı önek sayesinde cache isabetini yükseltir (cache okuması normal girdiden ~%90 ucuz).
**Nasıl:** `.workspace/prompts/` altında markdown şablonlar + kenar çubuğunda kütüphane paneli; seçilen şablonu aktif panele yaz. Şablonları düzenle/paylaş.
**Kabul kriteri:** Şablon eklenip panelde kullanılabiliyor; şablonlar projeyle birlikte git'e commit edilebiliyor.

### B2 — Rehberli mod / onboarding
**Ne:** AI'ı hiç kullanmamış veya ilk aydan sonra bırakmış geliştiriciler için basit bir ilk-kullanım akışı + başlangıç görevleri.
**Nasıl:** İlk açılışta kısa bir tur + hazır "deneme görevleri". Verimlilik katmanı düşük benimseme sinyali verirse nazik bir hatırlatma.
**Kabul kriteri:** İlk açılışta tur görünüyor; başlangıç görevleri tek tıkla çalıştırılabiliyor.

### B3 — Görev tarifleri / tek-tık workflow'lar
**Ne:** Sık işleri hazır ajan akışı olarak sun: "test yaz", "CI'ı düzelt", "şu modülü refactor et".
**Nasıl:** Config'te tanımlı tarifler (prompt + hedef model + worktree ayarı). Kanban/panelden tek tıkla başlat.
**Kabul kriteri:** En az 3 hazır tarif; biri tıklandığında doğru prompt + model ile ajan başlıyor.

### B4 — Slack/Teams bildirimleri
**Ne:** "Görev bitti / inceleme gerekiyor / ajan takıldı" olaylarını yerinde bildir.
**Nasıl:** Webhook entegrasyonu; olaylar `store.ts`/swarm durum değişimlerinden tetiklenir. Config'ten webhook URL'i.
**Kabul kriteri:** Tanımlı olaylarda mesaj gidiyor; bildirimler aç/kapa yapılabiliyor.

---

## C) Yönetişim / şirket uyumu

### C1 — Model yönlendirme politikası
**Ne:** Basit/mekanik işleri Haiku veya Sonnet'e, Opus'u yalnızca zor muhakemeye yönlendir (öner veya zorla).
**Neden:** Doğrudan maliyet kaldıracı; basit işte pahalı model israf. AI harcamasının çoğu somut sonuca bağlanamıyor, çok az şirkette kontrol var.
**Nasıl:** Görev tipi/tarifine göre varsayılan model ata (`--model` ile spawn). "Öner" (koçluk kartı) veya "zorla" (policy) modu, config'ten.
**Kabul kriteri:** Görev tipine göre doğru model seçiliyor; öner/zorla modu config'ten ayarlanabiliyor.

### C2 — Bütçe / limit uyarıları
**Ne:** Geliştirici kendi Max penceresini yakmadan uyar; yöneticiye ekip harcama görünürlüğü.
**Nasıl:** Verimlilik katmanının kullanım verisini kullan; kişisel eşiğe (ör. pencerenin %80'i) yaklaşınca uyarı; yönetici panosunda ekip toplamı.
**Kabul kriteri:** Eşik aşımında kişisel uyarı çıkıyor; yönetici ekip harcamasını görebiliyor.

### C3 — Denetim izi
**Ne:** Kim, hangi model, ne çalıştırdı, ne merge oldu — kayıt altına al.
**Nasıl:** SQLite'a append-only denetim tablosu; swarm/merge/kalite kapısı olaylarını yaz. Dışa aktarılabilir.
**Kabul kriteri:** Her önemli eylem denetim kaydına düşüyor; kayıt dışa aktarılabiliyor.

### C4 — Cache / bağlam sağlık kontrolü (ileri)
**Ne:** Repo'nun `CLAUDE.md`'sini ve prompt kalıplarını analiz edip cache-öldüren desenleri (öneke gömülü değişken içerik: zaman damgası, oturum kimliği, kullanıcıya özel değişken) işaretle.
**Neden:** Tam-eşleşme gerektiren cache'te önekteki değişken içerik sonrasının tamamını geçersiz kılar; sabit içerik başta, değişken içerik sonda olmalı.
**Kabul kriteri:** Bilinen cache-öldüren desenler tespit edilip düzeltme önerisiyle raporlanıyor.

---

## D) Sonuç döngüsü (ileri — moat'ı derinleştirir)

### D1 — Hafif kalıcı karar günlüğü
**Ne:** Ajanların aynı kararı tekrar tekrar türetmemesi için `.workspace/` altında kalıcı bir karar/bağlam günlüğü. (BridgeMemory'nin tam grafiği değil — bu kadarı yeter.)
**Nasıl:** Markdown tabanlı, git'e commit edilebilir; ajanların başlangıç talimatına yolu işlenir (başlarken oku, önemli kararları ekle).
**Kabul kriteri:** Ajanlar günlükten okuyup yazabiliyor; kararlar oturumlar arası kalıcı.

### D2 — Git host + CI entegrasyonu
**Ne:** PR/CI durumu panoya aksın; inceleme kapısı gerçek CI sinyalini de içersin.
**Nasıl:** Git sağlayıcı API'si (GitHub/GitLab) ile PR aç/durum çek; CI sonucunu A1 kapısına dahil et.
**Kabul kriteri:** PR ve CI durumu görev kartında görünüyor; CI başarısızsa kapı düşüyor.

### D3 — Olay bağı (en ileri)
**Ne:** Merge'leri Sentry/gözlemlenebilirlik olaylarına bağla — AI kod kalitesinin nihai ölçümü.
**Nasıl:** Merge sonrası ilgili olayları izle; A3 etiketleriyle ilişkilendirip "AI kaynaklı olay" sinyali üret.
**Kabul kriteri:** Merge sonrası artan olaylar ilgili göreve/etiketlere bağlanabiliyor.

---

## Genel kabul kriterleri
- Her özellik ayrı PR; mevcut Aşama 0–6 ve verimlilik katmanı bozulmadan çalışıyor.
- Tüm eşik/politika/model kuralları config'ten yönetiliyor; hiçbir yerde mutlak token hedefi veya kişi-sıralaması yok.
- Kontroller ve koçluk geliştiriciye yardım tonunda; gizlilik korunuyor (prompt içeriği açık onay olmadan loglanmıyor).


# Kovan — düzeltme ve kabul testi promptları

> Tarih: 2026-07-31
> İki ayrı prompt. Birincisi mevcut oturuma verilir (düzeltmeler), ikincisi
> **yeni bir oturumda** koşulur (kabul testi). Aynı ajan ikisini birden yapamaz:
> düzeltmeleri yapan ajan sistemi zaten öğrenmiş olur, kabul testini o koşarsa
> kılavuzun yeterliliği hakkında hiçbir şey kanıtlanmaz.

---

## 1) Düzeltme promptu — mevcut oturuma ver

```
Dokümantasyon yazımını durdur. Önce şu dört kusuru sırayla çöz, sonra
belgeleri güncelle. Her adımın doğrulamasını koşmadan sonrakine geçme.

KURALLAR (hepsi geçerli, istisnasız)
- Veritabanına doğrudan erişme: psql, docker exec, pg istemcisi yok.
  Ürün davranışını yalnız HTTP üzerinden doğrula.
- Token /tmp/kovan-token dosyasında. Her çağrıda oradan oku, asla ekrana
  yazdırma, asla log/komut çıktısına düşürme.
- Testi silerek, skip'leyerek ya da timeout büyüterek "geçirme". Kök nedeni bul.
- Sayfalara ve belgelere her commit'te değişen sayı yazma (test sayısı,
  paket boyutu, satır sayısı). Bunlar DOKUMAN.md'ye ait, anlatı sayfalarına değil.

1 — DÜŞEN TEST
web/src/pages/Duzenle.test.tsx:30 "Katmanlar" başlığını beklerken zaman
aşımına uğruyor; bileşen "Sayfa yükleniyor…" durumunda asılı kalıyor.
Önce kararsız mı kırık mı belirle:
  for i in 1 2 3 4 5; do npx vitest run web/src/pages/Duzenle.test.tsx; done
Kontrol edilecek hipotez: editör Aşama 2'de React.lazy ile ayrı parçaya
bölündü; test dinamik import'u beklemiyorsa Suspense sınırında asılı kalır
ve modül önbelleği durumuna göre kararsız davranır. Doğruysa testin lazy
parçayı beklemesini sağla; değilse gerçek nedeni bul.
Doğrulama: aynı test 5/5 geçiyor, sonra tüm paket iki kez üst üste yeşil.

2 — TOKEN İLE OKUMA (sözleşme şu an yalan söylüyor)
openapi.json ve agent-guide.md şu uçlarda bearerAuth ilan ediyor, ama uçlar
token'ı 401'le reddediyor:
  GET /api/v1/projects/:key/pages
  GET /api/v1/projects/:key/pages/:slug         (?format=md dahil)
  GET /api/v1/projects/:key/search
Bu üçünü `read` kapsamlı token'a aç. Makine erişim kuralı /entries ile aynı
olsun: proje eşleşmesi + kapsam kontrolü (guards.ts içindeki mevcut yol).
İki sınır:
  - Token okuması YAYINDAKİ sürümü döndürsün, taslakları değil. Ajan yarım
    kalmış taslağı gerçek sanmamalı.
  - Yalnız bu üç uç açılsın. /revisions, /diff ve yönetim uçları token'a
    kapalı kalsın — yüzeyi kılavuzun ihtiyacı kadar tut.
Doğrulama: read kapsamlı token ile üç uç da 200; write:entries kapsamlı
token ile üçü de 403; token'sız 401.

3 — SAPMA TESTİNE KİMLİK BOYUTU
Mevcut docs testi "belgedeki her yol sunucuda kayıtlı mı" diye bakıyor —
bugünkü kusur tam buradan kaçtı: yol kayıtlıydı, ama ilan edilen kimlikle
erişilemiyordu. Testi genişlet: openapi.json'da bearerAuth ilan eden HER
yol+yöntem için, doğru kapsamlı bir token ile istek atıldığında 401
DÖNMEMELİ. Bu kontrol otomatik olsun, elle liste tutma.

4 — /entries ORAN SINIRI
POST /api/v1/projects/:key/entries üzerinde oran sınırı yok. Döngüye giren
bir post-merge hook'u ya da yeniden deneme sarmalına girmiş bir kuyruk o ucu
dövebilir; ON CONFLICT DO NOTHING veriyi korur, veritabanını korumaz.
Token başına makul bir sınır koy (öneri: dakikada 60), aşımda 429 + retry-after.
Doğrulama: sınırın aşıldığı senaryo için test.

5 — BELGELERİ GERÇEKLE UYUMLA
- TALIMAT-portal.md §8: "token ile read kapsamı, ajanlar için okuma uçları"
  maddesini Aşama 5'ten çıkar, Aşama 3'e taşı (artık orada uygulandı).
- TALIMAT-portal.md §8 Aşama 3 çıkış ölçütüne şunu ekle: "kabul testi geçiyor
  — ajana yalnız agent-guide.md adresi + token verildiğinde projeyi
  dokümante edebiliyor."
- TALIMAT-portal.md §5.4: agent-guide.md satırı "kimlik istemez" diyor ama
  uygulama kimlik istiyor. Uygulama doğru (§5.5: kimliksiz tek uç /health);
  talimat satırını düzelt.
- DOKUMAN.md Aşama 3 bölümüne "Sonradan bulunan kusur" başlığı aç ve şunu
  yaz: yayımlanan sözleşme uygulamanın önündeydi — openapi.json ve kılavuz
  /pages, /pages/:slug ve /search uçlarında bearerAuth ilan ediyordu, oysa
  token ile okuma Aşama 5'e planlanmıştı. Kabul testi bunu yakaladı.
  Düzeltme: uçlar read kapsamına açıldı + sapma testine kimlik boyutu eklendi.

Bitirdiğinde: npm run lint, npm run typecheck ve npm test temiz olmalı.
Sonuçları özetle; hiçbir sayfa revizyonu gönderme — dokümantasyon koşusu
ayrı ve temiz bir oturumda yapılacak.
```

---

## 2) Kabul testi promptu — **yeni** oturumda, dokümante edilecek deponun içinde

```
Bu depodaki projeyi Kovan doküman portalına dokümante et.

Kılavuz: http://localhost:3000/api/v1/agent-guide.md
Token: /tmp/kovan-token dosyasında — oradan oku, ekrana yazdırma.

Sana başka hiçbir bilgi vermiyorum; kılavuzdan ilerle.
Veritabanına, psql'e, docker exec'e dokunma — yalnız HTTP.
Doğrulayamadığın hiçbir şeyi yazma; kaynak gösteremediğin başlığı "?"
bırak ve nedenini belirt.

Bittiğinde şunu raporla: kılavuzun eksik kaldığı, tahmin etmek zorunda
kaldığın ya da kılavuz dışına çıkmak zorunda kaldığın her nokta.
```

### Bu testin çıktısı sayfalar değil

Asıl çıktı son paragraftaki **liste**:

- **Liste boşsa** — sözleşme kendi kendine yeterli. Ekip liderinin
  "Swarmist olmadan da çalışır mı" sorusunun kanıtı elinde.
- **Liste doluysa** — her madde `agent-guide.md`'ye eklenecek bir eksik.
  Kılavuzu güncelle, testi baştan koş.

---

## Hazırlık: token nasıl üretilir

Tarayıcıdan: Kovan → proje → Ayarlar → Token'lar → üret, kapsam **`read` +
`write:pages`**. Ham değer bir kez görünür.

Terminalden:

```bash
# 1) giriş — çerezi dosyaya kaydet ('Origin' başlığı zorunlu, CSRF kontrolü var)
curl -s -c /tmp/kovan.cookie -X POST http://localhost:3000/api/v1/auth/login \
  -H 'content-type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"email":"...","password":"..."}'

# 2) token üret
curl -s -b /tmp/kovan.cookie -X POST http://localhost:3000/api/v1/projects/KOVAN/tokens \
  -H 'content-type: application/json' \
  -H 'Origin: http://localhost:3000' \
  -d '{"name":"claude-cli","scopes":["read","write:pages"]}'
```

Token'ı ajanın okuyabileceği bir dosyaya yaz — `export` işe yaramaz, ajanın
her Bash çağrısı yeni kabuk açar:

```bash
printf 'pk_...' > /tmp/kovan-token && chmod 600 /tmp/kovan-token
```

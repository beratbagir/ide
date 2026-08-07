# Talimat: "Proje Merkezi" Özelliği — Envanter (Faz 0, kod yazma)

## Bağlam
Agent Workspace (bu Electron uygulaması), Claude Code panellerini ve swarm'ı
yöneten bir arayüz. Şu an her görev/panel için kullanıcı elle md dosyaları
hazırlayıp ("b6-talimat.md" gibi) panele "şunu oku" diyor. Bu manuel süreç
kaldırılacak.

**Hedef (ileride, bu talimatta DEĞİL):** Yeni, AYRI bir ekran — "Proje Merkezi."
Swarm/panel ekranlarına dokunulmayacak, onlarla karışmayacak, ayrı bir sekme/görünüm
olacak. Bu ekranda üç bölüm olacak:

1. **Kurallar** — projeye özel, sabit, her yeni panel/swarm görevine OTOMATİK miras
   kalan ilkeler (örnek: "şu klasöre yazma", "şu doğrulama zorunlu", "otorite belge
   şurası"). Kullanıcı elle girebilir VEYA "AI'dan öner" diyebilir — AI proje
   kaynağını tarayıp taslak kural listesi çıkarır, kullanıcı onaylar/düzenler/reddeder,
   ONAYLANAN kural kaydedilir (AI önerisi asla otomatik uygulanmaz, insan onayı şart).

2. **Karar Günlüğü** — kronolojik, kanıtlı kararlar listesi (örnek: "X kararı → Y,
   çünkü Z kanıtlandı [kaynak/tarih]"). Elle eklenebilir VEYA bir panel/swarm görevi
   bittiğinde AI otomatik bir karar taslağı önerebilir, kullanıcı onaylar. Kararlar
   SİLİNMEZ, güncellenirse eski hali de görünür kalır (versiyon geçmişi).

3. **Üretilen Belgeler** — panel/swarm görevlerinin çıktısı olan raporlar (örnek:
   golden-master sonuçları, tip fark matrisi). Kategorize, aranabilir, panel içinden
   AI'a "şunu üret" denip buraya kaydedilebilir olacak.

**Otomatik bağlam enjeksiyonu:** Yeni bir panel açıldığında ya da swarm görevi
oluşturulduğunda, Kurallar + ilgili Kararlar + ilgili Belgeler OTOMATİK olarak o
görevin başlangıç bağlamına eklenecek — kullanıcı ayrıca "şu md'yi oku" demeyecek.

---

## BU TALİMATTA YAPILACAK: yalnız envanter, KOD YAZMA

Mevcut kod tabanını incele ve raporla (docs/proje-merkezi-envanter.md):

### 1. Görev/panel oluşturma akışı
- "Yeni görev" / "panel aç" dediğimizde hangi dosya(lar) devreye giriyor?
- Panele giden başlangıç promptu/bağlamı nerede oluşturuluyor (hangi fonksiyon/dosya)?
- Bu noktaya ek metin/bağlam enjekte etmenin en az müdahaleli yolu ne olurdu?

### 2. Swarm/coordinator akışı
- Coordinator'a giden bağlam nerede oluşturuluyor?
- Aynı enjeksiyon noktası swarm için de kullanılabilir mi, yoksa ayrı mı?

### 3. Veri katmanı
- Görevler/panolar/kararlar şu an nerede saklanıyor (dosya, local DB, başka)?
- Yeni bir "proje seviyesi" veri yapısı (kurallar, kararlar, belgeler) eklemek için
  en uygun yer/format ne olur? (Mevcut yapıyla tutarlı olsun.)

### 4. Ekran/navigasyon yapısı
- Yeni bir sekme/ekran eklemek için mevcut routing/navigasyon nasıl çalışıyor?
- Swarm panosunun UI bileşenleri nerede — yeni ekranın buna görsel olarak
  tutarlı (aynı stil) olması için hangi bileşenler tekrar kullanılabilir?

### 5. AI çağrısı altyapısı
- Panel/swarm dışında, tek seferlik bir "AI'dan analiz/öneri al" çağrısı yapmanın
  (örn. "kurallarımı öner") mevcut altyapıda bir karşılığı var mı, yoksa yeni mi
  kurulacak?

## KURALLAR
- Hiçbir dosyayı değiştirme, yalnız oku ve raporla.
- Emin olmadığın yerleri "belirsiz, kod okuyarak netleştirilmeli" diye işaretle.
- Mevcut swarm/panel mekanizmasının NASIL çalıştığını bozmadan nereye
  dokunacağımızı bulmak amacı — mimariyi yeniden tasarlama önerisi getirme,
  yalnız envanter çıkar.

## BİTTİ TANIMI
docs/proje-merkezi-envanter.md yazıldı; yukarıdaki 5 sorunun her biri gerçek dosya
adları ve kod referanslarıyla cevaplanmış; hiçbir kod değişmedi.

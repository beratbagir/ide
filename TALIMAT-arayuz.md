# Talimat: Arayüz Yeniden Tasarımı — "Sıkışıklığı Gider"

> Bunu Claude Code'a ver. **Yalnızca sunum/yerleşim** değişikliği — hiçbir işlevi
> kaldırma, sadece daha az şeyi aynı anda göster ve nefes alanı ver. Mevcut temalar
> (Mocha/Latte/Nord) ve işlevler korunur.

---

## Teşhis (mevcut ekrandan)

Ekran "sıkışık" çünkü:
1. **Sol kenar çubuğu aşırı yüklü.** Proje listesi + tam dosya ağacı (~20 satır) + Politika + Prompt kütüphanesi + Git + Worktree — hepsi tek dar sütunda, hepsi aynı anda açık. Katlanma yok, hiyerarşi yok.
2. **İki üst bar üst üste.** Ana araç çubuğu + altında breadcrumb/alan satırı; sağ üst köşe kontrol yığını (yol + tema + +Panel).
3. **Panel ızgarası asimetrik.** 3 panel 2+1 diziliyor, sağ altta koca boş alan kalıyor.
4. **Nefes alanı yok.** Küçük font, sıkı satır aralığı, minimum iç boşluk, kenara yapışık içerik.
5. **Tekrar.** Çalışma dizini yolu hem üst barda hem her panel başlığında; "kombin" beş ayrı yerde.
6. **Düz hiyerarşi.** İkincil bölümler (politika/prompt/git/worktree) dosya ağacıyla eşit görsel ağırlıkta, oysa nadiren kullanılıyorlar.

---

## Tasarım ilkeleri

- **Bir birincil odak: terminal ızgarası.** Kenar çubuğu ve üst bar ona hizmet eder, onunla yarışmaz.
- **Aşamalı gösterim (progressive disclosure).** İkincil her şey varsayılanda katlı; istenince açılır.
- **Nefes alanı.** Tutarlı boşluk ölçeği (4 / 8 / 12 / 16 / 24 px). Kenara yapışıklık yok.
- **Tek doğruluk kaynağı.** Her bilgi ekranda bir kez. Yol tekrarını kaldır.
- **Yoğunluğu azalt, kontrastı artır.** Az öğe, net katmanlar; her şeyi büyütmek değil, gereksizi çıkarmak.

---

## Somut değişiklikler

### 1) Üst bar — iki satırı teke indir
Tek satır:
- **Sol:** logo + proje/alan breadcrumb (`kombin › role ve permission`). Alan sekmelerini buraya al.
- **Orta:** ana sekmeler (Terminaller / Pano / Swarm / Editör / Verimlilik).
- **Sağ:** tema seçici + **+Panel**. Nadir kontroller (klasör aç, kapat) bir **…** menüsüne.
- **Çalışma dizini yolunu üst bardan kaldır** — panel başlığında zaten var (ya da tersi; ikisinde birden olmasın).

### 2) Sol kenar çubuğu — katlanabilir ve gizlenebilir
- Bölümleri **accordion** yap. Varsayılan durum:
  - **DOSYALAR** — açık (birincil).
  - **POLİTİKA / PROMPT / GİT / WORKTREE** — katlı başlıklar; tıklayınca açılır.
- Böylece varsayılanda kenar çubuğu = başlık + dosya ağacı; gerisi tek satırlık başlıklar.
- **`≡` ile kenar çubuğunu tamamen gizle/göster** (zaten hamburger var) — gizlenince terminal ızgarası tüm genişliği alır ("odak modu").
- Dosya ağacına: satır yüksekliğini artır, ikon + hafif girinti, `node_modules` gibi gürültüyü varsayılan katla.
- Küçük sayaç rozetlerini (3, 3) soluklaştır; birincil metinle yarışmasın.

### 3) Panel ızgarası — simetri + nefes
- Panel sayısına göre **otomatik simetrik** düzen: 1 → tam; 2 → yan yana; 3 → üç eşit sütun **veya** 2+1 ama alttaki tam genişlik; 4 → 2×2. **Sağ altta koca boşluk bırakma.**
- Boş kalan ızgara hücresini düşük-vurgulu bir **"+ yeni panel"** davetine çevir (boşluk israf değil, aksiyon olur).
- Panel başlığını sadeleştir: uzun yolu kısalt → `…/kombin`; tam yol tooltip'te. Sadece panel adı + küçük klasör rozeti.
- Paneller arası boşluğu (gutter ~8–12 px) ve panel içi padding'i artır. Terminal fontunu 1 puan büyüt / satır aralığını hafif aç.

### 4) Katmanlar ve kontrast (tema içinde)
- Kenar çubuğu ile terminal alanı arasına hafif **yüzey farkı** koy (surface-1 vs surface-2) ki bölgeler ayrışsın — şu an her yer aynı düzlemde.
- Aktif sekme ve odaklı panel için **net vurgu** (belirgin ama tek renk).
- Bölüm başlıklarını (PROJELER, DOSYALAR…) küçük, soluk, harf aralıklı yap; içerikten görsel olarak ayrılsın.

---

## Hedef yerleşim (kabaca)

Önce (sıkışık):
```
[≡ ⚡AW][Terminaller][Pano][Swarm][Editör][Verimlilik][kombin▾][+][×][📁 Users/berat/Desktop/kombin/]  [Mocha▾][+Panel]
[KOMBİN › ][role ve permission 3][+ Alan]
┌───────────────┬───────────────────────────────────┐
│ PROJELER·1    │ Panel8 …/kombin        ✦Claude ×  │
│ DOSYALAR(20)  │ Panel13 …               [yan yana]│
│ POLİTİKA      ├───────────────────────────────────┤
│ PROMPT        │ Panel15 …          [KOCA BOŞLUK]  │
│ GİT/WORKTREE  │                                   │
└───────────────┴───────────────────────────────────┘
```

Sonra (nefes alan):
```
[≡] ⚡ kombin › role ve permission     Terminaller  Pano  Swarm  Editör  Verimlilik      Mocha▾  + Panel
┌──────────────┬────────────────────────────────────────────┐
│ 📁 DOSYALAR   │  ┌─ …/kombin ✦ × ─┐  ┌─ …/kombin ✦ × ─┐   │
│  ▸ app        │  │    panel 8      │  │    panel 13     │   │
│  ▸ components │  │                 │  │                 │   │
│  ▸ lib …      │  └─────────────────┘  └─────────────────┘   │
│               │  ┌─ …/kombin ✦ × ─┐  ┌─────────────────┐   │
│ ▸ POLİTİKA    │  │    panel 15     │  │   + yeni panel  │   │
│ ▸ PROMPT      │  │                 │  │                 │   │
│ ▸ GİT         │  └─────────────────┘  └─────────────────┘   │
│ ▸ WORKTREE    │                                            │
└──────────────┴────────────────────────────────────────────┘
   (katlı)            (simetrik 2×2 · boşluk aksiyona döndü)
```

---

## Kabul kriterleri
- Üst bar **tek satır**; çalışma dizini yolu ekranda **bir kez**.
- Sol kenar çubuğu varsayılanda **yalnızca DOSYALAR açık**; politika/prompt/git/worktree **katlı**.
- `≡` kenar çubuğunu **tamamen gizleyip** terminal ızgarasını tam genişliğe açabiliyor.
- 3 panel **simetrik** yerleşiyor; sağ altta koca boşluk yok, boş hücre "+ yeni panel" oluyor.
- Panel başlıklarında uzun yol kısaltılmış (tam yol tooltip'te).
- Gözle görülür **iç boşluk** var; hiçbir yerde kenara yapışıklık yok.
- Tüm mevcut işlevler ve temalar aynen çalışıyor — yalnızca yerleşim/yoğunluk değişti.
```

*Not: Bu bir sadeleştirme; her yeni bölüm eklendiğinde varsayılanı "katlı" tut ki
kenar çubuğu bir daha şişmesin.*

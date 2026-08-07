# TALİMAT — Kovan: Proje Doküman Portalı

> Tarih: 2026-07-29
> Bu dosya **yeni bir repoda** başlanacak projenin tam talimatıdır. Yeni repo köküne
> `TALIMAT-portal.md` olarak kopyala; ilerledikçe tamamlananlar o reponun
> `DOKUMAN.md`'sine "Aşama N ✅" olarak işlenir (Swarmist'teki akışın aynısı).
> Dayanak: `ANALIZ-dokumantasyon-katmani.md`.
> Çalışma adı: **Kovan** (önceki analizdeki "Hive" ile aynı ürün — iskelet ortak,
> ilk modül Dökümanlar, iş takibi ileride ikinci modül).

---

## 0. Tek cümlelik özet

Şirket içi, self-hosted bir web uygulaması: her projenin **ne olduğu/ne işe yaradığı**
tarayıcıdan okunur ve düzenlenir; **AI'ın yaptığı geliştirmeler** portalın açık API'si
üzerinden yazılır, sürüm sürüm izlenir.

Yazan taraf bir araca kilitli değildir: Swarmist, `kovan` CLI + git hook, claude-cli'dan
çalışan bir ajan ya da CI — hepsi aynı API'yi kullanır. **Portalı entegre etmek için
gereken tek şey `/docs/api` ve `/api/v1/agent-guide.md`'dir** (bkz. §5.4–5.6).

**Kim kullanır:** Mühendis, ürün, QA, yönetim, yeni gelen. Kurulum gerektirmez.

---

## 1. Temel kararlar (bunlardan sapma)

| Karar | Neden |
|---|---|
| **Web uygulaması**, masaüstü değil | Dokümanın asıl değeri kodu açmayan insanlar için; kurulum engel olur |
| **Doğruluk kaynağı portalın veritabanı** | İnsan tarayıcıdan yazacak; git'i tek kaynak yapmak bunu imkânsızlaştırır |
| **Yazan istemci değiştirilebilir** | Portal hiçbir araca bağımlı olmamalı. Swarmist bir istemcidir (zengin alanlar taşır), zorunluluk değil; `kovan` CLI + git hook aynı işi Swarmist'siz yapar. **Kabul testi:** bir ajana yalnızca `agent-guide.md` adresi + token ver — dokümante edebilmeli |
| **Sözleşme yayımlanır** | API dökümanı talimatın içinde kalmaz; portal `openapi.json` + `/docs/api` + `agent-guide.md` olarak servis eder — böylece entegrasyon için kaynak koda bakmak gerekmez |
| **Yazma yolu idempotent** | Masaüstü istemci çevrimdışı kalır, tekrar dener; `merge_sha` benzersizliği çift kaydı imkânsız kılar |
| **İskelet ortak** (kullanıcı, proje, yetki, token, denetim) | İş takibi modülü ileride aynı sunucuya girecek |
| **Native derleme yok** | `npm install` sonrası derleme adımı olmaz: saf JS bağımlılıklar (`pg`, `node:crypto`). `bcrypt`, `argon2`, `better-sqlite3` **yasak** |
| **İlk günden test + CI** | Şirket verisi taşıyacak; Swarmist'in "0 test" durumu buraya taşınmayacak |
| **Arayüz Türkçe** | Kitle şirket içi; tek dil, çeviri katmanı yok |
| **Bağımlılık cimriliği** | UI kit, ORM, state kütüphanesi yok. Her yeni bağımlılık gerekçe ister |

---

## 2. Teknoloji yığını

| Katman | Seçim | Not |
|---|---|---|
| Çalışma zamanı | **Node.js 20+ / TypeScript 5.7** | ESM |
| HTTP | **Fastify 5** | `@fastify/cookie`, `@fastify/static`, `@fastify/rate-limit` |
| Veritabanı | **PostgreSQL 16** | Sürücü: `pg` (saf JS). ORM yok — SQL dosyaları + ince sorgu katmanı |
| Göç (migration) | Kendi yazdığımız ~60 satırlık koşucu | `db/migrations/NNN-ad.sql`, `schema_migrations` tablosu |
| Parola | `node:crypto` **scrypt** | Native bağımlılık yok |
| Arayüz | **React 18 + TS + Vite**, `react-router` | UI kit yok; CSS değişkenleriyle tek katmanlı tasarım sistemi |
| Editör | **CodeMirror 6** (markdown) | Swarmist'te kullanılıyor — bilgi transferi sıfır maliyet |
| Markdown | `marked` + `dompurify` (`jsdom` ile sunucuda da) | XSS sınırında tek nokta |
| Diff | `diff` (jsdiff) | Revizyon karşılaştırması |
| Arama | Postgres full-text (`tsvector`) | Ek servis yok |
| Test | `node:test` + `fastify.inject` (arka uç), `vitest` + RTL (ön yüz) | |
| CI | GitHub Actions: `lint → typecheck → test` | Kırmızıysa merge yok |
| Dağıtım | `docker compose` (app + postgres) veya systemd + harici Postgres | SPA'yı Fastify statik sunar — tek port |

---

## 3. Repo yapısı

```
kovan/
├── package.json                 # workspaces: server, web
├── docker-compose.yml           # app + postgres
├── .env.example
├── TALIMAT-portal.md            # bu dosya
├── DOKUMAN.md                   # ilerledikçe "Aşama N ✅" olarak işlenir
├── db/
│   ├── migrations/001-iskelet.sql …
│   └── seed.sql                 # geliştirme için örnek veri
├── server/
│   └── src/
│       ├── index.ts             # Fastify kurulumu, eklentiler, hata haritası
│       ├── env.ts               # ortam değişkeni doğrulama (eksikse açılışta ölür)
│       ├── db/
│       │   ├── pool.ts          # pg havuzu
│       │   ├── migrate.ts       # göç koşucusu
│       │   └── queries/         # sorgular alan bazında: pages.ts, entries.ts …
│       ├── auth/
│       │   ├── password.ts      # scrypt hash/verify
│       │   ├── session.ts       # çerez oturumu
│       │   └── token.ts         # makine token'ı: üret, hashle, doğrula, kapsam
│       ├── routes/
│       │   ├── auth.ts  projects.ts  pages.ts  entries.ts
│       │   ├── releases.ts  tokens.ts  search.ts  health.ts
│       ├── domain/
│       │   ├── templates.ts     # yeni proje sayfa şablonları
│       │   ├── markdown.ts      # render + sanitize
│       │   └── release.ts       # sürüm kesme + sürüm notu üretimi
│       └── audit.ts
├── web/
│   └── src/
│       ├── main.tsx  App.tsx  api.ts   # tek yerden fetch sarmalayıcı
│       ├── pages/                      # Giris, Projeler, Proje, Sayfa, Duzenle,
│       │                               # Degisiklikler, Surum, Ayarlar
│       ├── components/                 # Markdown, Editor, DiffView, Timeline, …
│       └── styles.css
└── shared/
    └── types.ts                 # API tipleri — server ve web ortak kullanır
```

`shared/types.ts` tek sözleşme olsun (Swarmist'teki `src/shared/ipc.ts` disiplininin
aynısı): API'nin gövde tipleri burada tanımlanır, iki taraf da buradan alır.

---

## 4. Veri modeli

`db/migrations/001-iskelet.sql` — birebir bu şemayla başla:

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()

-- ── İskelet (iş takibi modülü de bunları kullanacak) ────────────────
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,          -- scrypt: salt:hash (hex)
  role          text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  disabled_at   timestamptz
);

CREATE TABLE sessions (
  id         text PRIMARY KEY,          -- 32 bayt rastgele, çerezde taşınır
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key         text NOT NULL UNIQUE CHECK (key ~ '^[A-Z][A-Z0-9-]{1,15}$'),  -- "SWARMIST"
  name        text NOT NULL,
  summary     text NOT NULL DEFAULT '',   -- kart listesinde görünen tek cümle
  repo_url    text NOT NULL DEFAULT '',
  visibility  text NOT NULL DEFAULT 'internal' CHECK (visibility IN ('internal','private')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);

CREATE TABLE memberships (
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       text NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin','editor','viewer')),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE tokens (                    -- makine erişimi (Swarmist)
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name        text NOT NULL,             -- "berat-laptop"
  hash        text NOT NULL UNIQUE,      -- sha256(token) — ham token saklanmaz
  scopes      text[] NOT NULL DEFAULT '{}',  -- write:entries, write:pages, read
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at  timestamptz
);

CREATE TABLE audit (
  id         bigserial PRIMARY KEY,
  ts         timestamptz NOT NULL DEFAULT now(),
  actor_type text NOT NULL CHECK (actor_type IN ('user','token','system')),
  actor_id   text NOT NULL DEFAULT '',
  action     text NOT NULL,
  detail     jsonb NOT NULL DEFAULT '{}'
);

-- ── Modül 1: Dökümanlar ─────────────────────────────────────────────
CREATE TABLE pages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  slug         text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  title        text NOT NULL,
  kind         text NOT NULL DEFAULT 'sayfa'
               CHECK (kind IN ('genel-bakis','nasil-calisir','mimari','kararlar',
                               'sozluk','kurulum','sayfa')),
  sort         int NOT NULL DEFAULT 100,
  current_revision_id uuid,               -- FK aşağıda (döngüsel)
  source_paths text[] NOT NULL DEFAULT '{}',  -- Aşama 6 bayatlık takibi için
  tsv          tsvector,                  -- arama; yayımda güncellenir
  created_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  UNIQUE (project_id, slug)
);

CREATE TABLE revisions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id        uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  seq            int NOT NULL,            -- sayfa içinde 1,2,3… (görünen sürüm no)
  title          text NOT NULL,
  body           text NOT NULL,           -- markdown
  status         text NOT NULL DEFAULT 'yayin' CHECK (status IN ('taslak','yayin')),
  author_type    text NOT NULL CHECK (author_type IN ('human','ai')),
  author_user_id uuid REFERENCES users(id),
  token_id       uuid REFERENCES tokens(id),
  model          text NOT NULL DEFAULT '',   -- 'sonnet' | 'haiku' | ''
  task_id        text NOT NULL DEFAULT '',
  note           text NOT NULL DEFAULT '',   -- "neden değişti" tek satır
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (page_id, seq)
);
ALTER TABLE pages ADD CONSTRAINT pages_current_rev_fk
  FOREIGN KEY (current_revision_id) REFERENCES revisions(id);

CREATE TABLE releases (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       text NOT NULL,               -- "v1.4"
  notes      text NOT NULL DEFAULT '',    -- üretilen + elle düzenlenen sürüm notu
  cut_at     timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id),
  UNIQUE (project_id, name)
);

CREATE TABLE entries (                    -- ⭐ Swarmist'in yazdığı kayıt
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type          text NOT NULL DEFAULT 'feature'
                CHECK (type IN ('feature','bugfix','refactor','chore')),
  title         text NOT NULL,
  summary       text NOT NULL DEFAULT '',   -- markdown, 1–3 cümle
  task_id       text NOT NULL DEFAULT '',
  branch        text NOT NULL DEFAULT '',
  merge_sha     text NOT NULL,
  files         int  NOT NULL DEFAULT 0,
  insertions    int  NOT NULL DEFAULT 0,
  deletions     int  NOT NULL DEFAULT 0,
  changed_files jsonb NOT NULL DEFAULT '[]',
  model         text NOT NULL DEFAULT '',
  gate_ok       boolean,
  review_notes  text NOT NULL DEFAULT '',
  actor         text NOT NULL DEFAULT '',   -- os kullanıcı adı
  occurred_at   timestamptz NOT NULL,
  release_id    uuid REFERENCES releases(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, merge_sha)           -- ⭐ idempotanlığın tek dayanağı
);

CREATE INDEX entries_project_time ON entries (project_id, occurred_at DESC);
CREATE INDEX entries_release      ON entries (release_id);
CREATE INDEX pages_tsv            ON pages USING gin (tsv);
CREATE INDEX revisions_page_seq   ON revisions (page_id, seq DESC);
```

**Değiştirilemez kural:** `revisions` append-only. Düzenleme = yeni satır. Geri alma =
eski gövdeyle yeni revizyon. Hiçbir revizyon UPDATE/DELETE edilmez.

---

## 5. API sözleşmesi

Taban: `/api/v1/projects/:key/…` · Gövde JSON · Zaman ISO-8601 UTC.

**Kimlik iki yoldan:**
- İnsan → `kovan_session` çerezi (httpOnly, SameSite=Lax, prod'da Secure).
- Makine → `Authorization: Bearer pk_<43 karakter>`.

**Hata gövdesi tek biçim:** `{ "error": "kod", "message": "insan okunur", "fields": {…} }`
Kodlar: `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`,
`422 validation_error`, `429 rate_limited`, `500 internal`.

### 5.1 Değişiklik kaydı — yazan istemcinin tek zorunlu ucu

Swarmist, `kovan` CLI, git hook, CI — hepsi buraya yazar. Zengin alanlar (görev tipi,
model, kalite kapısı) opsiyoneldir; çıplak bir git commit'inden gelen kayıt da geçerlidir.

```http
POST /api/v1/projects/SWARMIST/entries
Authorization: Bearer pk_…            # kapsam: write:entries
Content-Type: application/json

{
  "taskId": "task-2f9c",
  "title": "Doküman portalı yazma API'si",
  "summary": "Merge sonrası kayıtlar portala gönderiliyor. Çevrimdışı kuyruk eklendi.",
  "type": "feature",
  "branch": "task/portal-yazma",
  "mergeSha": "6f3e3970a1c4…",
  "files": 4,
  "insertions": 312,
  "deletions": 18,
  "changedFiles": ["src/main/portal.ts", "src/main/index.ts"],
  "model": "sonnet",
  "gateOk": true,
  "reviewNotes": "Kapı geçti; sahiplik ihlali yok.",
  "actor": "berat",
  "occurredAt": "2026-07-29T09:12:00Z"
}
```

| Yanıt | Anlamı |
|---|---|
| `201 { "id": "…", "url": "https://kovan/…/degisiklikler/…" }` | Yeni kayıt |
| `200 { "id": "…", "url": "…", "duplicate": true }` | Aynı `mergeSha` zaten var — **hata değil**, istemci rahatça yeniden dener |
| `422` | Zorunlu alan eksik (`title`, `mergeSha`, `occurredAt`) |

Zorunlu: `title`, `mergeSha`, `occurredAt`. Diğer her şey opsiyonel — Swarmist'in
elinde olmayan alan kaydı düşürmez. `summary` boşsa arayüz `title`'ı gösterir.

### 5.2 Sayfalar

| Uç | Yetki | Not |
|---|---|---|
| `GET /pages` | okuma | Ağaç: slug, başlık, kind, sort, son güncelleme |
| `GET /pages/:slug` | okuma | `?rev=n` ile eski revizyon; `?format=md\|html` |
| `POST /pages` | editor | `{slug, title, kind, sort}` — boş sayfa |
| `POST /pages/:slug/revisions` | editor **veya** `write:pages` token'ı | `{title, body, note, status, taskId}` → yeni `seq`, `status:'yayin'` ise `current_revision_id` güncellenir + `tsv` yenilenir |
| `GET /pages/:slug/revisions` | okuma | Liste: seq, yazar, tarih, not |
| `GET /pages/:slug/diff?from=3&to=5` | okuma | Satır bazlı diff |
| `DELETE /pages/:slug` | admin | Yumuşak silme (`deleted_at`) |

Token ile gelen revizyon **her zaman** `author_type:'ai'` ve varsayılan
`status:'taslak'` olur — AI yazdığı sayfayı kendi yayımlayamaz. İnsan onaylar.

### 5.3 Değişiklikler, sürümler, arama

| Uç | Not |
|---|---|
| `GET /entries?since=&until=&type=&release=&limit=50&cursor=` | Zaman tüneli, imleçli sayfalama |
| `GET /entries/:id` | Tek kayıt + değişen dosyalar + inceleme notu |
| `POST /releases` | `{name, from?, to?}` → aralıktaki `release_id` boş kayıtlar bu sürüme bağlanır, `notes` otomatik üretilir |
| `GET /releases` · `GET /releases/:name` | Sürüm notu (`?format=md` ile dışa aktarma) |
| `PATCH /releases/:name` | `notes` elle düzenlenir |
| `GET /search?q=` | Sayfa full-text + kayıt başlıkları |

### 5.4 API dökümanı — portal kendi API'sini yayımlar

Sözleşme bu talimatın içinde kalmaz; portal onu **çalışır halde servis eder**. Böylece
Swarmist'i olmayan biri (claude-cli, elle geliştiren, CI) portalı entegre edebilir.

| Uç | Kime | İçerik |
|---|---|---|
| `GET /api/v1/openapi.json` | Makine | OpenAPI 3.1 — tüm uçlar, gövde şemaları, hata kodları. `shared/types.ts`'ten üretilir, elle yazılmaz |
| `GET /docs/api` | İnsan | Tarayıcıda okunur API sayfası (openapi.json'dan render) |
| `GET /api/v1/agent-guide.md` | **AI ajanı** | Aşağıdaki §5.5 direktifi — düz markdown, kimlik istemez |

`agent-guide.md`'yi portalın kendisinin servis etmesi kritik: API değiştiğinde direktif
de aynı anda değişir, kopyalar bayatlamaz. Ajan tek bir `curl` (ya da WebFetch) ile
güncel talimata ulaşır.

### 5.5 Ajan direktifi — tek kanonik metin

Portalın döndürdüğü `agent-guide.md` şu içeriği taşır (aynen bu metin; `{PORTAL_URL}`
ve `{PROJE}` sunucu tarafından doldurulur):

```markdown
# Kovan doküman portalı — ajan talimatı

Bu projenin dokümanı {PORTAL_URL} adresindeki Kovan portalında tutulur.
İnsanlar projeyi oradan öğrenir; sen de oradan okur ve oraya yazarsın.
Proje anahtarı: {PROJE}. Token: KOVAN_TOKEN ortam değişkeni.

## Önce oku
Göreve başlamadan, dokunacağın alanla ilgili sayfayı çek:
  curl -s {PORTAL_URL}/api/v1/projects/{PROJE}/pages/mimari?format=md
Sayfa listesi: GET .../pages   ·   Arama: GET .../search?q=...
Kodu grep'lemeden önce buraya bak; mimariyi ve kararları oradan öğren.

## Değişikliğini yaz (merge sonrası, zorunlu)
  curl -s -X POST {PORTAL_URL}/api/v1/projects/{PROJE}/entries \
    -H "Authorization: Bearer $KOVAN_TOKEN" -H "content-type: application/json" \
    -d '{"title":"...","summary":"1-3 cümle, teknik olmayan okuyucu için",
         "type":"feature|bugfix|refactor|chore","mergeSha":"<sha>",
         "branch":"<dal>","files":N,"insertions":N,"deletions":N,
         "occurredAt":"<ISO-8601>"}'
Zorunlu alanlar: title, mergeSha, occurredAt. Aynı mergeSha ikinci kez
gönderilirse 200 + duplicate döner — bu hata değildir, güvenle tekrar dene.

## Sayfa güncelle (yalnızca gerektiğinde)
Değişiklik bir sayfayı yanlışladıysa taslak revizyon gönder:
  POST .../pages/<slug>/revisions
  {"title":"...","body":"<markdown>","note":"neden değişti","status":"taslak"}

## Kurallar
1. Yazdığın sayfayı YAYIMLAMA — her zaman status:"taslak". Onay insanındır.
2. Diff'te olmayan hiçbir şeyi iddia etme. Kaynak gösteremiyorsan yazma.
3. Kod içeriği, prompt metni, sır gönderme. Başlık/özet/istatistik yeterli.
4. Portal erişilemezse işini durdurma — bunu bildir ve devam et.
5. Tam sözleşme: {PORTAL_URL}/api/v1/openapi.json
```

### 5.6 `kovan init` — direktifi projeye kurar

CLI'ın (bkz. §8 Aşama 3.5) `init` komutu, direktifi ajanın **kendiliğinden okuyacağı**
üç yere yazar; kimse prompt yapıştırmak zorunda kalmaz:

| Hedef | Kim okur | Ne yazılır |
|---|---|---|
| `CLAUDE.md` (proje kökü) | **claude-cli** — otomatik yükler | `<!-- kovan:start -->` … `<!-- kovan:end -->` arasında kısa blok + `agent-guide.md` bağlantısı |
| `.mcp.json` | Claude Code MCP istemcisi | `kovan` sunucusu (Aşama 5) — tipli araçlar, prose gerekmez |
| `.workspace/prompts/kovan.md` | **Swarmist** prompt kütüphanesi | Tam direktif metni, tek tıkla panele |

İşaretli blok sayesinde `kovan init` tekrar çalıştırıldığında yalnızca kendi bloğunu
günceller — `CLAUDE.md`'nin geri kalanına dokunmaz.

**Sonuç:** claude-cli'dan geliştiren biri `kovan init` çalıştırır; `CLAUDE.md`'ye giren
blok sayesinde ajan portalı zaten bilir, `agent-guide.md`'yi çekip dokümante eder.
Swarmist gerekmez.

### 5.7 Yönetim

`POST /api/v1/auth/login` · `POST /api/v1/auth/logout` · `GET /api/v1/auth/me`
`GET|POST /api/v1/projects` · `PATCH /api/v1/projects/:key`
`GET|POST /api/v1/projects/:key/members`
`POST /api/v1/projects/:key/tokens` → **ham token yalnızca bu yanıtta bir kez döner**
`DELETE /api/v1/projects/:key/tokens/:id` (iptal)
`GET /health` (kimliksiz; DB ping)

### 5.8 Güvenlik kuralları (pazarlık yok)

- Token: `pk_` + 32 bayt base64url. DB'de yalnız `sha256` özeti. Karşılaştırma
  `crypto.timingSafeEqual`. Her kullanımda `last_used_at` güncellenir.
- Parola: `scrypt` (N=16384, r=8, p=1), salt 16 bayt, `salt:hash` hex.
- Giriş ucunda oran sınırı: IP başına 10 deneme / 15 dk.
- Gövde boyutu: 1 MB (sayfa gövdesi 256 KB'ı aşamaz → `422`).
- Markdown render'ı **sunucuda** sanitize edilir (`dompurify` + `jsdom`); ham HTML
  ve `javascript:` bağlantıları düşer.
- Çerezle yapılan mutasyonlarda `Origin` kontrolü (basit CSRF savunması). Bearer
  token'lı isteklerde gerekmez.
- Her mutasyon `audit` tablosuna yazılır: kim (kullanıcı/token), ne, hangi proje.
- Token kapsamları dar: Swarmist'e sadece `write:entries` verilir. Sayfa yazma
  ayrı token ister.

---

## 6. İçerik kuralları

### 6.1 Yeni proje şablonu (`domain/templates.ts`)

Proje açılınca **6 sayfa otomatik** oluşur; her biri boş değil, **soru içeren
iskeletle** gelir. Boş wiki en büyük başarısızlık nedenidir.

| slug | kind | Başlık | İçerik iskeleti |
|---|---|---|---|
| `genel-bakis` | genel-bakis | Genel Bakış | Tek paragraf özet · Hangi problemi çözüyor · Kim kullanıyor · Şu anki durum · İlgili kişiler |
| `nasil-calisir` | nasil-calisir | Nasıl Çalışır | Ana akış · Ekranlar/komutlar · Tipik kullanım senaryosu |
| `mimari` | mimari | Mimari | Katmanlar · Bağımlılıklar · Teknoloji seçimleri · Dış servisler |
| `kararlar` | kararlar | Kararlar | Tarih · Karar · Gerekçe · Ödün (tablo) |
| `sozluk` | sozluk | Sözlük | Terim · Anlamı |
| `kurulum` | kurulum | Kurulum ve Çalıştırma | Gereksinimler · Adımlar · Ortam değişkenleri |

Proje ana sayfası, `genel-bakis` hâlâ şablon hâlindeyse **"Bu proje henüz
anlatılmamış"** uyarısı gösterir. Bu uyarı özellik değil, zorlayıcıdır.

### 6.2 Sürüm notu üretimi (`domain/release.ts`)

`POST /releases` çağrılınca: aralıktaki `release_id IS NULL` kayıtlar bulunur, tipe
göre gruplanır, markdown üretilir:

```markdown
## v1.4 — 29 Tem 2026
23 değişiklik · 7 görev · kalite kapısı %94

### ✨ Özellikler
- **Doküman portalı yazma API'si** — merge sonrası kayıtlar portala gönderiliyor.
  `task-2f9c` · `6f3e397` · 4 dosya · +312/−18 · sonnet · ✅

### 🐞 Düzeltmeler
…
```

Üretilen metin `notes` alanına yazılır ve **elle düzenlenebilir** — otomasyon
başlangıç noktasıdır, son söz insanındır.

---

## 7. Ekranlar

| Ekran | İçerik |
|---|---|
| **Giriş** | E-posta + parola. (OAuth Aşama 6.) |
| **Projeler** | Kart listesi: ad, `summary`, son değişiklik zamanı, 30 günlük AI kayıt sayısı |
| **Proje ana sayfası** | Solda sayfa ağacı · ortada `genel-bakis` · sağda "son 10 değişiklik" + üyeler. Yeni gelenin ilk gördüğü ekran |
| **Sayfa** | Render + içindekiler · üstte: son güncelleyen, revizyon no, "Düzenle", "Geçmiş" |
| **Düzenle** | CodeMirror markdown + canlı önizleme (yan yana) · zorunlu "neden değişti" notu · Kaydet = yeni revizyon |
| **Geçmiş** | Revizyon listesi (yazar rozeti: 👤 insan / 🤖 model adı) · iki revizyon seç → diff |
| **Değişiklikler** | Zaman tüneli; filtre: tip · kişi · model · yalnızca AI · sürüm. Satır tıklanınca detay çekmecesi (görev, dosyalar, kapı, inceleme notu) |
| **Sürüm** | v1.4 sayfası · dışa aktar (markdown / yazdır-PDF) |
| **Ayarlar** | Üyeler + roller · token üret/iptal (ham token bir kez gösterilir, kopyala düğmesi) · proje bilgileri |

Görsel dil: Swarmist'in "krom sessiz, içerik yüksek sesli" ilkesi. Renk yalnızca
durum taşır (taslak, bayat, kapı düştü). CSS değişkenleriyle tek katman —
`--sp-*`, `--r-*`, `--shadow-*`.

---

## 8. Aşamalar

Her aşama çalışır bir sürüm bırakır ve `DOKUMAN.md`'ye işlenir.
**Aşama 0'dan itibaren her PR'da test + CI zorunlu.**

### Aşama 0 — İskelet
Repo, workspaces, TypeScript, ESLint/Prettier, Fastify açılışı, `pg` havuzu, göç
koşucusu, `001-iskelet.sql`, `/health`, `docker-compose.yml`, GitHub Actions
(`lint → typecheck → test`), `.env.example`.
**Çıkış:** `docker compose up` → `/health` 200 döner; CI yeşil.

### Aşama 1 — Kimlik ve projeler
`users/sessions/projects/memberships`, scrypt parola, çerez oturumu, oran sınırı,
`Origin` kontrolü, rol kontrolü ara katmanı, ilk admin'i oluşturan `npm run
create-admin` betiği, audit yazımı. Web: giriş ekranı, projeler listesi, proje
oluşturma, üye yönetimi.
**Çıkış:** İki kullanıcı, iki proje, farklı rollerle giriş yapıp doğru yetkiyi görüyor.

### Aşama 2 — Sayfalar ve revizyonlar
`pages/revisions`, şablon tohumlama, sayfa CRUD, revizyon oluşturma, diff, arama
(`tsvector`), sunucuda sanitize edilen markdown. Web: sayfa ağacı, render, CodeMirror
editör + önizleme, geçmiş + diff, arama kutusu.
**Çıkış:** **Swarmist projesi Kovan'da anlatılmış durumda** — yeni bir kişi
`genel-bakis`'ı okuyup projenin ne olduğunu anlıyor. (Bu aşamanın gerçek testi budur.)

### Aşama 3 — Token + yazma API + değişiklik akışı
`tokens` (üret/iptal/kapsam), `POST /entries` (idempotent), `GET /entries` (imleçli),
kayıt detayı, audit. Web: Değişiklikler zaman tüneli + filtreler + detay çekmecesi,
Ayarlar'da token ekranı.
Ayrıca **API dökümanı yayımlanır**: `GET /api/v1/openapi.json` (şemadan üretilir),
`GET /docs/api` (insan sayfası), `GET /api/v1/agent-guide.md` (§5.5 direktifi).
**Çıkış:** `curl` ile gönderilen kayıt 2 saniye içinde arayüzde; aynı `mergeSha`
ikinci kez gönderilince `200 duplicate` ve tek satır; **portalı hiç görmemiş biri
yalnızca `/docs/api`'ye bakarak entegrasyonu yazabiliyor.** Bu aşama bitince Swarmist
tarafı başlayabilir (bkz. `TALIMAT-swarmist-portal-entegrasyonu.md`).

### Aşama 3.5 — `kovan` CLI + git hook (Swarmist'siz yol)
Portalın Swarmist'e bağımlı olmadığı nokta burası. Küçük bir CLI (~150 satır):
`kovan init` (§5.6 — `CLAUDE.md` bloğu + `.mcp.json` + prompt dosyası),
`kovan sync` (son senkron sha'dan beri gelen merge commit'lerini bulur, her biri için
yerel `claude -p --model haiku` ile özet üretir, `POST /entries` eder),
`kovan hook install` (`post-merge` git hook'u kurar — graphify'daki desenin aynısı).
**Çıkış:** Swarmist kurulu olmayan bir makinede, terminalden yapılan bir merge
portalda kendiliğinden beliriyor. `mergeSha` benzersizliği sayesinde Swarmist ve hook
aynı anda çalışsa bile tek kayıt oluşuyor.

> Not: CI'da (GitHub Actions) `claude` oturumu yoktur — orada `kovan sync --no-summary`
> kullanılır (başlık commit mesajından gelir). Sunucuda özet üretmek API anahtarı
> gerektirir; bkz. §12.

### Aşama 4 — Sürümler
`releases`, sürüm kesme, otomatik sürüm notu üretimi, elle düzenleme, dışa aktarma.
**Çıkış:** "v1.4'te AI ne geliştirdi" tek ekranda; markdown olarak dışa aktarılıp
paylaşılabiliyor.

### Aşama 5 — AI okuması
Token ile `read` kapsamı, ajanlar için okuma uçları (`GET /pages/:slug?format=md`,
`GET /search`), ayrı küçük paket: **`kovan-mcp`** — bu uçları saran stdio MCP sunucusu
(`kovan_get_page`, `kovan_search`, `kovan_recent_changes`). Proje `.mcp.json`'ına
eklenir.
**Çıkış:** Claude Code ajanı, depoyu grep'lemeden portaldan proje bağlamını çekiyor.

### Aşama 6 — Olgunlaştırma
Bayatlık takibi (`source_paths` ↔ Swarmist'in bildirdiği `changedFiles` eşleşmesi →
"güncellenmeli" rozeti), sayfa yorumları, Slack/Teams bildirimi, dosya eki,
Google OAuth, iş takibi modülü için yer açma.
**Çıkış:** —

**Faz 0–3 minimum anlamlı üründür.** Aşama 2 biter bitmez pilotu başlat: tek proje
(Swarmist), 3–5 kişi, iki hafta. Benimsenmezse 4'e geçme, önce nedenini bul.

---

## 9. Çalıştırma

```bash
cp .env.example .env      # DATABASE_URL, SESSION_SECRET, APP_URL, PORT
docker compose up -d db   # sadece Postgres
npm install               # derleme adımı yok
npm run migrate           # göçler
npm run create-admin      # ilk yönetici (e-posta + parola sorar)
npm run dev               # server :3000 + web :5173 (proxy)
npm run build && npm start # üretim: SPA'yı Fastify sunar, tek port
npm test                  # node:test + vitest
```

`.env.example`:
```
PORT=3000
APP_URL=http://localhost:3000
DATABASE_URL=postgres://kovan:kovan@localhost:5432/kovan
SESSION_SECRET=            # 32+ bayt rastgele; boşsa uygulama açılmaz
SESSION_TTL_DAYS=30
NODE_ENV=development
```

---

## 10. Kalite kuralları

- **Test zorunlu:** her API ucu için en az mutlu yol + yetki reddi + doğrulama hatası.
  `POST /entries` için ayrıca **idempotanlık testi** (aynı `mergeSha` iki kez → tek satır).
- **Göçler geri alınamaz varsayılır:** veri kaybettiren göç yazma; kolon silmek
  yerine kullanımdan kaldır.
- **SQL doğrudan `pg` ile, her zaman parametreli** (`$1`) — dize birleştirme yasak.
- **`shared/types.ts` sözleşmedir:** API gövdesi değişiyorsa önce burada değişir.
- **Sızıntı yok:** hata gövdesinde stack trace, SQL, dosya yolu dönmez (`500` genel
  mesaj; ayrıntı sunucu logunda).
- **Yedek:** günlük `pg_dump`, 7 gün saklama — Aşama 1 biterken kur, sonraya bırakma.

---

## 11. Kapsam dışı (donmuş — Aşama 6 sonrasına kadar açılmaz)

WYSIWYG editör · gerçek zamanlı ortak düzenleme · çoklu dil · sayfa bazlı izin matrisi ·
mention/bildirim akışı · mobil uygulama · tema seçici · grafik/diyagram editörü ·
Jira içe aktarma · SSO/SAML.

Bu liste, "Confluence yazmaya kalkma" güvenliğidir. Yeni fikir çıkarsa buraya eklenir,
koda değil.

---

## 12. Claude API gerekir mi? — Hayır, ve sınır burası

**Kovan sunucusunda hiçbir zaman API anahtarı bulunmaz.** Portal düz bir CRUD
uygulamasıdır; Faz 1–4'te tek bir model çağrısı yoktur. Faz 5'teki MCP sunucusu da
yalnızca portalın `GET` uçlarını sarar — model çağrısını yapan taraf Claude Code
ajanıdır, sunucu değil.

**Dökümanı yazan AI abonelikle çalışır.** Merge özeti ve genel bakış taslağı,
geliştiricinin kendi makinesinde `claude -p` (resmi Claude Code, kişinin Max
oturumu) ile üretilir ve portala hazır metin olarak HTTP'yle gönderilir. API
anahtarı yok, ek token maliyeti yok, `DOKUMAN.md` §3 sınırının içindeyiz.

**Yön kuralı (bozulmamalı): portal AI'ı çağırmaz, AI portalı çağırır.**

| Senaryo | Kimlik | Sonuç |
|---|---|---|
| Merge sonrası özet | Geliştirici makinesi, `claude -p` | ✅ Abonelik, sıfır ek maliyet |
| Genel bakış taslağı | Geliştirici makinesi, `claude -p` | ✅ Abonelik |
| Ajanın portalı okuması (Faz 5) | Claude Code ajanı, MCP | ✅ Abonelik |
| **Sunucuda zamanlanmış üretim** (gece bayat sayfa tazeleme, embedding, otomatik özet) | — | ❌ **API anahtarı şart** — abonelik OAuth'u sunucuda çalıştırmak §3'te yasak |

Son satır bilinçli bir karar olmalı, kaza değil. Sunucu tarafı üretim gerçekten
gerekirse: Console API anahtarı (ya da Bedrock/Vertex) + token maliyeti kabul
edilir, ve bu ayrı bir TALIMAT'la kararlaştırılır. Maliyet fikri olsun diye:
2 cümlelik bir merge özeti ~2.500 girdi + ~150 çıktı token; `claude-haiku-4-5`
($1/$5 per 1M) ile merge başına ~0,003 $. Engel maliyet değil, ilke.

---

## 13. Doküman akışı (bu repoda)

Swarmist'teki konvansiyonun aynısı: özellik istekleri `TALIMAT-*.md` ile gelir;
tamamlanan aşamalar `DOKUMAN.md`'ye "Aşama N ✅" olarak, ne teslim edildiğinin
özetiyle işlenir. Kovan'ın kendi dokümanı da — dogfooding — Kovan'da tutulur:
Aşama 2 biter bitmez `KOVAN` projesi açılır ve kendi genel bakışı oraya yazılır.

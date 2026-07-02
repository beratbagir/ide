import { promises as fsp } from 'fs'
import { join } from 'path'
import type { PromptTemplate } from '../shared/ipc'

// Paylaşılan prompt & bağlam kütüphanesi (B1). Şablonlar projenin
// `.workspace/prompts/` klasöründe markdown olarak durur → git'e commit
// edilir, ekipçe paylaşılır. Kararlı bir önek/şablonla başlamak hem çıktı
// kalitesini hem cache isabetini yükseltir (okuma ~%90 ucuz).

export function promptsDir(projectDir: string): string {
  return join(projectDir, '.workspace', 'prompts')
}

export async function listPrompts(projectDir: string): Promise<PromptTemplate[]> {
  try {
    const dir = promptsDir(projectDir)
    const files = (await fsp.readdir(dir)).filter((f) => f.endsWith('.md')).sort()
    return files.map((f) => ({ name: f.replace(/\.md$/, ''), path: join(dir, f) }))
  } catch {
    return [] // klasör yoksa kütüphane boştur
  }
}

// Küratörlü başlangıç şablonları. Tasarım ilkesi (cache): sabit içerik
// başta, görev-özel boşluklar sonda — önek kararlı kalır.
const STARTERS: Record<string, string> = {
  'hata-duzeltme': `Bir hatayı düzelteceksin. Şu disiplinle ilerle:

1. Önce hatayı YENİDEN ÜRET — üretemiyorsan varsayım yapma, eksik bilgiyi söyle.
2. Kök nedeni bul; belirtiyi değil nedeni düzelt.
3. Düzeltmeyi mümkün olan en küçük diff ile yap; alakasız refactor yapma.
4. Hatayı yakalayan bir regresyon testi ekle.
5. Mevcut testleri çalıştır; sonucu raporla.

--- Görev-özel bilgiler (bunları doldur) ---
HATA TARİFİ:
HATA MESAJI / LOG (aynen yapıştır):
BEKLENEN DAVRANIŞ:
`,
  'ozellik-gelistirme': `Yeni bir özellik ekleyeceksin. Şu disiplinle ilerle:

1. Önce ilgili modülleri oku; mevcut desenleri ve adlandırmayı izle.
2. Kısa bir plan yaz (dokunacağın dosyalar + neden); sonra uygula.
3. Kapsamı dar tut: istenmeyen "bonus" davranış ekleme.
4. Kamuya açık davranış için test yaz; kenar durumları düşün.
5. Bitince: değişen dosyaların listesi + tek paragraf özet + test sonucu.

--- Görev-özel bilgiler (bunları doldur) ---
ÖZELLİK TANIMI:
KABUL KRİTERLERİ:
KISITLAR (dokunulmayacak alanlar, API sözleşmeleri):
`,
  'test-yazimi': `Var olan koda test yazacaksın. Şu disiplinle ilerle:

1. Hedef modülün SÖZLEŞMESİNİ çıkar: girdiler, çıktılar, kenar durumları.
2. Önce mevcut test altyapısını ve desenlerini incele; aynı stili kullan.
3. Mutlu yol + sınır değerler + hata yolları için ayrı testler yaz.
4. Testlerin gerçekten kırılabildiğini kanıtla (bir beklentiyi bilerek boz,
   düştüğünü gör, geri al).
5. Kapsamı raporla: hangi davranışlar test edildi, neler bilinçli dışarıda.

--- Görev-özel bilgiler (bunları doldur) ---
HEDEF MODÜL/DOSYA:
ÖZELLİKLE KRİTİK DAVRANIŞLAR:
`
}

/** Kütüphane boşsa küratörlü başlangıç şablonlarını oluşturur. */
export async function seedPrompts(projectDir: string): Promise<PromptTemplate[]> {
  const dir = promptsDir(projectDir)
  await fsp.mkdir(dir, { recursive: true })
  for (const [name, body] of Object.entries(STARTERS)) {
    const path = join(dir, `${name}.md`)
    try {
      await fsp.access(path) // varsa dokunma — ekip düzenlemiş olabilir
    } catch {
      await fsp.writeFile(path, body, 'utf8')
    }
  }
  return listPrompts(projectDir)
}

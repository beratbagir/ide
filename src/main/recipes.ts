import { promises as fsp } from 'fs'
import { join } from 'path'
import type { Recipe } from '../shared/ipc'

// Görev tarifleri (B3): sık işleri hazır ajan akışı olarak sunar —
// doğru prompt + doğru model + doğru izolasyon, tek tıkla. Proje
// `.workspace/recipes.json` ile kendi tariflerini tanımlayabilir;
// yoksa yerleşikler kullanılır.

const BUILTIN: Recipe[] = [
  {
    id: 'test-yaz',
    emoji: '🧪',
    title: 'Test yaz',
    // {hedef} → başlatırken doldurulan hedef (modül/dosya/konu).
    prompt:
      'Şu hedefe birim test yaz: {hedef}. Önce mevcut test altyapısını ve desenlerini incele, aynı stili kullan. Mutlu yol + sınır değerler + hata yolları için ayrı testler yaz; testlerin gerçekten kırılabildiğini kanıtla (bir beklentiyi bilerek boz, düştüğünü gör, geri al). Sonunda kapsamı raporla.',
    needsTarget: true,
    taskType: 'chore',
    role: 'free',
    model: 'sonnet',
    useWorktree: true
  },
  {
    id: 'ci-duzelt',
    emoji: '🔧',
    title: "CI'ı / testleri düzelt",
    prompt:
      'Bu depoda kırık olan derleme/test/lint adımlarını bul ve düzelt. Önce komutları çalıştırıp hataları YENİDEN ÜRET; kök nedeni düzelt, belirtiyi değil. Alakasız refactor yapma. Sonunda tüm kontrolleri tekrar çalıştırıp sonucu raporla.',
    needsTarget: false,
    taskType: 'bugfix',
    role: 'free',
    model: 'sonnet',
    useWorktree: true
  },
  {
    id: 'refactor-modul',
    emoji: '🧹',
    title: 'Modülü refactor et',
    prompt:
      'Şu hedefi refactor et: {hedef}. Davranışı DEĞİŞTİRME — önce mevcut davranışı sabitleyen testlerin varlığını kontrol et, yoksa kritik yollar için ekle. Küçük, gözden geçirilebilir adımlarla ilerle; adlandırma ve desenlerde kod tabanının geri kalanını izle. Sonunda değişen dosyaları ve gerekçeyi özetle.',
    needsTarget: true,
    taskType: 'refactor',
    role: 'free',
    model: 'sonnet',
    useWorktree: true
  },
  {
    id: 'dokumante-et',
    emoji: '📝',
    title: 'Dokümante et',
    prompt:
      'Şu hedefi dokümante et: {hedef}. Kodu okuyarak doğru ve güncel açıklama yaz; varsayım yapma. Kamuya açık API/akışlar için kısa örnekler ekle. Var olan doküman stilini izle; abartıya kaçmadan, geliştiricinin işine yarayacak yoğunlukta tut.',
    needsTarget: true,
    taskType: 'chore',
    role: 'free',
    model: 'haiku',
    useWorktree: false
  }
]

/** Proje tarifleri (varsa) + yerleşikler; kimlik çakışmasında proje kazanır. */
export async function listRecipes(projectDir: string): Promise<Recipe[]> {
  let custom: Recipe[] = []
  try {
    const raw = JSON.parse(
      await fsp.readFile(join(projectDir, '.workspace', 'recipes.json'), 'utf8')
    )
    if (Array.isArray(raw)) {
      custom = raw.filter(
        (r): r is Recipe =>
          typeof r === 'object' && r !== null && typeof r.id === 'string' && typeof r.prompt === 'string'
      )
    }
  } catch {
    /* dosya yoksa yalnızca yerleşikler */
  }
  const customIds = new Set(custom.map((r) => r.id))
  return [...custom, ...BUILTIN.filter((r) => !customIds.has(r.id))]
}

import { promises as fsp } from 'fs'
import { join } from 'path'
import type { CacheHealthFinding, CacheHealthResult } from '../../shared/ipc'

// Cache / bağlam sağlık kontrolü (C4): CLAUDE.md ve prompt şablonlarını
// cache-öldüren desenler için tarar. Prompt cache TAM EŞLEŞME ister —
// önekteki en küçük değişken içerik (tarih, oturum kimliği, kullanıcı
// değişkeni) sonrasının tamamını geçersiz kılar. Kural: sabit içerik
// başta, değişken içerik sonda.

interface Pattern {
  key: string
  re: RegExp
  label: string
  suggestion: string
}

const PATTERNS: Pattern[] = [
  {
    key: 'tarih',
    re: /\b20\d{2}-\d{2}-\d{2}\b|\b\d{1,2}\.\d{1,2}\.20\d{2}\b/,
    label: 'Gömülü tarih',
    suggestion:
      'Sabit metne tarih yazma — her gün öneki değiştirir ve cache’i sıfırlar. Tarih gerekiyorsa görev-özel bölümde, dosyanın SONUNDA ver.'
  },
  {
    key: 'sablon-degiskeni',
    re: /\{\{?\s*(tarih|date|time|saat|now|timestamp|today|bugun|bugün|user|kullanici|kullanıcı|session|oturum)[^}]*\}\}?/i,
    label: 'Şablon değişkeni (zaman/kimlik)',
    suggestion:
      'Zaman/kimlik değişkenlerini önekten çıkar; doldurulan alanları şablonun en sonuna taşı — önek kararlı kalsın.'
  },
  {
    key: 'kabuk-tarih',
    re: /\$\(\s*date\b|`date\b/,
    label: 'Kabuk tarih komutu',
    suggestion: 'Dinamik tarih üretimi öneki her çağrıda değiştirir — kaldır ya da en sona taşı.'
  },
  {
    key: 'ortam-kimligi',
    re: /\$\{?(USER|USERNAME|HOSTNAME|LOGNAME)\b/,
    label: 'Kullanıcıya özel ortam değişkeni',
    suggestion:
      'Kullanıcıya özel değerler cache’i kişi başına böler — paylaşılan öneklerden çıkar.'
  },
  {
    key: 'js-zaman',
    re: /\bDate\.now\(\)|new Date\(|Math\.random\(/,
    label: 'Çalışma zamanı değeri (Date/random)',
    suggestion: 'Örnek koddaysa sorun değil; ŞABLON metnine işlenen dinamik değerse kaldır.'
  },
  {
    key: 'uuid',
    re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    label: 'Gömülü UUID / oturum kimliği',
    suggestion: 'Oturum/istek kimliğini sabit metne koyma — önek her oturumda değişir.'
  }
]

/** Öneke yakınlık: dosyanın ilk %40'ı kritik bölgedir. */
const PREFIX_ZONE = 0.4

async function scanFile(path: string, relName: string): Promise<CacheHealthFinding[]> {
  let text: string
  try {
    text = await fsp.readFile(path, 'utf8')
  } catch {
    return []
  }
  const lines = text.split('\n')
  const findings: CacheHealthFinding[] = []
  lines.forEach((line, i) => {
    for (const p of PATTERNS) {
      const m = p.re.exec(line)
      if (!m) continue
      const inPrefix = i / Math.max(1, lines.length) < PREFIX_ZONE
      findings.push({
        file: relName,
        line: i + 1,
        pattern: p.label,
        snippet: line.trim().slice(0, 120),
        severity: inPrefix ? 'kritik' : 'uyari',
        suggestion: inPrefix
          ? p.suggestion
          : `${p.suggestion} (Dosyanın sonlarında — etkisi sınırlı, yine de gözden geçir.)`
      })
    }
  })
  return findings
}

/** Projenin cache açısından riskli bağlam dosyalarını tarar. */
export async function scanCacheHealth(projectDir: string): Promise<CacheHealthResult> {
  const targets: { path: string; name: string }[] = [
    { path: join(projectDir, 'CLAUDE.md'), name: 'CLAUDE.md' },
    { path: join(projectDir, '.claude', 'CLAUDE.md'), name: '.claude/CLAUDE.md' },
    { path: join(projectDir, 'AGENTS.md'), name: 'AGENTS.md' }
  ]
  try {
    const dir = join(projectDir, '.workspace', 'prompts')
    for (const f of (await fsp.readdir(dir)).filter((f) => f.endsWith('.md'))) {
      targets.push({ path: join(dir, f), name: `.workspace/prompts/${f}` })
    }
  } catch {
    /* şablon klasörü yok */
  }

  const findings: CacheHealthFinding[] = []
  const scanned: string[] = []
  for (const t of targets) {
    try {
      await fsp.access(t.path)
    } catch {
      continue
    }
    scanned.push(t.name)
    findings.push(...(await scanFile(t.path, t.name)))
  }
  // Kritikler önce, sonra dosya/satır sırası.
  findings.sort((a, b) =>
    a.severity !== b.severity
      ? a.severity === 'kritik'
        ? -1
        : 1
      : a.file.localeCompare(b.file) || a.line - b.line
  )
  return { ok: true, scanned, findings }
}

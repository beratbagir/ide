import { promises as fs, readFileSync } from 'fs'
import { join } from 'path'
import os from 'os'
import type { MetricKey, TaskType } from '../../shared/ipc'

/** Sapma kurallarıyla yönetilen metrikler (budget/adoption/rework hariç — onlar özel). */
export type RuleMetricKey = Exclude<MetricKey, 'budget' | 'adoption' | 'rework'>

// Verimlilik katmanının yapılandırması — userData/analytics-config.json.
// TALIMAT-verimlilik.md §4: eşikler sabit kodlanmaz, buradan değiştirilir.
// Hiçbir yerde mutlak "en fazla X token" hedefi yoktur; her kural kişinin
// kendi kayan tabanına ve ekip medyanına göre SAPMA tanımlar.

/** Tek metrik için sapma kuralı. */
export interface RuleConfig {
  enabled: boolean
  /** 'low' → değerin düşmesi kötü; 'high' → yükselmesi kötü. */
  badDirection: 'low' | 'high'
  /**
   * Kişisel tabana (yoksa ekip medyanına) göre oransal sapma eşiği.
   * Örn. 0.4 → taban değerden %40 sapma gerekir.
   */
  deviationRatio: number
  /**
   * Taban yoksa (yeni kullanıcı) devreye giren mutlak eşik — oran
   * metriklerinde 0–1. null → mutlak tetik yok.
   */
  absolute: number | null
  /**
   * Ek koşul: haftalık girdi token'ı, taban haftalık ortalamaya göre en az
   * bu oranda artmış olmalı (örn. cache_hit için 0.25 → %25 artış).
   * null → ek koşul yok.
   */
  requireInputGrowthRatio: number | null
  /** Değerlendirme penceresinde metriğin PAYDASI için asgari örnek sayısı. */
  minSamples: number
  /** true → metrik görev tipine göre ayrı ayrı değerlendirilir. */
  byTaskType: boolean
}

export interface AnalyticsConfig {
  /** Katman tamamen kapatılabilir — env enjeksiyonu ve collector durur. */
  enabled: boolean
  identity: {
    /** Geliştirici kimliği → resource attribute `user.id`. */
    userId: string
    teamId: string
    department: string
  }
  collector: {
    /** Gömülü OTLP alıcısının dinlediği yerel port (127.0.0.1). */
    port: number
    /**
     * Opsiyonel: şirket collector adresi (örn. http://collector.local:4318).
     * Ayarlanırsa gelen OTLP JSON gövdeleri oraya AYNEN iletilir — uygulama
     * yerel metriklerini kaybetmeden şirket panosunu da besler.
     */
    forwardEndpoint: string | null
  }
  /** Pahalı model adı deseni (küçük harfe indirgenmiş alt dize). */
  expensiveModelPattern: string
  /** "Basit/rutin" sayılan görev tipleri — model doğru-boyutlama bunlara bakar. */
  simpleTaskTypes: TaskType[]
  /** Kişisel kayan taban penceresi (hafta). */
  baselineWeeks: number
  /** Güncel değerlendirme penceresi (gün). */
  windowDays: number
  /** Koçluk değerlendirmesinin çalışma aralığı (dakika). */
  evalIntervalMinutes: number
  /** Aynı metrik için yeni kart açılmadan önce beklenecek süre (saat). */
  coachingCooldownHours: number
  rules: Record<RuleMetricKey, RuleConfig>
  /** B2 — bu kadar gün hiç kullanım yoksa nazik hatırlatma (0 = kapalı). */
  adoptionReminderDays: number
  /** A4 — pişmanlık takibi: merge sonrası revert/yeniden yazım izleme. */
  regret: {
    /** Merge sonrası izlenen pencere (gün). 0 = kapalı. */
    windowDays: number
    /** AI eklemelerinin bu oranı sonradan değiştiyse işaretle. */
    rewriteRatio: number
    /** Bu satır sayısının altındaki merge'ler değerlendirilmez. */
    minInsertions: number
  }
  /** D3 — merge'leri gözlemlenebilirlik olaylarına bağlama (Sentry-uyumlu). */
  incidents: {
    enabled: boolean
    baseUrl: string
    authToken: string | null
    organization: string
    project: string
    windowHours: number
  }
  /** C2 — kişisel bütçe uyarısı (kişinin kendi koyduğu haftalık limit). */
  budget: {
    /** Haftalık tahmini harcama limiti (USD). null = uyarı kapalı. */
    weeklyUsd: number | null
    /** Bu orana ulaşınca uyar (0.8 = %80). */
    warnRatio: number
  }
}

const DEFAULT_RULES: Record<RuleMetricKey, RuleConfig> = {
  // Örnek tetikleyici (TALIMAT §4): cache isabeti kişisel tabanın %40 altına
  // düşer VE haftalık girdi token'ı %25+ artarsa.
  cache_hit: {
    enabled: true,
    badDirection: 'low',
    deviationRatio: 0.4,
    absolute: null,
    requireInputGrowthRatio: 0.25,
    minSamples: 20, // istek
    byTaskType: false
  },
  accept_rate: {
    enabled: true,
    badDirection: 'low',
    deviationRatio: 0.3,
    absolute: 0.3,
    requireInputGrowthRatio: null,
    minSamples: 10, // accept+reject kararı
    byTaskType: false
  },
  retry_rate: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: 0.35,
    requireInputGrowthRatio: null,
    minSamples: 20, // istek
    byTaskType: false
  },
  expensive_share: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: 0.5,
    requireInputGrowthRatio: null,
    minSamples: 10, // basit görevlerdeki istek
    byTaskType: false
  },
  context_bloat: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.3,
    absolute: null,
    requireInputGrowthRatio: null,
    minSamples: 20, // istek
    byTaskType: false
  },
  session_depth: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: null,
    requireInputGrowthRatio: null,
    minSamples: 3, // biten görev
    byTaskType: true
  },
  cancel_rate: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: 0.5,
    requireInputGrowthRatio: null,
    minSamples: 4, // başlatılan görev
    byTaskType: false
  },
  abandoned_share: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: 0.4,
    requireInputGrowthRatio: null,
    minSamples: 3, // sonuçlanan (merge+terk) görev
    byTaskType: false
  },
  cache_noread: {
    enabled: true,
    badDirection: 'high',
    deviationRatio: 0.5,
    absolute: 0.5,
    requireInputGrowthRatio: null,
    minSamples: 4, // cache yazan oturum
    byTaskType: false
  }
}

export function defaultConfig(): AnalyticsConfig {
  return {
    enabled: true,
    identity: {
      userId: os.userInfo().username,
      teamId: 'default',
      department: ''
    },
    collector: { port: 4319, forwardEndpoint: null },
    expensiveModelPattern: 'opus',
    simpleTaskTypes: ['chore', 'bugfix'],
    baselineWeeks: 4,
    windowDays: 7,
    evalIntervalMinutes: 60,
    coachingCooldownHours: 24,
    adoptionReminderDays: 7,
    regret: { windowDays: 7, rewriteRatio: 0.5, minInsertions: 20 },
    incidents: {
      enabled: false,
      baseUrl: 'https://sentry.io',
      authToken: null,
      organization: '',
      project: '',
      windowHours: 48
    },
    budget: { weeklyUsd: null, warnRatio: 0.8 },
    rules: DEFAULT_RULES
  }
}

export function configFile(userDataDir: string): string {
  return join(userDataDir, 'analytics-config.json')
}

/** Kaydedilmiş yapılandırmayı varsayılanların üstüne bindirerek okur. */
export function loadConfig(userDataDir: string): AnalyticsConfig {
  const def = defaultConfig()
  try {
    const raw = JSON.parse(readFileSync(configFile(userDataDir), 'utf8'))
    return {
      ...def,
      ...raw,
      identity: { ...def.identity, ...raw.identity },
      collector: { ...def.collector, ...raw.collector },
      budget: { ...def.budget, ...raw.budget },
      regret: { ...def.regret, ...raw.regret },
      incidents: { ...def.incidents, ...raw.incidents },
      rules: Object.fromEntries(
        (Object.keys(def.rules) as RuleMetricKey[]).map((k) => [
          k,
          { ...def.rules[k], ...(raw.rules?.[k] ?? {}) }
        ])
      ) as Record<RuleMetricKey, RuleConfig>
    }
  } catch {
    return def
  }
}

/** Dosya yoksa, kullanıcı düzenleyebilsin diye varsayılanları diske yazar. */
export async function ensureConfigFile(userDataDir: string): Promise<void> {
  const file = configFile(userDataDir)
  try {
    await fs.access(file)
  } catch {
    await fs.writeFile(file, JSON.stringify(defaultConfig(), null, 2), 'utf8')
  }
}

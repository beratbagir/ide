import { randomUUID } from 'crypto'
import type { MetricKey } from '../../shared/ipc'
import type { AnalyticsConfig, RuleConfig, RuleMetricKey } from './config'
import type { AnalyticsDb } from './db'
import {
  acceptRate,
  cacheHit,
  daysAgo,
  expensiveShare,
  inputPerRequest,
  median,
  retryRate,
  sessionDepth,
  sumDaily,
  taskOutcomes
} from './metrics'
import type { SessionScanner } from './sessions'

// Koçluk motoru (TALIMAT §4–5): her metrik, kişinin kendi kayan tabanı ve
// ekip medyanıyla kıyaslanır; yalnızca anlamlı SAPMA işaretlenir. Kart
// yalnızca ilgili geliştiriciye gösterilir; amaç ceza değil, iyileştirme.

/** Metrik → teşhis → ipucu eşlemesi (TALIMAT §5 tablosu). */
const COACHING: Record<MetricKey, { title: string; diagnosis: string; tips: string[] }> = {
  cache_hit: {
    title: 'Cache isabeti düştü',
    diagnosis: 'Bağlam her görevde yeniden kuruluyor — tekrar kullanılabilir içerik tam fiyata ödeniyor.',
    tips: [
      'Aynı oturumda kal; sık değişmeyen büyük dosyaları en başta ver.',
      'Alakasız dosyaları bağlamdan çıkar.',
      'Değişken içeriği (tarih/kimlik) prompt başına koyma — önekteki en küçük değişiklik cache’i geçersiz kılar.'
    ]
  },
  accept_rate: {
    title: 'Kabul oranı düştü',
    diagnosis: 'Öneriler sık geri çevriliyor — reddedilen çıktı boşa harcanan token demek.',
    tips: [
      'Görevi küçük ve net tarif et.',
      'Beklenen sonucu, kısıtları ve bir örnek ver.'
    ]
  },
  retry_rate: {
    title: 'Yeniden deneme yükseldi',
    diagnosis: 'Aynı iş defalarca deneniyor.',
    tips: [
      'İlk prompt’u netleştir.',
      'Hata mesajını olduğu gibi yapıştır.',
      'Karmaşık işi adım adım iste.'
    ]
  },
  expensive_share: {
    title: 'Basit işte pahalı model',
    diagnosis: 'Rutin işlerde Opus kullanılıyor — bu israf.',
    tips: [
      'Rutin/mekanik işlere Haiku ya da Sonnet yeter.',
      'Opus’u zor muhakeme gerektiren işlere sakla.'
    ]
  },
  context_bloat: {
    title: 'Bağlam şişkinliği',
    diagnosis: 'İstek başına taşınan bağlam çok büyük.',
    tips: [
      '/clear ile temiz başla.',
      'Sadece ilgili dizini aç.',
      'Oturumda geçmişi biriktirme.'
    ]
  },
  session_depth: {
    title: 'Görevler çok tur sürüyor',
    diagnosis: 'Görev başına istek sayısı yüksek — debelenme sinyali.',
    tips: [
      'Görevi daha küçük parçalara böl.',
      'İlk talimatta beklenen sonucu ve kısıtları netleştir.'
    ]
  },
  cancel_rate: {
    title: 'Ajanlar sık yarıda kesiliyor',
    diagnosis: 'Çalışan ajan sık iptal ediliyor — harcanan iş yarım kalıyor.',
    tips: [
      'Başlatmadan önce görev tanımını gözden geçir.',
      'Yanlış giden ajanı durdurmak yerine kısa bir düzeltme talimatı vermeyi dene.'
    ]
  },
  abandoned_share: {
    title: 'Terk edilen görev çok',
    diagnosis: 'İşler merge olmadan kalıyor — o dallarda yakılan token boşa gidiyor.',
    tips: [
      'Daha küçük, tamamlanabilir görevlerle başla.',
      'Yarım kalanları kapat ya da birleştir.'
    ]
  },
  cache_noread: {
    title: 'Cache yazılıyor ama okunmuyor',
    diagnosis: 'Cache’e yazma primi ödeniyor ama takip eden okuma yok — boşa cache masrafı.',
    tips: [
      'Kısa işlerde bile aynı oturumda kal — ilk isabet yazma primini geri kazandırır (5 dk TTL).',
      'Dakikalara yayılan çoklu-agent akışlarında paylaşılan sabit bağlam için 1 saatlik TTL düşün.'
    ]
  },
  rework: {
    title: 'AI kodu kalıcı olmadı',
    diagnosis: 'Birleşen bir AI değişikliği kısa süre içinde geri alındı ya da büyük ölçüde yeniden yazıldı.',
    tips: [
      'Görevi daha küçük ve net tarif et; kabul kriterlerini baştan yaz.',
      'İnceleme kapısına test/typecheck kontrolleri ekle (politika).',
      'Merge öncesi ± Diff ile insan gözü geçir.'
    ]
  },
  adoption: {
    title: 'Bir süredir ajan çalıştırmadın',
    diagnosis: 'Son günlerde hiç Claude Code oturumu görünmüyor — takıldığın bir yer varsa başlangıç küçük olabilir.',
    tips: [
      'Pano’ya küçük, rutin bir görev ekle (örn. bir README düzeltmesi) ve ▶ ile başlat.',
      'Prompt kütüphanesindeki şablonlar ilk adımı kolaylaştırır.',
      'Bu hatırlatma analytics-config.json → adoptionReminderDays ile kapatılabilir (0).'
    ]
  },
  budget: {
    title: 'Haftalık bütçene yaklaşıyorsun',
    diagnosis: 'Bu haftaki tahmini harcaman, kendi koyduğun limite yaklaştı.',
    tips: [
      'Kalan işler rutinse Haiku/Sonnet ile devam et.',
      'Büyük keşif işlerini haftaya planla ya da kapsamı daralt.',
      'Limit sana ait — analytics-config.json → budget bölümünden ayarlanır.'
    ]
  }
}

interface MetricSample {
  /** Güncel pencere değeri. */
  value: number | null
  /** Payda örnek sayısı (minSamples denetimi için). */
  samples: number
  /** Kişisel taban (önceki baselineWeeks penceresi). */
  baseline: number | null
  /** Ekip medyanı (aynı pencere, kullanıcı bazında). */
  teamMedian: number | null
  unit: 'ratio' | 'tokens' | 'count'
  taskType: string
}

export class Coach {
  constructor(
    private db: AnalyticsDb,
    private cfg: () => AnalyticsConfig,
    private scanner: SessionScanner
  ) {}

  /** Tüm kuralları değerlendirir; sapan metrikler için kart açar. */
  evaluate(): void {
    const cfg = this.cfg()
    const userId = cfg.identity.userId
    this.checkBudget(cfg, userId)
    this.checkAdoption(cfg, userId)
    for (const key of Object.keys(cfg.rules) as RuleMetricKey[]) {
      const rule = cfg.rules[key]
      if (!rule.enabled) continue
      for (const sample of this.samples(key, rule, userId)) {
        this.db.saveBaseline(
          userId,
          key,
          sample.taskType,
          sample.baseline,
          sample.teamMedian,
          sample.samples
        )
        if (this.triggered(rule, sample, userId)) this.openCard(key, rule, sample, userId)
      }
    }
  }

  /**
   * C2 — bütçe uyarısı: kişinin KENDİ koyduğu haftalık limite (config)
   * yaklaşınca kart aç. Kimseye dışarıdan hedef dayatılmaz; limit boşsa
   * kontrol tamamen kapalıdır.
   */
  private checkBudget(cfg: AnalyticsConfig, userId: string): void {
    const limit = cfg.budget.weeklyUsd
    if (limit === null || limit <= 0) return
    const spent = sumDaily(this.db, daysAgo(6), daysAgo(0), userId).cost
    if (spent < limit * cfg.budget.warnRatio) return
    if (this.db.hasOpenCard(userId, 'budget')) return
    const last = this.db.lastCardAt(userId, 'budget')
    if (last !== null && Date.now() - last < cfg.coachingCooldownHours * 3600_000) return

    const c = COACHING.budget
    this.db.insertCard({
      id: randomUUID(),
      user_id: userId,
      metric: 'budget',
      diagnosis: `${c.diagnosis} (7 günde ~$${spent.toFixed(2)} / limit $${limit.toFixed(2)})`,
      tips: JSON.stringify(c.tips),
      value: spent / limit,
      baseline: cfg.budget.warnRatio,
      team_median: null,
      unit: 'ratio',
      created_at: Date.now()
    })
  }

  /**
   * B2 — benimseme hatırlatması: daha önce kullanan biri N gündür hiç
   * oturum açmadıysa nazik bir kart. Hiç kullanmamışa gösterilmez
   * (onboarding turu onun için var); ton yardım, gözetim değil.
   */
  private checkAdoption(cfg: AnalyticsConfig, userId: string): void {
    const days = cfg.adoptionReminderDays
    if (!days || days <= 0) return
    const row = this.db.get<{ last: string | null }>(
      `SELECT MAX(day) AS last FROM daily WHERE user_id = ? AND sessions > 0`,
      [userId]
    )
    if (!row?.last) return // hiç kullanım yok — hatırlatma değil, tur devrede
    if (row.last >= daysAgo(days)) return
    if (this.db.hasOpenCard(userId, 'adoption')) return
    const lastCard = this.db.lastCardAt(userId, 'adoption')
    if (lastCard !== null && Date.now() - lastCard < cfg.coachingCooldownHours * 3600_000) return

    const c = COACHING.adoption
    this.db.insertCard({
      id: randomUUID(),
      user_id: userId,
      metric: 'adoption',
      diagnosis: `${c.diagnosis} (son kullanım: ${row.last})`,
      tips: JSON.stringify(c.tips),
      value: 0,
      baseline: null,
      team_median: null,
      unit: 'count',
      created_at: Date.now()
    })
  }

  /** Metrik örnekleri — byTaskType kurallar görev tipi başına ayrı örnek verir. */
  private samples(key: RuleMetricKey, rule: RuleConfig, userId: string): MetricSample[] {
    const cfg = this.cfg()
    const w = cfg.windowDays
    const baseDays = cfg.baselineWeeks * 7
    const curFrom = daysAgo(w - 1)
    const today = daysAgo(0)
    const baseFrom = daysAgo(w + baseDays - 1)
    const baseTo = daysAgo(w)
    const sinceMs = Date.now() - w * 86400_000
    const baseSinceMs = Date.now() - (w + baseDays) * 86400_000

    const cur = sumDaily(this.db, curFrom, today, userId)
    const base = sumDaily(this.db, baseFrom, baseTo, userId)

    /**
     * Ekip medyanı: pencere içinde veri üreten her kullanıcının değeri.
     * Tek kullanıcı varsa null — kişinin kendi değeri "medyan" diye
     * gösterilirse kıyas anlamsızlaşır ve sapma asla tetiklenmez.
     */
    const teamMedianOf = (f: (uid: string) => number | null): number | null => {
      const users = this.db.all<{ user_id: string }>(
        `SELECT DISTINCT user_id FROM daily WHERE day >= ? AND day <= ?`,
        [curFrom, today]
      )
      if (users.length < 2) return null
      return median(
        users.map((u) => f(u.user_id)).filter((v): v is number => v !== null)
      )
    }

    switch (key) {
      case 'cache_hit':
        return [
          {
            value: cacheHit(cur),
            samples: cur.requests,
            baseline: cacheHit(base),
            teamMedian: teamMedianOf((uid) => cacheHit(sumDaily(this.db, curFrom, today, uid))),
            unit: 'ratio',
            taskType: ''
          }
        ]
      case 'accept_rate':
        return [
          {
            value: acceptRate(cur),
            samples: cur.accepts + cur.rejects,
            baseline: acceptRate(base),
            teamMedian: teamMedianOf((uid) => acceptRate(sumDaily(this.db, curFrom, today, uid))),
            unit: 'ratio',
            taskType: ''
          }
        ]
      case 'retry_rate':
        return [
          {
            value: retryRate(cur),
            samples: cur.requests,
            baseline: retryRate(base),
            teamMedian: teamMedianOf((uid) => retryRate(sumDaily(this.db, curFrom, today, uid))),
            unit: 'ratio',
            taskType: ''
          }
        ]
      case 'expensive_share': {
        const curS = expensiveShare(this.db, cfg, curFrom, today, userId)
        const baseS = expensiveShare(this.db, cfg, baseFrom, baseTo, userId)
        return [
          {
            value: curS.share,
            samples: curS.samples,
            baseline: baseS.share,
            teamMedian: teamMedianOf(
              (uid) => expensiveShare(this.db, cfg, curFrom, today, uid).share
            ),
            unit: 'ratio',
            taskType: ''
          }
        ]
      }
      case 'context_bloat':
        return [
          {
            value: inputPerRequest(cur),
            samples: cur.requests,
            baseline: inputPerRequest(base),
            teamMedian: teamMedianOf((uid) =>
              inputPerRequest(sumDaily(this.db, curFrom, today, uid))
            ),
            unit: 'tokens',
            taskType: ''
          }
        ]
      case 'session_depth': {
        const types = rule.byTaskType
          ? this.db
              .all<{ t: string }>(
                `SELECT DISTINCT task_type AS t FROM task_rollup WHERE started_at >= ? AND user_id = ?`,
                [sinceMs, userId]
              )
              .map((r) => r.t)
          : ['']
        return types.map((t) => {
          const cur = sessionDepth(this.db, sinceMs, userId, t || undefined)
          const base = sessionDepth(this.db, baseSinceMs, userId, t || undefined)
          return {
            value: cur.value,
            samples: cur.samples,
            baseline: base.value,
            teamMedian: null,
            unit: 'count' as const,
            taskType: t
          }
        })
      }
      case 'cancel_rate': {
        const cur = taskOutcomes(this.db, sinceMs, userId)
        const base = taskOutcomes(this.db, baseSinceMs, userId)
        return [
          {
            value: cur.cancelRate,
            samples: cur.started,
            baseline: base.cancelRate,
            teamMedian: null,
            unit: 'ratio',
            taskType: ''
          }
        ]
      }
      case 'abandoned_share': {
        const cur = taskOutcomes(this.db, sinceMs, userId)
        const base = taskOutcomes(this.db, baseSinceMs, userId)
        return [
          {
            value: cur.abandonedShare,
            samples: cur.finished,
            baseline: base.abandonedShare,
            teamMedian: null,
            unit: 'ratio',
            taskType: ''
          }
        ]
      }
      case 'cache_noread': {
        const cur = this.scanner.noReadShare(curFrom)
        return [
          {
            value: cur.share,
            samples: cur.samples,
            baseline: null,
            teamMedian: null,
            unit: 'ratio',
            taskType: ''
          }
        ]
      }
    }
  }

  /** Sapma tetiklendi mi? (taban varsa oransal sapma, yoksa mutlak eşik) */
  private triggered(rule: RuleConfig, s: MetricSample, userId: string): boolean {
    if (s.value === null || s.samples < rule.minSamples) return false

    // Bileşik koşul (örn. cache_hit): haftalık girdi token'ı da artmış olmalı.
    if (rule.requireInputGrowthRatio !== null) {
      const cfg = this.cfg()
      const w = cfg.windowDays
      const cur = sumDaily(this.db, daysAgo(w - 1), daysAgo(0), userId)
      const base = sumDaily(
        this.db,
        daysAgo(w + cfg.baselineWeeks * 7 - 1),
        daysAgo(w),
        userId
      )
      const baseWeekly = base.input / Math.max(1, cfg.baselineWeeks)
      const curWeekly = cur.input * (7 / w)
      if (baseWeekly <= 0 || curWeekly < baseWeekly * (1 + rule.requireInputGrowthRatio)) {
        return false
      }
    }

    // Taban: kişisel kayan ortalama; yoksa ekip medyanı; o da yoksa mutlak eşik.
    const ref = s.baseline ?? s.teamMedian
    if (ref !== null && ref > 0) {
      return rule.badDirection === 'low'
        ? s.value < ref * (1 - rule.deviationRatio)
        : s.value > ref * (1 + rule.deviationRatio)
    }
    if (rule.absolute !== null) {
      return rule.badDirection === 'low' ? s.value < rule.absolute : s.value > rule.absolute
    }
    return false
  }

  private openCard(key: MetricKey, _rule: RuleConfig, s: MetricSample, userId: string): void {
    const cfg = this.cfg()
    // Aynı metrik için açık kart ya da cooldown içinde kart varsa yenisini açma.
    if (this.db.hasOpenCard(userId, key)) return
    const last = this.db.lastCardAt(userId, key)
    if (last !== null && Date.now() - last < cfg.coachingCooldownHours * 3600_000) return

    const c = COACHING[key]
    this.db.insertCard({
      id: randomUUID(),
      user_id: userId,
      metric: key,
      diagnosis: s.taskType ? `(${s.taskType} görevlerinde) ${c.diagnosis}` : c.diagnosis,
      tips: JSON.stringify(c.tips),
      value: s.value as number,
      baseline: s.baseline,
      team_median: s.teamMedian,
      unit: s.unit,
      created_at: Date.now()
    })
  }
}

export { COACHING }

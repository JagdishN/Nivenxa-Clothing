// Pure rules for showing and resolving the billing-cycle choice of an expense's recovery. The DATABASE decides the cycles (biz_expense_cycle_for, package 6c: the expense date, the apartment's billing context and publication
// status together); this module only turns its answer into wording and into the plan to send. No framework, no financial calculation.
export interface CycleInfo {
  expense_month: string; billing_started: boolean; billing_start: string; natural_month: string; natural_published: boolean
  default_month: string; next_month: string; choice: 'current_next' | 'next_only'; default_is_current_month: boolean; before_billing_start: boolean
}
export interface RecoveryValue { cycle: 'current' | 'next'; spread: 'no' | 'yes'; months: string }
export const DEFAULT_RECOVERY: RecoveryValue = { cycle: 'current', spread: 'no', months: '2' }
export const MIN_MONTHS = 2, MAX_MONTHS = 24

type L = 'en' | 'te' | 'hi'
const LOCALE: Record<L, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }
export const monthLabel = (m: string, lang: L = 'en'): string => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString(LOCALE[lang] ?? 'en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
// Wording in the three app languages. English is unchanged from the original sentences (the unit test pins it).
const W = {
  wholeMonths: { en: 'Enter a whole number of months from {a} to {b}.', te: '{a} నుండి {b} వరకు పూర్తి నెలల సంఖ్య రాయండి.', hi: '{a} से {b} तक पूरे महीनों की संख्या लिखें।' },
  monthsRange: { en: 'The number of months must be from {a} to {b}.', te: 'నెలల సంఖ్య {a} నుండి {b} వరకు ఉండాలి.', hi: 'महीनों की संख्या {a} से {b} तक होनी चाहिए।' },
  nextCurrent: { en: 'This expense will be included in the next billing cycle — {t}, as the current cycle has already been published.', te: 'ప్రస్తుత బిల్లింగ్ నెల ఇప్పటికే ప్రచురించబడినందున, ఈ ఖర్చు తదుపరి బిల్లింగ్ నెల — {t} లో చేరుతుంది.', hi: 'मौजूदा बिलिंग महीना पहले ही प्रकाशित हो चुका है, इसलिए यह ख़र्च अगले बिलिंग महीने — {t} में जुड़ेगा।' },
  nextOther: { en: 'This expense will be included in the next billing cycle — {t}, as the billing cycle for {m} has already been published.', te: '{m} బిల్లింగ్ నెల ఇప్పటికే ప్రచురించబడినందున, ఈ ఖర్చు తదుపరి బిల్లింగ్ నెల — {t} లో చేరుతుంది.', hi: '{m} का बिलिंग महीना पहले ही प्रकाशित हो चुका है, इसलिए यह ख़र्च अगले बिलिंग महीने — {t} में जुड़ेगा।' },
  before: { en: 'This expense is dated before billing began. It will be recovered from {m}, the first billing cycle.', te: 'ఈ ఖర్చు తేదీ బిల్లింగ్ ప్రారంభానికి ముందుది. ఇది మొదటి బిల్లింగ్ నెల {m} నుండి వసూలు అవుతుంది.', hi: 'यह ख़र्च बिलिंग शुरू होने से पहले की तारीख़ का है। इसकी वसूली पहले बिलिंग महीने {m} से होगी।' },
  current: { en: 'Current billing cycle ({m})', te: 'ప్రస్తుత బిల్లింగ్ నెల ({m})', hi: 'मौजूदा बिलिंग महीना ({m})' },
  thisExp: { en: 'Billing cycle for this expense ({m})', te: 'ఈ ఖర్చు బిల్లింగ్ నెల ({m})', hi: 'इस ख़र्च का बिलिंग महीना ({m})' },
  next: { en: 'Next billing cycle ({m})', te: 'తదుపరి బిల్లింగ్ నెల ({m})', hi: 'अगला बिलिंग महीना ({m})' },
} as const
const w = (k: keyof typeof W, lang: L, p: Record<string, string | number>) => (W[k][lang] ?? W[k].en).replace(/\{(\w+)\}/g, (_, x: string) => String(p[x] ?? ''))
export const nextLabel = (c: CycleInfo, lang: L = 'en'): string => w('next', lang, { m: monthLabel(c.next_month, lang) })

/** The plan to send, or the inline problem. */
export function resolvePlan(cycle: CycleInfo, v: RecoveryValue, lang: L = 'en'): { ok: true; firstCycle: string; months: number } | { ok: false; field: 'months'; message: string } {
  const firstCycle = cycle.choice === 'next_only' || v.cycle === 'current' ? cycle.default_month : cycle.next_month
  if (v.spread === 'no') return { ok: true, firstCycle: firstCycle.slice(0, 10), months: 1 }
  const raw = v.months.trim()
  if (!/^\d+$/.test(raw)) return { ok: false, field: 'months', message: w('wholeMonths', lang, { a: MIN_MONTHS, b: MAX_MONTHS }) }
  const n = Number(raw)
  if (n < MIN_MONTHS || n > MAX_MONTHS) return { ok: false, field: 'months', message: w('monthsRange', lang, { a: MIN_MONTHS, b: MAX_MONTHS }) }
  return { ok: true, firstCycle: firstCycle.slice(0, 10), months: n }
}

/** The information line shown INSTEAD of the current/next choice when the cycle for the expense period is already published; null when the choice is offered. */
export function cycleNotice(c: CycleInfo, today: Date = new Date(), lang: L = 'en'): string | null {
  if (c.choice !== 'next_only') return null
  const target = monthLabel(c.default_month, lang)
  const thisMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`
  return c.natural_month.slice(0, 7) === thisMonth
    ? w('nextCurrent', lang, { t: target })
    : w('nextOther', lang, { t: target, m: monthLabel(c.natural_month, lang) })
}
/** An extra note when the expense is dated before billing began (it is recovered from the first billing cycle, never from an earlier month). */
export function beforeBillingNote(c: CycleInfo, lang: L = 'en'): string | null {
  return c.before_billing_start ? w('before', lang, { m: monthLabel(c.natural_month, lang) }) : null
}
export const currentLabel = (c: CycleInfo, lang: L = 'en'): string => w(c.default_is_current_month ? 'current' : 'thisExp', lang, { m: monthLabel(c.default_month, lang) })

// PG-L1: words the DATABASE writes into stored names (a bill heading such as "Water charges Dec 2026", a "Deposit: " prefix) are shown in the reader's
// language. Only display changes: the stored record, every published bill and everything a person typed stay exactly as written. Anything that does not match a
// known system pattern is returned unchanged, so a heading an administrator typed ("General maintenance") is never altered.
import type { Lang } from './i18n-shared'

const LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WORDS = {
  water: { en: 'Water charges', te: 'నీటి ఛార్జీలు', hi: 'पानी शुल्क' },
  waterFixed: { en: 'Water fixed charges', te: 'నీటి స్థిర ఛార్జీలు', hi: 'पानी के स्थायी शुल्क' },
  deposit: { en: 'Deposit', te: 'డిపాజిట్', hi: 'जमा राशि' },
  depositRefund: { en: 'Deposit refund', te: 'డిపాజిట్ వాపసు', hi: 'जमा राशि की वापसी' },
} as const

/** "Dec 2026" (PostgreSQL to_char 'Mon YYYY') in the reader's language; null if it is not that form. */
function month(text: string, lang: Lang): string | null {
  const m = /^([A-Z][a-z]{2}) (\d{4})$/.exec(text)
  const i = m ? MON.indexOf(m[1]) : -1
  if (!m || i < 0) return null
  return new Date(Date.UTC(Number(m[2]), i, 1)).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

export function systemLabel(text: string | null | undefined, lang: Lang): string {
  const s = String(text ?? '')
  if (lang === 'en' || !s) return s
  let m = /^Water fixed charges (.+)$/.exec(s)
  if (m) { const mo = month(m[1], lang); if (mo) return `${WORDS.waterFixed[lang]} ${mo}` }
  m = /^Water charges (.+)$/.exec(s)
  if (m) { const mo = month(m[1], lang); if (mo) return `${WORDS.water[lang]} ${mo}` }
  // the prefix is the system's; what follows is the person's own words and stays as typed
  m = /^Deposit refund: ([\s\S]+)$/.exec(s)
  if (m) return `${WORDS.depositRefund[lang]}: ${m[1]}`
  m = /^Deposit: ([\s\S]+)$/.exec(s)
  if (m) return `${WORDS.deposit[lang]}: ${m[1]}`
  return s
}

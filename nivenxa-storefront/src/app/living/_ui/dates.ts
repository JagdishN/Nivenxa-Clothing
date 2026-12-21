import type { Lang } from '@/lib/living/i18n-shared'
import { LOCALE } from './i18n'

// Dates and months as they are shown on screen (docs/living-ui-rules.md): "21 Dec 2026", "Dec 2026" and "December 2026", in the reader's language. Only for showing: what is stored, sent or
// exported keeps its own form. The words come from the date itself, never from the time zone of the server or the browser.
const DASH = '—'
const show = (iso: string, lang: Lang, o: Intl.DateTimeFormatOptions) => {
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? DASH : d.toLocaleDateString(LOCALE[lang], { ...o, timeZone: 'UTC' })
}
/** "21 Dec 2026" of "2026-12-21" (or of anything that starts with it). A dash when there is no date. */
export const dayText = (v: unknown, lang: Lang) => (v ? show(String(v).slice(0, 10), lang, { day: 'numeric', month: 'short', year: 'numeric' }) : DASH)
/** "Dec 2026" of "2026-12" or "2026-12-01"; `long` gives "December 2026". */
export const monthText = (v: unknown, lang: Lang, long = false) => (v ? show(`${String(v).slice(0, 7)}-01`, lang, { month: long ? 'long' : 'short', year: 'numeric' }) : DASH)
/** The name of a month alone: "December" (or "Dec"). `n` is 1 to 12. */
export const monthName = (n: number, lang: Lang, short = false) => show(`2024-${String(n).padStart(2, '0')}-01`, lang, { month: short ? 'short' : 'long' })

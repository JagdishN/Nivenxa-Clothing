// Turns database- and API-originated messages into the reader's language by STABLE CODE (see src/app/living/_ui/text/messages.ts and dbExplain.ts).
// Pure functions: usable on the server and in the browser. Unknown codes always fall back to the original text, so a message is never lost or blank.
import type { Lang } from '@/lib/living/i18n-shared'
import { fill } from '@/app/living/_ui/i18n'
import { APP_EXPLAIN, EXPENSE_CATEGORY, FUND, INCOME_CATEGORY, READINESS, REASON } from '@/app/living/_ui/text/messages'
import { DB_EXPLAIN } from '@/app/living/_ui/text/dbExplain'

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PATTERNS = Object.entries(DB_EXPLAIN).map(([code, e]) => ({ code, re: new RegExp('^' + e.tpl.split('%').map(esc).join('(.+?)') + '$', 'i') }))

/** Recognises a database refusal sentence: { code, params } or null. Used by the API to add details.explanationCode without changing the existing fields. */
export function explainCode(text: string | undefined | null): { code: string; params: string[] } | null {
  if (!text) return null
  const s = text.trim().replace(/\.$/, '')
  for (const p of PATTERNS) { const m = p.re.exec(s); if (m) return { code: p.code, params: m.slice(1) } }
  return null
}
const params = (p: string[] | undefined) => Object.fromEntries((p ?? []).map((v, i) => [`p${i + 1}`, v]))

export type ErrorLike = { message: string; reason?: string; explanation?: string; explanationCode?: string; explanationParams?: string[] }
/** One readable sentence for a failed request: the translated reason, then the translated explanation (or the database's English detail if it is not catalogued). */
export function errorText(e: ErrorLike, lang: Lang): string {
  // English keeps the API's own (often more specific) sentence; Telugu and Hindi use the translated reason
  const reason = lang === 'en' ? e.message : e.reason && e.reason in REASON ? REASON[e.reason as keyof typeof REASON][lang] : REASON.database_error[lang]
  // A refusal the application itself writes (APP_EXPLAIN): English keeps the API's sentence; Telugu and Hindi add the translated explanation
  if (e.explanationCode && e.explanationCode in APP_EXPLAIN) return lang === 'en' ? reason : `${reason} ${APP_EXPLAIN[e.explanationCode as keyof typeof APP_EXPLAIN][lang]}`
  const code = e.explanationCode && DB_EXPLAIN[e.explanationCode] ? e.explanationCode : explainCode(e.explanation)?.code
  const ps = e.explanationCode ? e.explanationParams : explainCode(e.explanation)?.params
  if (code) return `${reason} ${fill(DB_EXPLAIN[code][lang], params(ps))}`
  if (e.explanation) return lang === 'en' ? `${reason} ${e.explanation}` : `${reason} (${REASON.inEnglish[lang]}: ${e.explanation})`
  return reason
}

/** A legacy page's database error (a supabase-js error message) for a flash message: unchanged in English, translated reason plus the explanation otherwise. */
export function dbErrorText(message: string, lang: Lang): string {
  return lang === 'en' ? message : errorText({ message, reason: 'database_error', explanation: message }, lang)
}

export type ReadinessLike = { code: string; message: string; flat_no?: string; serial?: string; count?: number; amount?: number; water_period_status?: string }
const WS: Record<string, keyof typeof READINESS> = { none: 'wsNone', draft: 'wsDraft', prepared: 'wsCalculated', calculated: 'wsCalculated', published: 'wsPublished', collection: 'wsCollection', closed: 'wsClosed' }
/** A readiness item or publish blocker in the reader's language; unknown codes keep the database's sentence. */
export function readinessText(i: ReadinessLike, lang: Lang, money: (n: number) => string = (n) => String(n)): string {
  const e = READINESS[i.code as keyof typeof READINESS]
  if (!e) return i.message
  const status = READINESS[WS[i.water_period_status ?? 'none'] ?? 'wsNone'][lang]
  return fill(e[lang], { flat: i.flat_no ?? '', serial: i.serial ?? '', count: i.count ?? 0, amount: i.amount !== undefined ? money(Number(i.amount)) : '', status })
}
/** A detail worth showing beside a translated readiness item (only where the database sentence carries something the translation does not). */
// calculation_blocked carries the database's refusal: shown through dbErrorText, so a known refusal is translated and any other is labelled as English
export const readinessDetail = (i: ReadinessLike, lang: Lang = 'en'): string | null => (i.code === 'calculation_blocked' ? dbErrorText(i.message, lang) : null)

const sys = <D extends Record<string, Record<Lang, string>>>(d: D) => (code: string | null | undefined, name: string | null | undefined, lang: Lang) =>
  (code && code in d ? d[code as keyof D][lang] : null) ?? String(name ?? code ?? '')
/** System-defined names by code; anything an apartment named itself is shown as typed. */
export const fundName = sys(FUND)
export const expenseCategoryName = sys(EXPENSE_CATEGORY)
export const incomeCategoryName = sys(INCOME_CATEGORY)

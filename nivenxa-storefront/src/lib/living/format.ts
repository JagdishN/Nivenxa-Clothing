import type { PaymentMethod, PaymentStatus } from './types'
import type { Lang } from './i18n-shared'
import { dayInZone, nextDay } from './zoneDates'
import { DATE_LOCALE, fmtWord } from './formatText'

const currencyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const currencyFormatterCompact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function formatCurrency(amount: number): string {
  return currencyFormatter.format(amount)
}

/** Rounded to the nearest rupee, no paise — for headline dashboard tiles only (Overview's Financial Summary). Anywhere money is reconciled (bills, ledgers, receipts) keeps exact paise via formatCurrency. */
export function formatCurrencyCompact(amount: number): string {
  return currencyFormatterCompact.format(amount)
}

/** "20 Dec 2026, 10:42 am" of a recorded instant, in the apartment's zone (region.ts). When the zone is not known the time is UTC and says so; the server's own zone is never used. */
export function formatInstant(iso: string, zone: string | null, lang: Lang = 'en'): string {
  const d = new Date(iso), timeZone = zone ?? 'UTC'
  const text = `${d.toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone })}, ${d.toLocaleTimeString(DATE_LOCALE[lang], { hour: 'numeric', minute: '2-digit', hour12: true, timeZone })}`
  return zone ? text : `${text} UTC`
}

/**
 * "Today, 10:42 AM" / "Yesterday, 3:15 PM" / "12 Sep, 6:05 PM" — Recent Activity's timestamp, from a real created_at. `today` is the apartment's day as the database gives it (getApartmentToday) and
 * `zone` the apartment's zone, so "Today" means today in the apartment (RV-13).
 */
export function formatActivityTimestamp(iso: string, lang: Lang, zone: string | null, today: string): string {
  if (!zone) return formatInstant(iso, null, lang)
  const d = new Date(iso), day = dayInZone(d, zone)
  const time = d.toLocaleTimeString(DATE_LOCALE[lang], { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone })
  if (day === today) return fmtWord(lang, 'today', { time })
  if (nextDay(day) === today) return fmtWord(lang, 'yesterday', { time })
  return `${d.toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric', timeZone: zone })}, ${time}`
}

const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  cheque: 'Cheque',
  other: 'Other',
  advance: 'Advance',
}

/** The method's name; in Telugu or Hindi when a language is given (English stays the default for callers not yet translated). */
export function formatPaymentMethod(method: PaymentMethod, lang: Lang = 'en'): string {
  return lang === 'en' || !(method in PAYMENT_METHOD_LABELS) ? PAYMENT_METHOD_LABELS[method] : fmtWord(lang, method)
}

const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  paid: 'Paid',
  partial: 'Partial',
  unpaid: 'Unpaid',
  not_billed: 'Not billed',
}

export function formatPaymentStatus(status: PaymentStatus, lang: Lang = 'en'): string {
  return lang === 'en' || !(status in PAYMENT_STATUS_LABELS) ? PAYMENT_STATUS_LABELS[status] : fmtWord(lang, status)
}

/**
 * Never render a raw signed balance to anyone — this is the one place that decides what a
 * positive/negative/zero balance actually MEANS in plain language. `reimbursementOwed` is that
 * flat's separate "association owes resident" figure (see getReimbursementBalanceForFlat) — when a
 * negative balance is actually driven by an unsettled reimbursement rather than a plain overpayment,
 * this says so explicitly instead of the generic "Advance available" copy. `audience: 'resident'`
 * says "you"; `audience: 'admin'` (the default) names the flat/resident via `subjectLabel`.
 */
export function formatBalanceMeaning(
  balance: number,
  reimbursementOwed: number,
  options: { audience?: 'resident' | 'admin'; subjectLabel?: string; lang?: Lang } = {}
): string {
  const { audience = 'admin', lang = 'en' } = options
  const subjectLabel = options.subjectLabel ?? (lang === 'en' ? 'resident' : fmtWord(lang, 'resident'))
  if (lang !== 'en') {
    // the same meaning as the English branch below, in the reader's language
    const owesL = (amount: number) => audience === 'resident' ? fmtWord(lang, 'owesYou', { amount: formatCurrency(amount) }) : fmtWord(lang, 'owesSubject', { who: subjectLabel, amount: formatCurrency(amount) })
    const tail = reimbursementOwed > 0.005 ? ` · ${owesL(reimbursementOwed)}` : ''
    if (Math.abs(balance) < 0.005) return `${fmtWord(lang, 'statusPaid')}${tail}`
    if (balance > 0) return `${fmtWord(lang, 'amountDue', { amount: formatCurrency(balance) })}${tail}`
    const adv = formatCurrency(Math.abs(balance))
    if (reimbursementOwed > 0.005) return `${fmtWord(lang, 'statusPaid')} · ${owesL(Math.abs(balance) + reimbursementOwed)} ${fmtWord(lang, 'owesBreakdown', { advance: adv, reimbursement: formatCurrency(reimbursementOwed) })}`
    return fmtWord(lang, 'advanceAvailable', { amount: adv })
  }
  // A reimbursement still owed is shown next to the bill status whenever there is one — a flat
  // whose bill was netted to ₹0 against a reimbursement must not just read "Paid" and hide the
  // balance the association still owes it.
  const owes = reimbursementOwed > 0.005
    ? ` · ${audience === 'resident' ? 'Association owes you' : `Association owes ${subjectLabel}`} ${formatCurrency(reimbursementOwed)}`
    : ''
  if (Math.abs(balance) < 0.005) return `Bill Status: Paid${owes}`
  if (balance > 0) return `Amount due ${formatCurrency(balance)}${owes}`
  const magnitude = formatCurrency(Math.abs(balance))
  // A negative balance is the flat's unused advance (the bill is fully covered); a reimbursement
  // owed is a separate amount on top of it (it is not part of the balance). With both, show one
  // combined "association owes" total plus the breakdown — e.g. 504: ₹27,125.47 advance +
  // ₹2,500 reimbursement = ₹29,625.47. With only an advance, it stays "Advance available".
  if (reimbursementOwed > 0.005) {
    const who = audience === 'resident' ? 'Association owes you' : `Association owes ${subjectLabel}`
    return `Bill Status: Paid · ${who} ${formatCurrency(Math.abs(balance) + reimbursementOwed)} (${magnitude} advance + ${formatCurrency(reimbursementOwed)} reimbursement)`
  }
  return `Advance available ${magnitude}`
}

export function formatMonthLabel(monthDateString: string, lang: Lang = 'en'): string {
  const date = new Date(monthDateString + (monthDateString.length === 7 ? '-01' : ''))
  return date.toLocaleDateString(DATE_LOCALE[lang], { month: 'long', year: 'numeric' })
}

/** First-of-month `YYYY-MM-01` for `date` — the shape every living_* table's `month` column uses. */
export function monthKeyFor(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-01`
}

/** Calendar days in `monthKey`'s month (28-31) — day 0 of the next month is the last day of this one. */
export function daysInMonth(monthKey: string): number {
  const [year, month] = monthKey.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

/** One calendar month before `monthKey` — e.g. "2026-09-01" -> "2026-08-01". */
export function monthBefore(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number)
  return monthKeyFor(new Date(year, month - 2, 1))
}

/**
 * A maintenance period's actual date range, e.g. "1 Aug – 31 Aug 2026" or,
 * spanning a year boundary, "1 Aug 2026 – 31 Jan 2027" — not assumed to be
 * a calendar month. Drops the repeated year when both dates fall in the
 * same one.
 */
export function formatPeriodLabel(periodStart: string, periodEnd: string, lang: Lang = 'en'): string {
  const start = new Date(periodStart)
  const end = new Date(periodEnd)
  const sameYear = start.getFullYear() === end.getFullYear()
  const startLabel = start.toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' })
  const endLabel = end.toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' })
  return `${startLabel} – ${endLabel}`
}

/** Digits-only, best-effort Indian mobile number for a wa.me link — 10 digits gets the country code prepended; anything else that's plausibly already got one is used as-is; anything else means no direct number to share to. */
export function waNumberFor(contact: string | null): string | null {
  if (!contact) return null
  const digits = contact.replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  if (digits.length >= 11 && digits.length <= 15) return digits
  return null
}

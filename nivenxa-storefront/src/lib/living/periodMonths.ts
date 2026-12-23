// RV-05: a billing period is one whole calendar month. Pure date text (YYYY-MM-DD), no clock and no time zone.
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10)
const parts = (date: string) => { const [y, m] = date.split('-').map(Number); return { y, m: m - 1 } }

export const firstOfMonth = (date: string): string => date.slice(0, 7) + '-01'
export const lastOfMonth = (date: string): string => { const { y, m } = parts(date); return iso(y, m + 1, 0) }
export const addMonths = (date: string, n: number): string => { const { y, m } = parts(date); return iso(y, m + n, 1) }
export const isWholeMonth = (start: string, end: string): boolean => start.endsWith('-01') && end === lastOfMonth(start)

/** '2026-09-01' from a form field, or null when it is not the first day of a real month. */
export function monthFromForm(value: unknown): string | null {
  const s = typeof value === 'string' ? value.trim() : ''
  return /^\d{4}-(0[1-9]|1[0-2])-01$/.test(s) ? s : null
}
/** The first whole month that begins after a period ends. */
export const monthAfter = (periodEnd: string): string => addMonths(periodEnd, 1)
/** `count` months from `first` on, leaving out the ones that touch a day in `taken`. */
export function freeMonths(first: string, count: number, taken: readonly { month: string; period_end: string }[]): string[] {
  return Array.from({ length: count }, (_, i) => addMonths(first, i)).filter((m) => !taken.some((t) => t.month <= lastOfMonth(m) && t.period_end >= m))
}
/** Every calendar month a period touches. */
export function monthsOf(start: string, end: string): string[] {
  const out: string[] = []
  for (let m = firstOfMonth(start); m <= end; m = addMonths(m, 1)) out.push(m)
  return out
}

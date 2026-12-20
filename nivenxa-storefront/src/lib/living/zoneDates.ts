// RV-13: pure date and zone helpers (no clock, no database). The zone comes from the apartment (region.ts).
/** 'YYYY-MM-DD' of an instant in a zone. */
export function dayInZone(at: Date, zone: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

/** The day of a recorded instant for a list: the apartment's day, or the UTC day marked "UTC" when the zone is not known. A value that is only a date stays as it is. */
export function dayOf(value: unknown, zone: string | null): string {
  const text = String(value ?? '')
  if (text.length <= 10) return text
  const at = new Date(text)
  if (Number.isNaN(at.getTime())) return text.slice(0, 10)
  return zone ? dayInZone(at, zone) : `${at.toISOString().slice(0, 10)} UTC`
}

/** The instant a local day begins, as an ISO text with its offset: what a filter "from this day" on recorded times needs. Right on days when the clocks change, also where midnight itself is skipped. */
export function startOfDay(day: string, zone: string | null): string {
  const midnight = Date.parse(`${day}T00:00:00Z`)
  if (!zone) return new Date(midnight).toISOString()
  // the first instant that shows this day: within 15 hours before to 15 hours after UTC midnight, found to the minute
  let lo = midnight - 15 * 3600_000, hi = midnight + 15 * 3600_000
  while (hi - lo > 60_000) { const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000; if (dayInZone(new Date(mid), zone) >= day) hi = mid; else lo = mid === lo ? mid + 60_000 : mid }
  return new Date(hi).toISOString()
}
export const dayBefore = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
export const nextDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The first day of the financial year a day is in, and of the one after. */
export function financialYear(today: string, month: number, day: number): { start: string; next: string; previous: string } {
  const p = (n: number) => String(n).padStart(2, '0'), y = Number(today.slice(0, 4)), at = (k: number) => `${k}-${p(month)}-${p(day)}`
  const start = at(y) > today ? y - 1 : y
  return { start: at(start), next: at(start + 1), previous: at(start - 1) }
}

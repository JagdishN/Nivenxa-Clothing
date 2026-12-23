// The months a month control offers, and the month before and after one (pure, tested in tests/unit/living-kit.test.ts). A month is written "2026-12".
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
export const isMonth = (v: unknown): v is string => typeof v === 'string' && MONTH.test(v)
export function shiftMonth(m: string, by: number): string {
  const [y, n] = m.split('-').map(Number), d = new Date(Date.UTC(y, n - 1 + by, 1))
  return d.toISOString().slice(0, 7)
}
/** The months to choose from: newest first, each once. `known` are the months the page already has records of; the month on screen and the current month can always be opened. */
export function monthChoices(known: unknown[], shown: string, current: string): string[] {
  return [...new Set([...known.map((x) => String(x ?? '').slice(0, 7)), shown, current].filter(isMonth))].sort().reverse()
}
/** The months of the header's list: newest first, without gaps, from a year before to a year after the month on screen and the current month, and as far as there are records (`known`). */
export function monthRange(known: unknown[], shown: string, current: string): string[] {
  const all = monthChoices([...known, ...[shown, current].flatMap((m) => [shiftMonth(m, -12), shiftMonth(m, 12)])], shown, current), out = [all[0]], last = all[all.length - 1]
  while (out[out.length - 1] > last) out.push(shiftMonth(out[out.length - 1], -1))
  return out
}

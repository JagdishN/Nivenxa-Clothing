// Dues by age, as of today, for the reports page and the financial-report download.
// Inputs are database rows only: biz_v_bill_dues (each bill's outstanding amount, due status and days overdue, worked out by the database from the
// apartment's own date) and biz_v_flat_money_summary (each flat's total owed taken from the ledger, late charges, other amounts owed, money received
// but not yet applied, and advance held). This module only places each bill's outstanding amount in an age band and checks that the bands, late
// charges and other amounts add up to the ledger total. Amounts are handled in whole paise so the check is exact.

export const DUE_BANDS = ['not_due', 'no_due', '1_30', '31_60', '61_90', '90'] as const
export type DueBand = (typeof DUE_BANDS)[number]
type Row = Record<string, unknown>

export interface DuesLine { id: string; flat: string; bands: Record<DueBand, number>; late: number; other: number; total: number; unapplied: number; advance: number }
export interface DuesAgeing { lines: DuesLine[]; all: DuesLine; difference: number }

const num = (v: unknown) => Number(v ?? 0) || 0
const paise = (v: unknown) => Math.round(num(v) * 100)
const empty = (): Record<DueBand, number> => ({ not_due: 0, no_due: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90': 0 })

export function bandOf(bill: Row): DueBand {
  if (bill.due_status === 'no_due_date') return 'no_due'
  const d = num(bill.days_overdue)
  if (bill.due_status !== 'overdue' || d <= 0) return 'not_due'
  return d <= 30 ? '1_30' : d <= 60 ? '31_60' : d <= 90 ? '61_90' : '90'
}

/** Every amount in the result is in paise. `difference` is zero when the bands, late charges and other amounts equal the ledger total for every flat together. */
export function buildDuesAgeing(bills: Row[], summary: Row[], allLabel: string): DuesAgeing {
  const perFlat = new Map<string, Record<DueBand, number>>()
  for (const b of bills) {
    if (num(b.outstanding) <= 0) continue
    const k = String(b.flat_id), x = perFlat.get(k) ?? empty()
    x[bandOf(b)] += paise(b.outstanding); perFlat.set(k, x)
  }
  const lines: DuesLine[] = summary.map((s) => ({
    id: String(s.flat_id), flat: String(s.flat_no ?? '—'), bands: perFlat.get(String(s.flat_id)) ?? empty(),
    late: paise(s.late_charges), other: paise(s.other_outstanding), total: paise(s.total_outstanding), unapplied: paise(s.unapplied_money), advance: paise(s.advance_available),
  })).filter((l) => l.total !== 0 || l.unapplied !== 0 || DUE_BANDS.some((b) => l.bands[b] !== 0))
    .sort((a, b) => a.flat.localeCompare(b.flat, undefined, { numeric: true }))
  const add = (f: (l: DuesLine) => number) => lines.reduce((a, l) => a + f(l), 0)
  const bands = empty(); for (const b of DUE_BANDS) bands[b] = add((l) => l.bands[b])
  const all: DuesLine = { id: 'all', flat: allLabel, bands, late: add((l) => l.late), other: add((l) => l.other), total: add((l) => l.total), unapplied: add((l) => l.unapplied), advance: add((l) => l.advance) }
  const difference = lines.reduce((a, l) => a + DUE_BANDS.reduce((s, b) => s + l.bands[b], 0) + l.late + l.other - l.total, 0)
  return { lines, all, difference }
}

export const DUE_BAND_EN: Record<DueBand, string> = { not_due: 'Not yet due', no_due: 'No due date', '1_30': '1-30 days overdue', '31_60': '31-60 days overdue', '61_90': '61-90 days overdue', '90': 'More than 90 days overdue' }

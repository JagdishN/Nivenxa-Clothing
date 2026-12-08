import type { Expense, MaintenanceLineItem } from '../types'

// INTERIM expense-recovery rules (the existing "split across months" mechanism), framework-independent and free of side effects: no database, no network,
// no mutation of its inputs. The same instalment arithmetic runs inside the database function living_publish_period (supabase/proposed/
// 20261208100000_living_recovery_atomic_publication.sql); tests/unit/recoveryInstalments.test.ts and the database test prove the two agree.
// This module is a stop-gap until the permanent relational recovery schedule replaces the counters; nothing here persists anything.

/** How a period consumes recovery instalments. The corrected application always inserts 'at_publication'. */
export const RECOVERY_CONSUMPTION_AT_PUBLICATION = 'at_publication' as const

/** Which instalment (1-based) an expense with `months` instalments and `remaining` left is on: k = months - remaining + 1. Null when nothing is open or the counters are inconsistent. */
export function instalmentNumber(months: number | null, remaining: number | null): number | null {
  if (!Number.isInteger(months) || !Number.isInteger(remaining) || (months as number) < 1 || (remaining as number) < 1 || (remaining as number) > (months as number)) return null
  return (months as number) - (remaining as number) + 1
}

const B = (n: number): bigint => BigInt(n)
const MICRO = B(1000000)

/** round half away from zero to 2 decimals of a non-negative exact fraction numerator/denominator (BigInt arithmetic: no floating point). */
function roundHalfUp2(num: bigint, den: bigint): bigint {
  return (B(2) * num * B(100) + den) / (B(2) * den)
}

/** Exact decimal scaling of a JavaScript number that came from a numeric column (at most 6 decimals are kept; more are rejected, never silently rounded). */
function toMicro(amount: number): bigint {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError('amount must be a non-negative finite number')
  const s = amount.toFixed(6)
  if (Number(s) !== amount) throw new RangeError('amount has more than 6 decimal places')
  const [i, f] = s.split('.')
  return BigInt(i) * MICRO + BigInt(f)
}

/**
 * Instalment k of N: round(amount*k/N, 2) - round(amount*(k-1)/N, 2). The N instalments add up to the amount EXACTLY (no rounding drift), and each is within one
 * paisa of amount/N. Returned as a number with two decimals (the unit the application stores amounts in).
 */
export function instalmentAmount(amount: number, months: number, k: number): number {
  if (!Number.isInteger(months) || months < 1 || !Number.isInteger(k) || k < 1 || k > months) throw new RangeError('instalment number out of range')
  const a = toMicro(amount)
  const n = BigInt(months)
  const upTo = (j: bigint) => roundHalfUp2(a * j, n * MICRO)
  const cents = upTo(BigInt(k)) - upTo(BigInt(k - 1))
  return Number(cents) / 100
}

/** Expenses that may be offered in a NEW draft: open (remaining > 0), a real split (months > 0) and NOT voided. A voided expense is never recovered. */
export function eligibleForDraft(expenses: readonly Expense[]): Expense[] {
  return expenses.filter((e) => (e.carry_forward_months ?? 0) > 0 && (e.carry_forward_remaining ?? 0) > 0 && !e.voided_at)
}

/**
 * The instalment lines a new draft should carry, merged by label (an existing line with the same label gets the amount added, otherwise a new line is appended), exactly
 * as before, but PURE: the counters are not touched here. They are consumed only when the period is published (living_publish_period). Returns new arrays; the input line
 * items are not mutated. `skipped` lists expenses with inconsistent counters, which are left out and reported rather than guessed.
 */
export function buildRecoveryLines(
  base: readonly MaintenanceLineItem[],
  expenses: readonly Expense[],
  round2: (n: number) => number
): { lineItems: MaintenanceLineItem[]; included: { expenseId: string; instalmentNo: number; of: number; amount: number }[]; skipped: string[] } {
  const lineItems = base.map((l) => ({ ...l }))
  const included: { expenseId: string; instalmentNo: number; of: number; amount: number }[] = []
  const skipped: string[] = []
  const totals = new Map<string, number>()
  for (const e of eligibleForDraft(expenses)) {
    const label = (e.category || e.description).trim()
    const k = instalmentNumber(e.carry_forward_months, e.carry_forward_remaining)
    if (!label || k === null) { skipped.push(e.id); continue }
    const amount = instalmentAmount(e.amount, e.carry_forward_months as number, k)
    included.push({ expenseId: e.id, instalmentNo: k, of: e.carry_forward_months as number, amount })
    totals.set(label, round2((totals.get(label) ?? 0) + amount))
  }
  for (const [label, amount] of totals) {
    const existing = lineItems.find((item) => item.description.trim().toLowerCase() === label.toLowerCase())
    if (existing) existing.amount = round2(existing.amount + amount)
    else lineItems.push({ description: label, amount: round2(amount), comment: '', category: '' })
  }
  return { lineItems, included, skipped }
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRecoveryLines, eligibleForDraft, instalmentAmount, instalmentNumber } from '../../src/lib/living/recovery/instalments'
import { round2 } from '../../src/lib/living/billing'
import type { Expense, MaintenanceLineItem } from '../../src/lib/living/types'

// Pure rules of the interim expense-recovery correction. No database, no network. The database function applies the same arithmetic
// (tests/db-real/living-recovery-publication-test.cjs proves the two agree on random cases against real PostgreSQL).

const exp = (o: Partial<Expense>): Expense => ({ id: 'e1', apartment_id: 'a', maintenance_month_id: 'm', expense_date: '2026-01-01', category: 'Lift repair', description: 'Lift', amount: 20000, paid_to: null, method: 'cash', reference_note: null, carry_forward_months: 3, carry_forward_remaining: 3, paid_by: 'association', resident_flat_id: null, receipt_path: null, expense_notes: null, approved_by: null, approved_at: null, source: 'manual', source_ref: null, is_recurring: null, voided_at: null, voided_by: null, ...o } as Expense)
const cents = (n: number) => Math.round(n * 100)

test('instalments add up to the amount EXACTLY for N = 1..24 and awkward amounts (no rounding drift)', () => {
  for (const amount of [20000, 100, 0.01, 0.05, 999.99, 1234.56, 7, 33333.33, 1, 12345678.9]) {
    for (let n = 1; n <= 24; n++) {
      let sum = 0
      for (let k = 1; k <= n; k++) sum += cents(instalmentAmount(amount, n, k))
      assert.equal(sum, cents(amount), `amount ${amount} over ${n}`)
    }
  }
})

test('each instalment is within one paisa of amount / N; 20000 / 3 is 6666.67, 6666.66, 6666.67 = 20000.00 (the old code billed 20000.01)', () => {
  assert.deepEqual([1, 2, 3].map((k) => instalmentAmount(20000, 3, k)), [6666.67, 6666.66, 6666.67])
  assert.equal(cents(instalmentAmount(20000, 3, 1) * 3), 2000001) // the OLD per-cycle value times three shows the drift the new rule removes
  for (let n = 1; n <= 12; n++) for (let k = 1; k <= n; k++) assert.ok(Math.abs(cents(instalmentAmount(1000.01, n, k)) - 100001 / n) <= 1.0001)
})

test('equal split is exact when it divides evenly; N = 1 is the whole amount', () => {
  assert.deepEqual([1, 2, 3, 4].map((k) => instalmentAmount(20000, 4, k)), [5000, 5000, 5000, 5000])
  assert.equal(instalmentAmount(123.45, 1, 1), 123.45)
})

test('invalid inputs are refused, never rounded silently', () => {
  assert.throws(() => instalmentAmount(-1, 3, 1), RangeError)
  assert.throws(() => instalmentAmount(100, 3, 4), RangeError)
  assert.throws(() => instalmentAmount(100, 0, 1), RangeError)
  assert.throws(() => instalmentAmount(0.1234567, 3, 1), RangeError)
  assert.throws(() => instalmentAmount(NaN, 3, 1), RangeError)
})

test('instalment number: k = months - remaining + 1; inconsistent counters give null', () => {
  assert.equal(instalmentNumber(3, 3), 1)
  assert.equal(instalmentNumber(3, 1), 3)
  assert.equal(instalmentNumber(3, 0), null)
  assert.equal(instalmentNumber(3, 4), null)
  assert.equal(instalmentNumber(null, 2), null)
  assert.equal(instalmentNumber(2.5, 1), null)
})

test('eligible for a draft: open, a real split, and NOT voided', () => {
  const list = [exp({ id: 'a' }), exp({ id: 'b', voided_at: '2026-02-01T00:00:00Z' }), exp({ id: 'c', carry_forward_remaining: null }), exp({ id: 'd', carry_forward_months: null }), exp({ id: 'e', carry_forward_remaining: 0 })]
  assert.deepEqual(eligibleForDraft(list).map((x) => x.id), ['a'])
})

test('building draft lines is PURE: inputs are not mutated and no counter changes (a draft consumes nothing)', () => {
  const expenses = [exp({ id: 'a', carry_forward_remaining: 2 })]
  const base: MaintenanceLineItem[] = [{ description: 'Lift repair', amount: 100, comment: 'x', category: '' }]
  const snapshotE = JSON.stringify(expenses), snapshotB = JSON.stringify(base)
  const r = buildRecoveryLines(base, expenses, round2)
  assert.equal(JSON.stringify(expenses), snapshotE)
  assert.equal(JSON.stringify(base), snapshotB)
  assert.equal(r.lineItems[0].amount, 100 + 6666.66) // k = 2 of 3
  assert.deepEqual(r.included, [{ expenseId: 'a', instalmentNo: 2, of: 3, amount: 6666.66 }])
  // calling it again gives the identical result: nothing was consumed
  assert.deepEqual(buildRecoveryLines(base, expenses, round2), r)
})

test('lines merge by label (case-insensitive) or are appended; voided and inconsistent expenses are left out and reported', () => {
  const expenses = [exp({ id: 'a', amount: 3000, carry_forward_months: 3, carry_forward_remaining: 3 }), exp({ id: 'b', category: 'lift repair', amount: 600, carry_forward_months: 3, carry_forward_remaining: 3 }), exp({ id: 'v', voided_at: '2026-01-01T00:00:00Z' }), exp({ id: 'bad', carry_forward_months: 2, carry_forward_remaining: 5 })]
  const r = buildRecoveryLines([{ description: 'Watchman', amount: 5000, comment: '', category: '' }], expenses, round2)
  assert.deepEqual(r.lineItems.map((l) => [l.description, l.amount]), [['Watchman', 5000], ['Lift repair', 1200]]) // 1000 + 200
  assert.deepEqual(r.skipped, ['bad'])
  assert.deepEqual(r.included.map((i) => i.expenseId), ['a', 'b'])
})

test('property: sequential publications of any expense add up to its amount (random amounts and N)', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let i = 0; i < 2000; i++) {
    const amount = Math.round(rnd() * 5_000_000) / 100
    const n = 1 + Math.floor(rnd() * 36)
    let rem = n
    let sum = 0
    while (rem > 0) { sum += cents(instalmentAmount(amount, n, instalmentNumber(n, rem) as number)); rem-- }
    assert.equal(sum, cents(amount))
  }
})

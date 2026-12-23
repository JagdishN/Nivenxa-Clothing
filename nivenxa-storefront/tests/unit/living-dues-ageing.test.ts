import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bandOf, buildDuesAgeing } from '../../src/lib/living/duesAgeing'

const bill = (flat: string, outstanding: number, due_status: string, days_overdue = 0) => ({ flat_id: flat, outstanding, due_status, days_overdue })
const flat = (id: string, no: string, x: Partial<Record<string, number>> = {}) => ({ flat_id: id, flat_no: no, total_outstanding: 0, late_charges: 0, other_outstanding: 0, unapplied_money: 0, advance_available: 0, ...x })

test('bands follow the database days overdue: edges at 30, 60 and 90', () => {
  assert.equal(bandOf(bill('a', 1, 'not_yet_due')), 'not_due')
  assert.equal(bandOf(bill('a', 1, 'no_due_date')), 'no_due')
  assert.equal(bandOf(bill('a', 1, 'overdue', 1)), '1_30')
  assert.equal(bandOf(bill('a', 1, 'overdue', 30)), '1_30')
  assert.equal(bandOf(bill('a', 1, 'overdue', 31)), '31_60')
  assert.equal(bandOf(bill('a', 1, 'overdue', 60)), '31_60')
  assert.equal(bandOf(bill('a', 1, 'overdue', 61)), '61_90')
  assert.equal(bandOf(bill('a', 1, 'overdue', 90)), '61_90')
  assert.equal(bandOf(bill('a', 1, 'overdue', 91)), '90')
  assert.equal(bandOf(bill('a', 1, 'overdue', 0)), 'not_due', 'overdue with zero days is not placed in an overdue band')
})

test('bands, late charges and other amounts add up to the ledger total; settled bills are left out; amounts are exact in paise', () => {
  const bills = [bill('f1', 1000.1, 'overdue', 45), bill('f1', 500.2, 'not_yet_due'), bill('f1', 0, 'settled'), bill('f2', 2000, 'overdue', 120)]
  const summary = [flat('f1', '101', { total_outstanding: 1800.3, late_charges: 100, other_outstanding: 200 }), flat('f2', '102', { total_outstanding: 2000, unapplied_money: 300 }), flat('f3', '103')]
  const r = buildDuesAgeing(bills, summary, 'All flats')
  assert.deepEqual(r.lines.map((l) => l.flat), ['101', '102'], 'a flat that owes nothing and holds nothing is not listed')
  assert.equal(r.lines[0].bands['31_60'], 100010)
  assert.equal(r.lines[0].bands.not_due, 50020)
  assert.equal(r.lines[1].bands['90'], 200000)
  assert.equal(r.all.total, 380030)
  assert.equal(r.all.unapplied, 30000, 'money received but not applied is kept apart, never taken off what is owed')
  assert.equal(r.difference, 0)
})

test('a split that does not add up to the ledger total is reported, not hidden', () => {
  const r = buildDuesAgeing([bill('f1', 900, 'overdue', 10)], [flat('f1', '101', { total_outstanding: 1000 })], 'All flats')
  assert.equal(r.difference, -10000)
})

test('flats sort by number, not as text', () => {
  const r = buildDuesAgeing([], [flat('a', '1002', { total_outstanding: 1 }), flat('b', '204', { total_outstanding: 1 }), flat('c', '31', { total_outstanding: 1 })], 'All')
  assert.deepEqual(r.lines.map((l) => l.flat), ['31', '204', '1002'])
})

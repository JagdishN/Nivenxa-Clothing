import { test } from 'node:test'
import assert from 'node:assert/strict'
import { managerModel, residentModel, type Workspace } from '../../src/lib/living/dashboard'
import { setupChecks, type SetupRow } from '../../src/lib/living/onboarding'

// Fixture rows shaped like biz_v_flat_money_summary, biz_v_bill_adjustments and biz_v_resident_payments. The acceptance database has no automatic
// adjustments yet, so these are the checks that the resident's home shows them: the right lines, from the view's own amounts, never recalculated.
const summary = {
  flat_no: 'A-101', current_month: '2026-12-01', current_billed: '3200.00', current_paid: '1700.00', current_outstanding: '1500.00', current_due_date: '2026-12-10',
  previous_outstanding: '800.00', previous_bills_unpaid: 1, other_outstanding: '0', total_outstanding: '2300.00', payments_confirmed: '41000.00',
  advance_available: '500.00', owed_to_flat: '0', deposits_held: '2000.00', unapplied_money: '0', late_charges_in_use: true, late_charges: '50.00', overdue_bills: 0,
  last_payment_date: '2026-11-05', last_payment_amount: '3100.00', last_receipt_id: 'r1', last_receipt_no: 'RC-0042',
}
const adj = [
  { adjustment_id: 'a1', billing_month: '2026-12-01', source: 'advance', opening_balance: '1500.00', amount: '1000.00', closing_balance: '500.00', reversed: false, created_at: '2026-12-01T10:00:00Z' },
  { adjustment_id: 'a2', billing_month: '2026-12-01', source: 'reimbursement', expense_id: 'e1', expense_description: 'Plumber paid by resident', opening_balance: '700.00', amount: '700.00', closing_balance: '0.00', reversed: false, created_at: '2026-12-01T10:00:01Z' },
  { adjustment_id: 'a0', billing_month: '2026-11-01', source: 'advance', opening_balance: '2000.00', amount: '500.00', closing_balance: '1500.00', reversed: true, created_at: '2026-11-01T10:00:00Z' },
]
const pays = [
  { payment_id: 'p1', paid_date: '2026-11-05', amount: '3100.00', method: 'upi', status: 'posted' },
  { payment_id: 'p2', paid_date: '2026-12-01', amount: '1000.00', method: 'advance', status: 'posted' },
  { payment_id: 'p3', paid_date: '2026-10-04', amount: '3000.00', method: 'bank_transfer', status: 'reversed' },
]

test('resident home: payable, this bill and its automatic adjustments come straight from the views', () => {
  const m = residentModel(summary, adj, pays)
  assert.equal(m.flatNo, 'A-101')
  assert.equal(m.payable, 2300)
  assert.deepEqual(m.status, { kind: 'due', date: '2026-12-10' })
  assert.equal(m.current?.billed, 3200); assert.equal(m.current?.paidOrAdjusted, 1700); assert.equal(m.current?.stillDue, 1500)
  // only this month's, not reversed, adjustments sit under the current bill; each keeps its own amount
  assert.deepEqual(m.current?.adjustments.map((a) => [a.source, a.amount]), [['reimbursement', 700], ['advance', 1000]])
  assert.deepEqual(m.previous, { amount: 800, bills: 1 })
  assert.equal(m.other, null); assert.equal(m.late, 50)
})
test('resident home: the adjustment history keeps balance before, amount and balance after, newest first, reversed ones marked', () => {
  const m = residentModel(summary, adj, pays)
  assert.deepEqual(m.adjustments.map((a) => a.id), ['a2', 'a1', 'a0'])
  const a1 = m.adjustments.find((a) => a.id === 'a1')!
  assert.deepEqual([a1.opening, a1.amount, a1.closing], [1500, 1000, 500])
  assert.equal(m.adjustments.find((a) => a.id === 'a2')!.detail, 'Plumber paid by resident')
  assert.equal(m.adjustments.find((a) => a.id === 'a0')!.reversed, true)
})
test('resident home: balances held list only what is held; payments list leaves out adjustments', () => {
  const m = residentModel(summary, adj, pays)
  assert.deepEqual(m.held, [{ key: 'advanceLeft', amount: 500 }, { key: 'deposits', amount: 2000 }])
  assert.deepEqual(m.payments.map((p) => [p.id, p.reversed]), [['p1', false], ['p3', true]])
  assert.equal(m.totalConfirmed, 41000)
  assert.deepEqual(m.receipt, { id: 'r1', no: 'RC-0042' })
})
test('resident home: overdue wins over due date; nothing owed shows no status', () => {
  assert.deepEqual(residentModel({ ...summary, overdue_bills: 2 }, [], []).status, { kind: 'overdue', n: 2 })
  assert.deepEqual(residentModel({ ...summary, total_outstanding: '0' }, [], []).status, { kind: 'none' })
  assert.equal(residentModel({ flat_no: '1' }, [], []).current, null)
})

const fullSetup: SetupRow = { blocks: 0, flats: 12, flats_without_area: 0, flats_without_responsible: 0, treasurers: 1, bank_accounts: 1, regional_settings: true }
const dash = { today: '2026-12-14', bank_balance: '86000', cash_balance: '1200', current_billed: '40000', current_collected: '30000', current_outstanding: '10000', previous_outstanding: '2500', overdue_bills: 0, overdue_outstanding: '0', vendor_liabilities: '0', reimbursement_liabilities: '2100', resident_advances: '15400', pending_expense_approvals: 0, pending_change_requests: 0, meter_health: { faults_overdue: 0, faults_reported: 0, faults_confirmed: 0 } }
const published: Workspace = { steps: [{ step: 'water', blockers: 0 }], can_publish: false, maintenance: { calculation: 'published' } }

test('set-up checks: area is optional unless flats share costs by area; blocks and treasurer are optional', () => {
  const c = setupChecks({ ...fullSetup, flats_without_area: 3 }, 1, 'equal')
  assert.equal(c.find((x) => x.key === 'area')!.optional, true)
  assert.equal(setupChecks(fullSetup, 1, 'weighted').find((x) => x.key === 'area')!.optional, false)
  assert.equal(c.filter((x) => !x.optional).every((x) => x.done), true)
  assert.equal(setupChecks(null, 0, 'equal').filter((x) => !x.optional && x.done).length, 0)
})
test('managers overview: a finished apartment with published billing has nothing to attend to; collection share from the view amounts', () => {
  const m = managerModel(dash, published, setupChecks(fullSetup, 3, 'equal'), '2026-12-01')
  assert.deepEqual(m.attention, [])
  assert.equal(m.next.text, 'nextCollect')
  assert.equal(m.collection.pct, 75)
  assert.deepEqual(m.money, { bank: 86000, cash: 1200 })
  assert.deepEqual(m.owes, { vendors: 0, reimbursements: 2100, advances: 15400 })
})
test('managers overview: attention is ordered set-up, billing, decisions, overdue, meters; next step follows the first', () => {
  const ws: Workspace = { steps: [{ step: 'water', blockers: 2 }, { step: 'maintenance', blockers: 1 }], can_publish: false, maintenance: { calculation: 'draft' } }
  const m = managerModel({ ...dash, pending_expense_approvals: 2, pending_change_requests: 1, overdue_bills: 3, overdue_outstanding: '4500', meter_health: { faults_overdue: 1, faults_reported: 1, faults_confirmed: 0 } }, ws, setupChecks({ ...fullSetup, bank_accounts: 0 }, 0, 'equal'), '2026-12-01')
  assert.deepEqual(m.attention.map((a) => [a.key, a.tone]), [['setup', 'warn'], ['billing', 'bad'], ['decisions', 'warn'], ['overdue', 'bad'], ['meters', 'bad']])
  assert.deepEqual(m.attention[0].vars, { done: 3, total: 5 })
  assert.equal(m.attention[1].vars.n, 3)
  assert.equal(m.next.href, '/living/start')
  assert.equal(managerModel(dash, { ...ws, steps: [] , can_publish: true }, setupChecks(fullSetup, 3, 'equal'), '2026-12-01').attention[0].text, 'aBillingReady')
  assert.equal(managerModel({ ...dash, current_billed: '0' }, published, setupChecks(fullSetup, 3, 'equal'), '2026-12-01').collection.pct, null)
})

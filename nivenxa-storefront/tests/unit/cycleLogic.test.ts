import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateOperation } from '@nivenxa/validation'
import { resolvePlan, cycleNotice, beforeBillingNote, currentLabel, monthLabel, DEFAULT_RECOVERY, type CycleInfo } from '../../src/lib/living/cycleLogic'

const base: CycleInfo = { expense_month: '2026-12-01', billing_started: true, billing_start: '2026-10-01', natural_month: '2026-12-01', natural_published: false, default_month: '2026-12-01', next_month: '2027-01-01', choice: 'current_next', default_is_current_month: true, before_billing_start: false }
const TODAY = new Date(Date.UTC(2026, 11, 8))

test('open cycle: current goes to the default month, next to the following month; spread needs 2 to 24 whole months', () => {
  assert.deepEqual(resolvePlan(base, DEFAULT_RECOVERY), { ok: true, firstCycle: '2026-12-01', months: 1 })
  assert.deepEqual(resolvePlan(base, { ...DEFAULT_RECOVERY, cycle: 'next' }), { ok: true, firstCycle: '2027-01-01', months: 1 })
  assert.deepEqual(resolvePlan(base, { cycle: 'current', spread: 'yes', months: '4' }), { ok: true, firstCycle: '2026-12-01', months: 4 })
  for (const bad of ['1', '25', '0', '-3', '2.5', '']) assert.equal(resolvePlan(base, { cycle: 'current', spread: 'yes', months: bad }).ok, false)
})
test('published cycle: only the default month is possible whatever the radio says', () => {
  const pub: CycleInfo = { ...base, natural_published: true, default_month: '2027-01-01', next_month: '2027-02-01', choice: 'next_only', default_is_current_month: false }
  assert.equal(resolvePlan(pub, { ...DEFAULT_RECOVERY, cycle: 'next' }).ok && (resolvePlan(pub, { ...DEFAULT_RECOVERY, cycle: 'next' }) as { firstCycle: string }).firstCycle, '2027-01-01')
  assert.equal(cycleNotice(pub, TODAY), 'This expense will be included in the next billing cycle — January 2027, as the current cycle has already been published.')
})
test('delayed billing and year transition wording: the expense month names the published cycle when it is not the current month', () => {
  const old: CycleInfo = { ...base, expense_month: '2026-10-01', natural_month: '2026-10-01', natural_published: true, default_month: '2026-11-01', next_month: '2026-12-01', choice: 'next_only', default_is_current_month: false }
  assert.equal(cycleNotice(old, TODAY), 'This expense will be included in the next billing cycle — November 2026, as the billing cycle for October 2026 has already been published.')
  const yr: CycleInfo = { ...base, natural_month: '2026-12-01', natural_published: true, default_month: '2027-01-01', choice: 'next_only', default_is_current_month: false }
  assert.match(cycleNotice(yr, TODAY) ?? '', /January 2027, as the current cycle/)
  assert.equal(cycleNotice(base, TODAY), null)
})
test('expenses dated before billing began: a note, never an earlier month; labels say current only when it is the current month', () => {
  const pre: CycleInfo = { ...base, expense_month: '2026-06-01', natural_month: '2026-12-01', before_billing_start: true, billing_started: false }
  assert.match(beforeBillingNote(pre) ?? '', /dated before billing began.*December 2026, the first billing cycle/)
  assert.equal(beforeBillingNote(base), null)
  assert.equal(currentLabel(base), 'Current billing cycle (December 2026)')
  assert.equal(currentLabel({ ...base, default_month: '2026-10-01', default_is_current_month: false }), 'Billing cycle for this expense (October 2026)')
  assert.equal(monthLabel('2027-01-01'), 'January 2027')
})
test('the cycle options operation needs an expense date and calls one database function', () => {
  assert.ok(validateOperation('expense/cycle-options', { expenseDate: '2026-12-28' }).ok)
  assert.ok(!validateOperation('expense/cycle-options', {}).ok && !validateOperation('expense/cycle-options', { expenseDate: 'tomorrow' }).ok)
})

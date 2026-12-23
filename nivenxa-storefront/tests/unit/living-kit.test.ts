import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { isMonth, monthChoices, shiftMonth } from '../../src/app/living/_ui/months'
import { dayText, monthText } from '../../src/app/living/_ui/dates'
import { withMonth } from '../../src/app/living/_ui/nav'

test('the month before and after, also across a year', () => {
  assert.equal(shiftMonth('2026-12', 1), '2027-01')
  assert.equal(shiftMonth('2026-01', -1), '2025-12')
  assert.equal(shiftMonth('2024-03', -1), '2024-02')
})
test('a month is written 2026-12 and nothing else', () => {
  assert.ok(isMonth('2026-12'))
  for (const x of ['2026-13', '2026-00', '2026-1', '2026-12-01', '', null, undefined]) assert.ok(!isMonth(x), String(x))
})
test('the list of months: newest first, each once, with the month on screen and the current one, and nothing that is not a month', () => {
  assert.deepEqual(monthChoices(['2026-10-01', '2026-11', '2026-10', null, 'x'], '2026-09', '2026-12'), ['2026-12', '2026-11', '2026-10', '2026-09'])
  assert.deepEqual(monthChoices([], '2026-12', '2026-12'), ['2026-12'])
})
test('dates as they are shown, in each language, whatever the time zone of the computer', () => {
  assert.equal(dayText('2026-12-21', 'en'), '21 Dec 2026')
  assert.equal(dayText('2026-12-21T23:30:00+00:00', 'en'), '21 Dec 2026')
  assert.equal(monthText('2026-12', 'en'), 'Dec 2026')
  assert.equal(monthText('2026-12-01', 'en', true), 'December 2026')
  for (const lang of ['te', 'hi'] as const) { assert.match(dayText('2026-12-21', lang), /21.*2026/); assert.notEqual(monthText('2026-12', lang), 'Dec 2026') }
})
test('no date is a dash, never "Invalid Date"', () => {
  for (const x of [null, undefined, '', 'nonsense']) assert.equal(dayText(x, 'en'), '—')
  assert.equal(monthText(null, 'en'), '—')
})
test('the chosen month goes along between pages that have one, and nowhere else', () => {
  assert.equal(withMonth('/living/bills', '/living/finance/water', '2026-11'), '/living/bills?month=2026-11')
  assert.equal(withMonth('/living/finance/late-charges', '/living/finance/water', '2026-11'), '/living/finance/late-charges')
  assert.equal(withMonth('/living/bills', '/living/home', '2026-11'), '/living/bills')
  assert.equal(withMonth('/living/bills', '/living/finance/water', null), '/living/bills')
  assert.equal(withMonth('/living/bills', '/living/finance/water', '2026-11-01"><'), '/living/bills')
  // the earlier Water page keeps whole dates in its address
  assert.equal(withMonth('/living/water', '/living/bills', '2026-11'), '/living/water')
})

// The pages that have been redesigned with the shared components. An earlier component on one of them would bring back the old look.
const ROOT = path.join(__dirname, '../../src/app/living/(dashboard)')
const DONE = ['home/page.tsx', 'home/ManagerHome.tsx', 'home/ResidentHome.tsx', 'finance/billing/page.tsx', 'finance/billing/BillingClient.tsx', 'finance/water/page.tsx', 'finance/water/WaterSetup.tsx', 'finance/water/BulkReadings.tsx', 'finance/water/ChargePreview.tsx',
  'finance/water/FaultClient.tsx', 'finance/water/MeterFaults.tsx', 'finance/water/UtilityFaults.tsx', 'finance/maintenance/page.tsx', 'finance/adjustments/page.tsx', 'finance/late-charges/page.tsx', 'bills/page.tsx', 'bills/BillsList.tsx', 'billing/page.tsx', 'billing/Summary.tsx',
  'maintenance/page.tsx', 'maintenance/ExtendPeriodForm.tsx', 'maintenance/PeriodMonthForm.tsx', 'maintenance/PublishButton.tsx', 'water/page.tsx', 'water/ReadingsTable.tsx', 'InviteResidentButton.tsx']
const OLD = /\bs\.(btn\w*|linkBtn|tableWrap)\b|\btheme\.(button\w*|pill\w*|table\w*|filterChip\w*|iconButton\w*)\b|\b(DataTable|EmptyState|PageHeader)\b|YYYY-MM/
for (const f of DONE) {
  test(`${f} uses the shared components only`, () => {
    const lines = readFileSync(path.join(ROOT, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && OLD.test(l))
    assert.deepEqual(lines, [])
  })
}

test('both sides of a decision stand side by side, never behind the arrow of a split button', () => {
  const root = 'src/app/living', files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.tsx'))
  for (const f of files) for (const part of readFileSync(path.join(root, f), 'utf8').split('<SplitButton').slice(1)) {
    const end = part.search(/\]\} \/>/), own = part.slice(0, end < 0 ? 600 : end)
    assert.ok(!/t\('(reject|approve|decline)'\)|\/decide/.test(own), `${f}: a decision is behind a split button`)
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { monthRange } from '../../src/app/living/_ui/months'
import { navTitle } from '../../src/app/living/_ui/nav'
import { BILLING } from '../../src/app/living/_ui/text/billing'
import { CHARGE_NEEDS, CHARGE_WAYS, waysWith } from '../../src/app/living/(dashboard)/finance/billing/charge'

const read = (f: string) => readFileSync(path.join(__dirname, '..', '..', 'src', 'app', 'living', f), 'utf8')

test('the month list: newest first, without gaps, a year either side of the month on screen and of the current month', () => {
  const m = monthRange([], '2026-12', '2026-12')
  assert.equal(m[0], '2027-12'); assert.equal(m.at(-1), '2025-12'); assert.equal(m.length, 25); assert.equal(new Set(m).size, 25)
  assert.deepEqual([...m].sort().reverse(), m)
})
test('the month list goes on from any month, as the arrows did, and reaches every month with records', () => {
  assert.equal(monthRange([], '2028-03', '2026-12')[0], '2029-03')
  assert.ok(monthRange([], '2028-03', '2026-12').includes('2026-12'))
  assert.equal(monthRange(['2023-04-01', null, 'x'], '2026-12', '2026-12').at(-1), '2023-04')
})
test('each way of sharing asks for what its calculation needs, and nothing else', () => {
  assert.deepEqual(waysWith('total'), ['equal', 'area', 'consumption', 'hybrid'])
  assert.deepEqual(waysWith('amountPerFlat'), ['fixed'])
  assert.deepEqual(waysWith('equalShare'), ['hybrid'])
  assert.deepEqual(CHARGE_NEEDS.flat_type, [])
  for (const w of CHARGE_WAYS) for (const lang of ['en', 'te', 'hi'] as const) assert.ok(BILLING[`m_${w}`][lang])
})
test('the tab and the page are called "Prepare bills" in every language, and no text on the page says "(s)"', () => {
  assert.equal(navTitle('en', 'monthlyBilling'), 'Prepare bills')
  for (const lang of ['te', 'hi'] as const) assert.notEqual(navTitle(lang, 'monthlyBilling'), 'Prepare bills')
  for (const [k, v] of Object.entries(BILLING)) assert.ok(!/\(s\)/.test(v.en), k)
})
test('one count and many read correctly', () => {
  for (const k of ['itemOne', 'resolveFirstOne', 'missingNoticesOne', 'recoveryDueOne', 'noPlanOne'] as const) assert.match(BILLING[k].en, /\b1 [a-z]+/)
})
test('the header month has no transform around it, so that its open list is placed against the window', () => {
  const css = read('_ui/AppShell.module.scss').match(/\[data-page-head\] \{[\s\S]*?\n\}/)?.[0] ?? ''
  assert.ok(css.includes('position: fixed')); assert.ok(!/^ {2}transform/m.test(css))
})

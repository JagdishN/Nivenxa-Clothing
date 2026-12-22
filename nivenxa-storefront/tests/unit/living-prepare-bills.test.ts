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
test('every step has its row under the tabs, before the step line; step 2 draws its own, and steps 3 and 5 keep their buttons where they are', () => {
  const page = read('(dashboard)/finance/billing/page.tsx'), client = read('(dashboard)/finance/billing/BillingClient.tsx'), bulk = read('(dashboard)/finance/water/BulkReadings.tsx')
  assert.ok(page.includes('{ownLayout ? content : <>{bar}{lead}{content}</>}'), 'the row comes before the steps')
  assert.ok(/bar = <StepMark [^\n]*step="common_maintenance"[^\n]*bar=\{barOf\('common_maintenance'\)\}/.test(page), 'step 1: Save progress and Mark step complete in the row')
  assert.ok(/bar = <CalculateControl [^\n]*bar=\{barOf\('calculate'\)\}/.test(page), 'step 4: Calculate in the row')
  assert.ok(/<StepMark [^\n]*step="water_supply"(?![^\n]*bar=)/.test(page), 'step 3 keeps its buttons, beside Record water supply')
  assert.ok(/<PublishMonth /.test(page) && !/bar = <PublishMonth/.test(page), 'step 5 keeps Publish, Excel and PDF where they are')
  assert.ok(!client.includes('where={where}') && !/StepBar where=\{where\} label/.test(client), 'no bar at the end of the page')
  assert.ok(bulk.includes('<StepBar where={step.where}') && bulk.indexOf('<StepBar') < bulk.indexOf('{lead}'), 'step 2: its row, then the steps')
})
test('step 2: the primary button follows the state, and nothing becomes possible that is blocked today', () => {
  const bulk = read('(dashboard)/finance/water/BulkReadings.tsx')
  // the same rule as before decides whether the readings can be confirmed
  assert.ok(bulk.includes("const canCommit = !!rep && !changed && nErr === 0 && (nWarn === 0 || confirmWarn) && !rep.locked && unreviewed === 0"))
  assert.ok(bulk.includes("disabled={!canCommit || busy} aria-haspopup=\"dialog\""), 'Confirm all readings opens its confirmation, and only when allowed')
  assert.ok(bulk.includes("if (!rep || changed || pendingN === 0) primary ="), 'unchecked or changed readings: Check readings')
  assert.ok(bulk.includes("disabled={mark.busy || step.blockers > 0}"), 'Mark step complete waits for the step\'s blockers, as before')
  assert.ok(bulk.includes("if (step && complete && pendingN === 0) secondary ="), 'a completed step: Reopen only')
  assert.ok(bulk.includes("disabled: mark.busy || step.marked === 'in_progress'"), 'Save progress as before')
  assert.ok(bulk.includes("{!changed && pendingN > 0 ? <button type=\"button\" className={buttonClass('text')} disabled={busy} onClick={() => void call(false)}>{t('checkBtn')}</button>"), 'while Confirm all readings is the primary, the readings can still be checked again, as before')
})

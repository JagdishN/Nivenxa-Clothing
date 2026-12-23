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
  assert.ok(/bar = <CalculateControl [^\n]*bar=\{\{ where, name: stepLabel\(t, 'calculate'\)/.test(page), 'step 4: Calculate in the row')
  assert.ok(/bar = <StepMark [^\n]*step="water_supply"[^\n]*bar=\{\{ where/.test(page), 'step 3: Save progress and Mark step complete in the row')
  assert.ok(/: <PublishMonth [^\n]*bar=\{reviewBar\} download=\{files\}/.test(page) && /<StepBar \{\.\.\.reviewBar\}[^\n]*<SplitButton kind="secondary" actions=\{files\}/.test(page), 'step 5: Publish and the downloads in the row; a published month keeps only the downloads')
  assert.ok(/if \(bar\) return \([\s\S]*<Why id=\{whyId\}>\{why\}<\/Why>[\s\S]*\{!enabled \? <Locked \/> : null\}[\s\S]*\{dialog\}/.test(client), 'step 5: a locked Publish says why, and keeps its confirmation')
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

test('steps 3 to 5 keep every action and warning of the old screens', () => {
  const page = read('(dashboard)/finance/billing/page.tsx')
  // step 3: the same form in a side panel, the same address and fields; hidden for a published month; the warnings stay, as amber lines
  assert.ok(/const add = closed \? null : <SidePanel kind="secondary" icon="plus" label=\{t\('addSupply'\)\}/.test(page), 'Add supply opens a side panel and is hidden for a published month')
  assert.ok(page.includes("path={`${A}/water/add-supply`} submit={t('addSupply')} closeAfter fixed={{ month }}"), 'the supply is saved through the same operation, with the month')
  for (const name of ["name: 'sourceId'", "name: 'quantity'", "name: 'cost'", "name: 'note'"]) assert.ok(page.includes(name), name)
  assert.ok(/st\.items\.length \? <ul className=\{b\.warns\}>/.test(page), 'the warnings of step 3 stay, as amber lines')
  assert.ok(page.includes("tab=tariff&month=${monthKey(month)}`}>{t('waterRates')}"), 'the link to the water rates stays')
  // step 4: the gap is shown by what it means; the note and the link to Water approvals stay
  assert.ok(page.includes("gap > 0 ? <MoneyTile kind=\"due\" label={t('notYetBilled')} value={gap} /> : <MoneyTile kind=\"collect\" label={t('billedAbove')} value={gap === 0 ? 0 : -gap} />"), 'a positive gap is not yet billed, otherwise billed above cost')
  assert.ok(page.includes("{gap !== 0 ? <p className={s.sub}>{t('gapNote')} <Link href={`/living/finance/water?tab=approvals"), 'Water approvals, where it was')
  assert.ok(/blocked\.length \? <Card icon=\{\['attention', 'alert'\]\} title=\{t\('beforeTitle'\)\}/.test(page), 'what blocks the calculation, with a link to each step')
  // step 5: the checks, the adjustment preview (in a side panel when on), the flat rows that open, the exports
  assert.ok(page.includes("t('mBad')") && page.includes("t('wBad')") && page.includes("t('adjPreviewFailed')"), 'the warnings of step 5 stay')
  assert.ok(/<SidePanel kind="text" label=\{t\('seeAdj'\)\} title=\{t\('adjPreviewTitle'\)\}/.test(page), 'the adjustment preview opens in a side panel')
  assert.ok(page.includes('<details className={b.made}><summary>{x.flat_no}</summary>'), 'each flat opens to show how the bill is made up')
  assert.ok(page.includes("format=${f}`") && page.includes("exportHref('xlsx')") && page.includes("exportHref('pdf')"), 'Excel and PDF stay')
})

test('step 2: while readings are missing and nothing is typed, Check readings is the main button, as before the redesign; Mark step complete waits in the list, locked', () => {
  const bulk = read('(dashboard)/finance/water/BulkReadings.tsx')
  assert.ok(bulk.includes('const checkFirst = !!step && !complete && pendingN === 0 && step.blockers > 0 && missing.length > 0') && bulk.includes('if (!step || pendingN > 0 || checkFirst) {'), 'Check readings first')
  assert.ok(/\.\.\.\(checkFirst \? \[\{ id: 'complete', label: tb\('markComplete'\)[^\n]*disabled: true \}\] : \[\]\)/.test(bulk), 'Mark step complete is still there, locked, with the reason')
  assert.ok(bulk.includes("if (payload.length === 0) { setBusy(false); notify('bad', t('needOne')); return }"), 'with nothing typed the check sends nothing and says to enter a reading, as before')
})

test('step 3: a tanker quantity is a count of loads, never litres; the field is named by the chosen source, and the value sent stays "quantity"', () => {
  const page = read('(dashboard)/finance/billing/page.tsx'), form = read('(dashboard)/finance/OpForm.tsx')
  assert.match(page, /const TANKER = \['public_tanker', 'private_tanker'\]/)
  assert.match(page, /name: 'quantity', label: t\('fQty'\), type: 'number', missing: t\('needQuantity'\), labelWhen: \{ field: 'sourceId', is: tankers, label: t\('fTankers'\), hint: t\('hTankers'\), missing: t\('needTankers'\) \}/)
  assert.equal(BILLING.hTankers.en, 'Number of loads, not litres')
  assert.match(page, /q === 1 \? t\('tankerOne'\) : t\('tankerMany', \{ n \}\)/)
  assert.doesNotMatch(page, /litres|fQuantityL/)
  for (const k of ['tankerOne', 'tankerMany', 'fQty', 'fTankers', 'needQuantity', 'needTankers', 'hTankers'] as const) for (const l of ['en', 'te', 'hi'] as const) {
    assert.ok(BILLING[k][l], `${k} ${l}`); if (k !== 'hTankers') assert.doesNotMatch(BILLING[k].en, /litre/i)
  }
  assert.equal(BILLING.tankerMany.en.replace('{n}', '30'), '30 tankers')
  // the label changes with the choice; the field name, and so what is sent, does not
  assert.match(form, /labelWhen\.is\.includes\(String\(v\[f\.labelWhen\.field\]\)\) \? \{ \.\.\.f, label: f\.labelWhen\.label, hint: f\.labelWhen\.hint \?\? f\.hint, missing: f\.labelWhen\.missing \?\? f\.missing \}/)
  assert.match(form, /fields\.map\(named\)\.map\(/)
  // the count of entries stands just left of Add supply
  assert.match(read('(dashboard)/finance/billing/Billing.module.scss'), /@media #\{\$phone\} \{\n  \*:has\(> \.headEnd\) \{ flex-wrap: wrap;/)
  assert.match(page, /actions=\{<div className=\{b\.headEnd\}>\{n \? <p className=\{b\.count\}>.*\{add\}<\/div>\}/)
})

test('on a tablet the step line shows the short step names and breaks a name only between words', () => {
  const steps = read('_ui/Steps.tsx'), css = read('_ui/Steps.module.scss'), page = read('(dashboard)/finance/billing/page.tsx')
  assert.deepEqual(['common_maintenance', 'meter_readings', 'water_supply', 'calculate', 'review'].map((k) => BILLING[`sh_${k}` as keyof typeof BILLING].en), ['Maintenance', 'Readings', 'Water costs', 'Calculate', 'Publish'])
  for (const k of ['common_maintenance', 'meter_readings', 'water_supply', 'calculate', 'review']) for (const l of ['te', 'hi'] as const) assert.ok(BILLING[`sh_${k}` as keyof typeof BILLING][l])
  assert.match(page, /short: t\(`sh_\$\{k\}` as keyof typeof BILLING\)/)
  assert.match(steps, /<span className=\{s\.long\}>\{x\.label\}<\/span><span className=\{s\.short\}>\{x\.short\}<\/span>/)
  assert.doesNotMatch(css, /overflow-wrap: anywhere/)
  assert.match(css, /\.short \{ display: none; \}/)
  assert.match(css, /\(min-width: 768px\) and \(max-width: 1199\.98px\)[\s\S]*\.long \{ display: none; \}\n    \.short \{ display: inline; \}/)
})

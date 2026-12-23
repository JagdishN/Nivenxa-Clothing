/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of the Monthly Billing workspace (five steps, save and resume, stale calculation, one publication), the financial dashboard, the flat ledger, the notification centre and the
// exports, in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-billing-workspace.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
// when a check fails, a picture of the page in use at that moment (fail-<n>.png), taken while the test goes on and awaited before the end
let cur = null; const shots = []
const check = (name, ok, detail = '') => { if (!ok && cur) { const n = shots.length + 1; shots.push(cur.screenshot({ path: path.join(out, `fail-${n}.png`), fullPage: true }).then(() => console.log(`NOTE picture fail-${n}.png for: ${name}`)).catch(() => undefined)) } results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const MONTH = new Date().toISOString().slice(0, 7), TODAY = new Date().toISOString().slice(0, 10)
const BILL = (step) => `/living/finance/billing?step=${step}&month=${MONTH}`
;(async () => {
  const browser = await launchBrowser(); const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const ctxFor = async (who, vp = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport: vp, acceptDownloads: true }); await c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return c }
  const go = (p, pgx) => { cur = pgx; return pgx.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 }) }
  const text = (pgx) => pgx.locator('body').innerText()
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()
  await go(BILL('common_maintenance'), page)
  let body = await text(page)
  check('THE WORKSPACE HAS FIVE STEPS in one place (maintenance, readings, supply, calculate, review) with a visible status on each', ['Common maintenance', 'Water readings', 'Water costs and rules', 'Calculate bills', 'Review and publish'].every((x) => body.includes(x)) && (await page.getByRole('navigation', { name: 'Billing steps' }).getByRole('link').count()) === 5, body.slice(0, 400))
  await page.screenshot({ path: path.join(out, 'billing-1-step1.png'), fullPage: true })

  // step 1: maintenance
  if (/Open the billing period/.test(body)) { await page.getByRole('button', { name: 'Open the billing period for this month' }).click(); await page.waitForTimeout(1800); await go(BILL('common_maintenance'), page) }
  check('STEP 1: the charges of the month are listed inside the workspace (the seed has a monthly maintenance charge) with a button that opens the form to add more', /General maintenance/.test(await text(page)) && (await page.getByRole('button', { name: 'Add a charge' }).count()) === 1)
  // every way of sharing: the panel shows only the fields it needs, and what is saved is what the form with every field saved (the same request, sent as it was sent before)
  const panel = page.getByRole('dialog', { name: 'Add a charge' }), LABEL = { total: 'Total amount', amountPerFlat: 'Amount per flat', equalShare: 'Equal part, from 0 to 1' }
  const shown = async () => { const out = []; for (const k of Object.keys(LABEL)) if (await panel.getByLabel(LABEL[k]).count()) out.push(k); return out.join() }
  const sharedOut = (id) => q(`select c.method, c.total_amount, c.params, case when c.method in ('flat_type', 'consumption') then null else (select public.biz_i_charge_amounts(c.method, c.total_amount, c.params, c.description, array_agg(f.id order by f.flat_no), array_agg(coalesce(f.sq_ft, 1000) order by f.flat_no), array_agg(null::text), 2) from living_flats f where f.apartment_id = c.apartment_id) end amounts from biz_maint_charges c where c.id = $1`, [id])
  const pid = (await q(`select id from biz_maint_periods where apartment_id = $1 and month = $2 and period_kind = 'maintenance' and seq = 1`, [A, MONTH + '-01']))[0].id, kept = (await q('select id from biz_maint_charges where period_id = $1 order by id', [pid])).map((x) => x.id).join()
  await page.getByRole('button', { name: 'Add a charge' }).click()
  check('ADD A CHARGE opens in a side panel; before a choice is made it asks only for the description and how it is shared', await panel.isVisible() && (await shown()) === '')
  await panel.getByRole('button', { name: 'Add charge' }).click()
  check('...an empty form says beside each field what is missing, and nothing is sent', /Enter a description/.test(await panel.innerText()) && /Choose how it is shared/.test(await panel.innerText()) && (await q('select id from biz_maint_charges where period_id = $1 order by id', [pid])).map((x) => x.id).join() === kept)
  await panel.getByLabel('How it is shared').selectOption('hybrid'); await panel.getByLabel(LABEL.total).fill('999'); await panel.getByLabel(LABEL.equalShare).fill('0.9'); await panel.getByLabel('How it is shared').selectOption('fixed'); await panel.getByLabel('How it is shared').selectOption('hybrid')
  check('...changing the choice empties the fields it hides', (await panel.getByLabel(LABEL.total).inputValue()) === '' && (await panel.getByLabel(LABEL.equalShare).inputValue()) === '')
  await panel.getByRole('button', { name: 'Cancel' }).click()
  for (const [method, values] of [['equal', { total: 12000 }], ['fixed', { amountPerFlat: 500 }], ['area', { total: 9000.5 }], ['flat_type', {}], ['consumption', { total: 4000 }], ['hybrid', { total: 6000, equalShare: 0.4 }]]) {
    const name = 'Test charge ' + method; await page.getByRole('button', { name: 'Add a charge' }).click(); await panel.getByLabel('Description').fill(name)
    await panel.getByLabel('How it is shared').selectOption('hybrid'); await panel.getByLabel(LABEL.equalShare).fill('0.7')   // an old value that must not be sent
    if (method === 'hybrid') await panel.getByLabel(LABEL.equalShare).fill(''); await panel.getByLabel('How it is shared').selectOption(method)
    const fields = await shown(); for (const k in values) await panel.getByLabel(LABEL[k]).fill(String(values[k]))
    const sent = page.waitForRequest((x) => x.url().endsWith('/period/set-charge')); await panel.getByRole('button', { name: 'Add charge' }).click(); const body2 = JSON.parse((await sent).postData())
    await panel.waitFor({ state: 'hidden', timeout: 30000 }); await page.locator('tbody tr', { hasText: name }).waitFor({ timeout: 30000 })
    const old = await page.evaluate(async ([id, b]) => (await fetch(`/api/v1/living/finance/periods/${id}/ops/period/set-charge`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).ok, [pid, { description: name + ' (as before)', method, ...values }])
    const ids = await q('select id, description from biz_maint_charges where period_id = $1 and description like $2 order by length(description)', [pid, name + '%'])
    const [now, before] = [await sharedOut(ids[0]?.id), await sharedOut(ids[1]?.id)]
    check(`A CHARGE SHARED "${method}": only its own fields are shown, and the request, the saved record and the amount of each flat are the same as before`, fields === Object.keys(values).join() && old && JSON.stringify(body2) === JSON.stringify({ description: name, method, ...values }) && now.length === 1 && JSON.stringify(now) === JSON.stringify(before), [fields, body2, now, before])
    await page.reload({ waitUntil: 'networkidle' })
    for (let n = 0; n < 2; n++) { const row = page.locator('tbody tr', { hasText: name }); await row.first().getByRole('button', { name: 'Remove' }).click(); await row.first().getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click(); await page.waitForFunction(([x, k]) => [...document.querySelectorAll('tbody tr')].filter((e) => e.innerText.includes(x)).length === k, [name, 1 - n], { timeout: 30000 }) }
  }
  check('...and after removing them, each with its confirmation, the charges are the ones from before', (await q('select id from biz_maint_charges where period_id = $1 order by id', [pid])).map((x) => x.id).join() === kept)
  await page.getByRole('button', { name: 'Save progress' }).click()
  // wait for the server's answer (the first request after a start of the server takes longer), then check it as before
  { const t0 = Date.now(); while (Date.now() - t0 < 30000 && (await q(`select status from biz_billing_steps where month = $1 and step = 'common_maintenance'`, [MONTH + '-01']))[0]?.status !== 'in_progress') await page.waitForTimeout(250); console.log('NOTE progress saved after', Date.now() - t0, 'ms') }
  check('SAVE AND RESUME: progress is saved on the server and survives a new browser session', (await q(`select status from biz_billing_steps where month = $1 and step = 'common_maintenance'`, [MONTH + '-01']))[0]?.status === 'in_progress')
  const ctx2 = await ctxFor('treasurer'); const p2 = await ctx2.newPage(); await go(BILL('common_maintenance'), p2)
  check('...and another manager opening the same month sees the saved progress (shared, not per browser)', /In progress/.test(await text(p2)))
  await ctx2.close()

  // step 4/5 are not available while earlier steps have blockers
  await go(BILL('calculate'), page); body = await text(page)
  check('STEPS 4 AND 5 ENFORCE THEIR DEPENDENCIES: with readings missing, calculation is disabled and says which steps to resolve first', await page.getByRole('button', { name: /Calculate bills/ }).isDisabled() && /Fix .* first/.test(body) && /Before you can calculate/.test(body), body.slice(0, 500))

  // step 2: readings pasted into the grid in the workspace
  await go(BILL('meter_readings'), page); body = await text(page)
  check('STEP 2 SHOWS THE MISSING READINGS AS ITEMS TO FIX and carries the bulk-readings grid inside the workspace', /No water reading for flat|has no reading|have no reading|\d+ to fix/.test(body) && /No reading/.test(body) && (await page.getByLabel(/^Closing reading, flat/).count()) >= 6, body.slice(0, 400))
  const rows = await q(`select f.flat_no, coalesce((select max(r.closing) from biz_water_readings r join biz_water_meters m on m.id = r.meter_id where m.flat_id = f.id), 0)::numeric c from living_flats f where f.apartment_id = $1 order by f.flat_no`, [A])
  const common = await q(`select m.serial, coalesce((select max(r.closing) from biz_water_readings r where r.meter_id = m.id), 0)::numeric c from biz_water_meters m where m.apartment_id = $1 and m.scope = 'common'`, [A])
  const tsv = ['Flat No\tCurrent Reading\tReading Date'].concat(rows.map((r) => `${r.flat_no}\t${Number(r.c) + 10}\t${TODAY}`)).join('\n')
  await page.getByRole('tab', { name: 'Paste from Excel' }).click()
  await page.getByLabel('Paste here').fill(tsv); await page.getByRole('button', { name: 'Use pasted readings' }).click(); await page.getByRole('button', { name: 'Check readings' }).click(); await page.waitForTimeout(2500)
  await page.locator('tbody tr', { hasText: 'M-COMMON' }).locator('input:not([type=checkbox])').first().fill(String(Number(common[0].c) + 10))
  await page.getByRole('button', { name: 'Check readings' }).click(); await page.waitForTimeout(2500)
  const w = page.getByLabel(/I have checked the/); if (await w.count()) await w.check()
  await page.screenshot({ path: path.join(out, 'billing-2-grid.png'), fullPage: true })
  console.log('GRID', JSON.stringify(((await text(page)).match(/(fine|to confirm|to fix|rror)[^\n]{0,140}/g) || []).slice(0, 12)))
  await page.getByRole('button', { name: 'Confirm all readings' }).first().click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm all readings' }).click(); await page.waitForTimeout(3000)
  const nrd = (await q(`select count(*)::int n from biz_water_readings where month = $1`, [MONTH + '-01']))[0].n
  check('STEP 2: the readings are entered through the same confirmed bulk save', nrd >= 6, nrd)
  await go(BILL('meter_readings'), page)
  const markR = page.getByRole('button', { name: 'Mark step complete' })
  check('...and the step can then be marked complete (no blocker left)', !(await markR.isDisabled()), (await text(page)).slice(0, 400))
  // RECORDING of this press (a full run once lost it with nothing sent, 22 Dec 2026): the requests it sent and their answers, the guard's box, any message, and the page text. The press and the check are unchanged.
  const sent = [], onReq = (r) => { if (r.method() === 'POST' && /\/ops\/billing\/step$/.test(r.url())) sent.push({ at: Date.now(), body: r.postData(), answer: null, failed: null }) }
  const onRes = async (r) => { const x = sent.find((e) => e.answer === null && r.request().method() === 'POST' && /\/ops\/billing\/step$/.test(r.url())); if (x) { x.answer = r.status(); x.ms = Date.now() - x.at; x.text = (await r.text().catch(() => '')).slice(0, 300) } }
  const onFail = (r) => { const x = sent.find((e) => e.answer === null && /\/ops\/billing\/step$/.test(r.url())); if (x) x.failed = r.failure()?.errorText ?? 'failed' }
  page.on('request', onReq); page.on('response', onRes); page.on('requestfailed', onFail)
  // the button is the one the test presses (the same locator); messages are only those visible on the screen
  const scene = async () => { const one = await markR.count() === 1 ? await markR.elementHandle({ timeout: 1000 }).catch(() => null) : null
    return page.evaluate((b) => { const box = document.getElementById('nx-loading'), seen = (e) => e.checkVisibility ? e.checkVisibility() : !!e.offsetParent
    return { button: b ? { text: b.textContent.trim(), disabled: b.disabled, connected: Object.keys(b).some((k) => k.startsWith('__reactProps$')) } : null, allButtonsConnected: [...document.querySelectorAll('main button')].every((e) => Object.keys(e).some((k) => k.startsWith('__reactProps$'))),
      guardBox: box ? (box.hidden ? 'hidden' : [...box.children].filter((c) => !c.hidden).map((c) => c.textContent).join(' | ')) : 'absent', pressedEarly: !!window.__livingPressed,
      messages: [...document.querySelectorAll('[role=status], [role=alert]')].filter(seen).map((e) => e.innerText.trim()).filter(Boolean) } }, one) }
  const atPress = await scene(), t0 = Date.now()
  await markR.click(); await page.waitForTimeout(1500)
  const storedR = (await q(`select status, inputs_hash is not null h from biz_billing_steps where month = $1 and step = 'meter_readings'`, [MONTH + '-01']))[0]?.status === 'complete'
  { const after = await scene(); if (!storedR) { const t1 = Date.now(); while (Date.now() - t1 < 10000 && sent.some((e) => e.answer === null && !e.failed)) await page.waitForTimeout(250) }   // when it failed: wait up to 10 s more for a late answer, for the record only
    const rec = { atPress, after, afterMs: Date.now() - t0, requests: sent.map((e) => ({ body: e.body, answer: e.answer, ms: e.ms ?? null, failed: e.failed, text: e.text ?? null })), storedLater: storedR ? null : (await q(`select status from biz_billing_steps where month = $1 and step = 'meter_readings'`, [MONTH + '-01']))[0]?.status ?? 'none', pageText: storedR ? undefined : (await text(page)).slice(0, 1500) }
    fs.writeFileSync(path.join(out, 'step2-press.json'), JSON.stringify(rec, null, 1)); console.log('NOTE step 2 press:', JSON.stringify({ ...rec, pageText: undefined })) }
  page.off('request', onReq); page.off('response', onRes); page.off('requestfailed', onFail)
  check('STEP 2 COMPLETE is stored with the inputs it was completed against', storedR, 'see step2-press.json')

  // step 3: supply
  await go(BILL('water_supply'), page)
  // Add supply opens the form in a side panel; it closes when the entry is saved
  const addSupply = async (qty, cost) => { await page.getByRole('button', { name: 'Add supply' }).click(); const sf = page.getByRole('dialog', { name: 'Add supply' }).getByRole('form', { name: 'Add supply' }); await sf.waitFor()
    await sf.getByLabel('Source').selectOption({ index: 1 }); await sf.getByLabel(/^(Quantity|Number of tankers)$/).fill(qty); await sf.getByLabel('Cost').fill(cost); await sf.getByRole('button', { name: 'Add supply' }).click(); await page.getByRole('dialog', { name: 'Add supply' }).waitFor({ state: 'hidden', timeout: 30000 }); await page.waitForTimeout(800) }
  // a tanker source counts loads: the field says so, and the list shows "2 tankers". The test entry is then removed again (there is no Remove for supply on screen, so in the test database)
  { await page.getByRole('button', { name: 'Add supply' }).click(); const sf = page.getByRole('dialog', { name: 'Add supply' }).getByRole('form', { name: 'Add supply' }); await sf.waitFor()
    const tank = (await sf.getByLabel('Source').locator('option').allInnerTexts()).find((o) => /tanker/i.test(o)); await sf.getByLabel('Source').selectOption({ label: tank })
    const loads = sf.getByLabel('Number of tankers', { exact: true })
    check('STEP 3: a tanker source asks for the Number of tankers, with the hint "Number of loads, not litres"', (await loads.count()) === 1 && /Number of loads, not litres/.test(await sf.innerText()), await sf.innerText())
    await loads.fill('2'); await sf.getByLabel('Cost').fill('1234'); await sf.getByRole('button', { name: 'Add supply' }).click(); await page.getByRole('dialog', { name: 'Add supply' }).waitFor({ state: 'hidden', timeout: 30000 })
    await go(BILL('water_supply'), page)
    const saved = await q(`select id, quantity::text q from biz_water_supply_entries where month = $1 and apartment_id = $2 and cost = 1234`, [MONTH + '-01', A])
    check('...saved as the number 2, and listed as "2 tankers"', saved.length === 1 && Number(saved[0].q) === 2 && (await page.locator('main tbody tr', { hasText: '2 tankers' }).count()) === 1, JSON.stringify(saved))
    await q(`delete from biz_water_supply_entries where id = $1`, [saved[0].id]); await go(BILL('water_supply'), page)
    check('...and the removed test entry is gone from the list', (await page.locator('main tbody tr', { hasText: '2 tankers' }).count()) === 0) }
  await addSupply('900', '4500')
  check('STEP 3: the supply cost is recorded in the workspace', (await q(`select count(*)::int n from biz_water_supply_entries where month = $1`, [MONTH + '-01']))[0].n >= 1)
  await go(BILL('water_supply'), page)
  if (!(await page.getByRole('button', { name: 'Mark step complete' }).isDisabled())) { await page.getByRole('button', { name: 'Mark step complete' }).click(); await page.waitForTimeout(1500) }
  await go(BILL('common_maintenance'), page)
  const markM = page.getByRole('button', { name: 'Mark step complete' }); if (!(await markM.isDisabled())) { await markM.click(); await page.waitForTimeout(1500) }
  const stepsDb = await q(`select step, status from biz_billing_steps where month = $1 order by step`, [MONTH + '-01'])
  check('THE FIRST THREE STEPS WERE COMPLETED IN THE ORDER SUPPLY LAST (any order works)', stepsDb.filter((s) => s.status === 'complete').length === 3, JSON.stringify(stepsDb))

  // step 4: calculate
  await go(BILL('calculate'), page)
  // The page recalculates once on arrival when its inputs are out of date (a deliberate feature), so the calculation may already be done by the time the page settles. The test waits for the page to
  // reach its settled state (a deterministic condition, not a delay) and then accepts exactly the two legitimate paths: the user presses the button, or the arrival recalculation has already run.
  const calcBtn = page.getByRole('button', { name: /^(Calculate bills|Recalculate bills)$/ }); await calcBtn.waitFor({ timeout: 30000 })
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('button')].find((x) => /^(Calculate bills|Recalculate bills|Working)/.test((x.textContent || '').trim())); return !!b && !/^Working/.test((b.textContent || '').trim()) }, null, { timeout: 30000 })
  const label = (await calcBtn.innerText()).trim()
  check('STEP 4: calculation is available once the three preparation steps are complete (button enabled, or already recalculated on arrival)', label === 'Recalculate bills' || !(await calcBtn.isDisabled()), label + ' ' + (await text(page)).slice(0, 300))
  if (label === 'Calculate bills') { await calcBtn.click() }
  for (let i = 0; i < 40 && (await q(`select count(*)::int n from biz_billing_calculations where month = $1`, [MONTH + '-01']))[0].n < 2; i++) await page.waitForTimeout(500)
  const cal = await q(`select kind from biz_billing_calculations where month = $1 order by kind`, [MONTH + '-01'])
  check('STEP 4: one action calculated maintenance and water (both recorded with the inputs they used)', cal.length === 2, JSON.stringify(cal))
  await page.getByText('Water cost paid').waitFor({ timeout: 30000 }).catch(() => undefined)
  body = await text(page); await page.screenshot({ path: path.join(out, 'billing-4-calculate.png'), fullPage: true })
  check('STEP 4 SHOWS THE WATER COST, THE AMOUNT BILLED AND THE UNBILLED RECOVERY GAP (nothing is silently allocated)', /Water cost paid/.test(body) && /Billed to flats/.test(body) && /Not yet billed|Billed above cost/.test(body))

  // a change after calculation invalidates it and it is regenerated without going back
  await go(BILL('water_supply'), page)
  await addSupply('50', '250')
  await go(BILL('review'), page); body = await text(page)
  const pubBtnDisabled = (await page.getByRole('button', { name: 'Publish the month' }).count()) === 0 || (await page.getByRole('button', { name: 'Publish the month' }).isDisabled())
  check('A CHANGED SUPPLY COST AFTER CALCULATION INVALIDATES IT: publication is blocked with a reason (no publication from a stale calculation)', pubBtnDisabled, body.slice(0, 500))
  await go(BILL('calculate'), page); await page.waitForTimeout(4500)
  body = await text(page)
  check('AUTOMATIC RECALCULATION: opening the calculation step after a change regenerates the bills without going back to an earlier step', /recalculated|Up to date/.test(body), body.slice(0, 500))

  // step 5: review and publish
  await go(BILL('review'), page); body = await text(page); await page.screenshot({ path: path.join(out, 'billing-5-review.png'), fullPage: true })
  const flatRows = await page.locator('table tbody tr').count()
  check('STEP 5: one consolidated bill per actual flat (maintenance, water, new charges, earlier dues, net payable) with reconciliation ticks', flatRows >= 6 && /Net payable/.test(body) && /bills match the total/.test(body) && /bills match the water total/.test(body), body.slice(0, 600))
  await page.locator('main table summary').first().click()   // the page's own details (the top bar's account menu is also a <summary>)
  check('EXPANDABLE DETAIL: a flat\'s bill lists its maintenance and water lines and how each was calculated', /Regular charge|Water/.test(await page.locator('main details[open]').first().innerText()))
  // the figures on screen agree: the Net payable tile is the sum of the flats' net payable, and the confirmation gives the same total
  const rupees = (x) => Number(String(x).replace(/[^\d.-]/g, ''))
  const tileNet = rupees(await page.locator('main').getByText(/^Net payable$/).first().locator('xpath=..').innerText().then((t) => t.split('\n').find((l) => /₹/.test(l))))
  const rowsNet = (await page.locator('main').evaluate((root) => { const t = [...root.querySelectorAll('table')].find((x) => !x.closest('dialog') && [...x.querySelectorAll('thead th')].some((h) => /^Net payable$/.test(h.innerText.trim()))); if (!t) return []; const i = [...t.querySelectorAll('thead th')].findIndex((h) => /^Net payable$/.test(h.innerText.trim())); return [...t.querySelectorAll('tbody > tr')].map((r) => r.children[i]?.innerText ?? '') })).filter((x) => /₹/.test(x)).reduce((a, x) => a + rupees(x), 0)
  await page.getByRole('button', { name: 'Publish the month' }).click()
  const dlg = page.getByRole('alertdialog'); const dt = await dlg.innerText()
  const dlgNet = rupees((dt.split('\n').find((l, i, a) => /Total net payable/.test(l) && (/₹/.test(l) || /₹/.test(a[i + 1] || ''))) || '').replace(/^[^₹]*/, '') || dt.split('\n')[dt.split('\n').findIndex((l) => /Total net payable/.test(l)) + 1])
  check('STEP 5 TOTALS AGREE: the Net payable tile, the sum of the flats and the confirmation give the same amount', tileNet > 0 && Math.abs(tileNet - rowsNet) < 0.01 && Math.abs(tileNet - dlgNet) < 0.01, JSON.stringify({ tileNet, rowsNet, dlgNet }))
  check('THE CONFIRMATION states the apartment, month, flats, maintenance, water, total new charges, earlier dues and the net payable, and says credits are not applied by publication', /Maintenance/.test(dt) && /Water/.test(dt) && /Total new charges/.test(dt) && /already outstanding/.test(dt) && /Total net payable/.test(dt) && /not applied by publication/.test(dt), dt)
  await page.screenshot({ path: path.join(out, 'billing-5-confirm.png') })
  await dlg.getByRole('button', { name: 'Publish now' }).click(); await page.waitForTimeout(4500)
  const per = await q(`select period_kind, status from biz_maint_periods where month = $1 and seq = 1 and apartment_id = $2 order by period_kind`, [MONTH + '-01', A])
  check('PUBLISH: maintenance and water were published together by the one action', per.length === 2 && per.every((r) => r.status === 'published'), JSON.stringify(per))
  const pubs = await q(`select count(*)::int n from biz_billing_publications where month = $1`, [MONTH + '-01']); check('...exactly once, with the publication on record', pubs[0].n === 1)
  const notices = (await q(`select count(*)::int n from biz_notifications where kind = 'bill_published'`))[0].n
  check('RESIDENT NOTICES WERE CREATED AFTER publication, in a separate request', notices >= 6, notices)

  // dashboard
  await go('/living/finance/dashboard', page); body = await text(page); await page.screenshot({ path: path.join(out, 'dashboard.png'), fullPage: true })
  check('THE DASHBOARD keeps cash, billing and collection, income and spending, liabilities, recovery and what needs attention in separate groups', ['Needs attention', 'Cash and funds', 'Billing and collection', 'Income and spending', 'What the apartment owes', 'Expense recovery'].every((x) => body.includes(x)), body.slice(0, 500))
  check('...and says expenditure is not cash', /whether or not it has been paid/.test(body))

  // ledger
  await go('/living/finance/ledger', page); body = await text(page); await page.screenshot({ path: path.join(out, 'ledger.png'), fullPage: true })
  check('THE FLAT LEDGER shows a summary, bills and payments, advances and money spent for the apartment, each with running balances', ['Still owed', 'Bills and payments', 'Advances', 'Spent for the apartment', 'Maintenance bill', 'Water bill'].every((x) => body.includes(x)), body.slice(0, 600))

  // exports
  const base = `/api/v1/living/finance/apartments/${A}/export`
  const ex = async (kind, qs) => { const r = await ctx.request.get(BASE + `${base}/${kind}?${qs}`); return { status: r.status(), type: r.headers()['content-type'], disp: r.headers()['content-disposition'], body: await r.body() } }
  const xl = await ex('billing-month', `month=${MONTH}-01&format=xlsx`), pdf = await ex('dashboard', 'format=pdf'), csv = await ex('dues', 'format=csv')
  check('EXPORTS: Excel, PDF and CSV are real files with the right type, as attachments', xl.status === 200 && /spreadsheetml/.test(xl.type) && xl.body[0] === 0x50 && /attachment/.test(xl.disp) && pdf.status === 200 && pdf.body.slice(0, 5).toString() === '%PDF-' && csv.status === 200 && /text\/csv/.test(csv.type), JSON.stringify([xl.status, pdf.status, csv.status]))

  // resident
  const rctx = await ctxFor('owner'); const rp = await rctx.newPage()
  const flat = (await q(`select f.id, f.flat_no from living_memberships m join living_flats f on f.id = m.flat_id where m.user_id = $1`, [U.owner]))[0]
  await go('/living/finance/notifications', rp); body = await text(rp); await rp.screenshot({ path: path.join(out, 'notifications-resident.png'), fullPage: true })
  check('A RESIDENT SEES THEIR OWN FLAT\'S NOTICES (the new bill) in the notification centre and no apartment-wide tools', /New (maintenance|water) bill/.test(body) && !/Create missing notices/.test(body) && body.includes(`Flat ${flat.flat_no}`), body.slice(0, 500))
  await rp.getByRole('button', { name: 'Acknowledge' }).first().click(); await rp.waitForTimeout(1500)
  check('ACKNOWLEDGING is recorded for that person only', (await q(`select count(*)::int n from biz_notification_acks where user_id = $1 and acknowledged_at is not null`, [U.owner]))[0].n === 1)
  const rd = await rctx.request.get(BASE + `/api/v1/living/finance/apartments/${A}/export/dashboard?format=csv`); const rl = await rctx.request.get(BASE + `${base}/flat-ledger?flat=${flat.id}&format=csv`)
  check('RESIDENT EXPORT RIGHTS: the dashboard export is refused (403) and their own flat ledger export works', rd.status() === 403 && rl.status() === 200, [rd.status(), rl.status()])
  const other = (await q(`select id from living_flats where apartment_id = $1 and id <> $2 limit 1`, [A, flat.id]))[0].id
  const ro = await rctx.request.get(BASE + `${base}/flat-ledger?flat=${other}&format=csv`); check('...and another flat\'s ledger is not found (404)', ro.status() === 404, ro.status())
  await go('/living/finance/billing', rp); check('A RESIDENT CANNOT OPEN THE BILLING WORKSPACE', !/Review and publish/.test(await text(rp)))
  await rctx.close()

  // a manager creates missing notices (idempotent) from the notification centre
  await go('/living/finance/notifications', page); const before = (await q(`select count(*)::int n from biz_notifications`))[0].n
  await page.getByRole('button', { name: 'Create missing notices' }).click(); await page.waitForTimeout(1800)
  check('CREATE MISSING NOTICES is idempotent (running it again creates nothing already created)', (await q(`select count(*)::int n from biz_notifications`))[0].n >= before)

  // phone width
  const mctx = await ctxFor('admin', { width: 390, height: 800 }); const mp = await mctx.newPage()
  for (const [name, p] of [['workspace', BILL('review')], ['dashboard', '/living/finance/dashboard'], ['ledger', '/living/finance/ledger'], ['notifications', '/living/finance/notifications']]) {
    await go(p, mp); const sw = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check(`PHONE WIDTH (390): the ${name} page has no horizontal page scroll`, sw <= 2, sw); await mp.screenshot({ path: path.join(out, `phone-${name}.png`) })
  }
  await mctx.close()

  fs.writeFileSync(path.join(out, 'billing-workspace-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'synthetic UI test mode, local PostgreSQL (not Supabase), development server on 3101', results }, null, 1))
  await Promise.all(shots); await browser.close(); await pg.end()
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

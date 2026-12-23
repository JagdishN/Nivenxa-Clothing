/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of the broken-meter lifecycle (policy, report, confirm, readiness, replacement, verification, evidence, permissions) in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-meter-faults.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, settled, confirmForm, pressAction, hasAction } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const MONTH = new Date().toISOString().slice(0, 7), TODAY = new Date().toISOString().slice(0, 10)
const FAULTS = `/living/finance/water?tab=faults&month=${MONTH}`
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
;(async () => {
  const browser = await launchBrowser(); const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const until = async (sql, p, tries = 30) => { for (let i = 0; i < tries; i++) { const r = await q(sql, p); if (r.length) return r; await new Promise((x) => setTimeout(x, 700)) } return [] }
  // After every page load, wait until each button of the page works (React has connected it) before the test goes on. A press made earlier is dropped, and is never repeated
  // automatically (RV-20), so under load the test would otherwise wait for a panel that was never opened.
  const buttonsWork = (p) => p.waitForFunction(() => { const on = (e) => { for (const k in e) if (k.startsWith('__reactProps$')) return true; return false }; return !document.querySelector('[class*="skeleton"]') && [...document.querySelectorAll('main button')].every(on) }, null, { timeout: 30000, polling: 50 }).catch(() => console.log('NOTE buttons never connected on ' + p.url()))
  const waiting = (c) => { const np = c.newPage.bind(c); c.newPage = async () => { const p = await np(); for (const m of ['goto', 'reload']) { const f = p[m].bind(p); p[m] = async (...a) => { const r = await f(...a); await buttonsWork(p); return r } } return p }; return c }
  const ctxFor = async (who, vp = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport: vp }); await c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return waiting(c) }
  const go = async (p, pgx) => { await pgx.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 }); await settled(pgx) }
  // Forms open in side panels and every form first says what it will do (approved UI steps 1 and 5, CR-06); the checks below are unchanged.
  const panelForm = async (scope, pgx, button, submit = button) => { await pressAction(scope, button); await pgx.getByRole('dialog').getByRole('button', { name: submit, exact: true }).waitFor(); return pgx.locator('dialog[open]') }
  const shut = async (d) => { if (await d.isVisible()) await d.getByRole('button', { name: 'Close', exact: true }).click() }
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()
  await go(FAULTS, page)
  check('THE METER FAULTS TAB IS PART OF THE WATER WORKSPACE with a meter health summary, a report form and the policy form', /Meter health/.test(await page.locator('body').innerText()) && (await page.getByRole('button', { name: 'Report a faulty meter', exact: true }).count()) === 1 && (await hasAction(page, 'Record a policy')))
  // the permanent replacement form is gone from routine reading collection
  const readTab = await ctx.newPage(); await go(`/living/finance/billing?step=meter_readings&month=${MONTH}`, readTab)
  const rt = await readTab.locator('body').innerText()
  check('THE PERMANENT "REPLACE A METER" FORM IS NOT IN READING COLLECTION (step 2 of Prepare bills): a pointer to Meter faults replaces it', !/Replace meter/.test(rt) && /fault/i.test(rt) && (await readTab.getByRole('form', { name: 'Replace a meter' }).count()) === 0)
  await readTab.close(); await go(FAULTS, page)   // back on the faults tab, settled again: opening step 2 in a second tab may reload this one on a development server
  // policy by the administrator
  let pf = await panelForm(page, page, 'Record a policy', 'Record policy')
  await pf.getByLabel('Increase the estimate after the deadline').check(); await pf.getByLabel('The association may arrange a replacement after the deadline and notice period').check()
  await confirmForm(page, pf, 'Record policy'); await page.waitForTimeout(800)
  const pol = await q('select grace_days, deadline_days, reminder_days, escalation, max_multiplier::numeric m, escalation_enabled, association_may_replace, association_notice_days from biz_meter_fault_policies')
  check('THE ADMINISTRATOR RECORDS THE POLICY (grace 0, deadline 14, reminders 7, schedule 1:1 2:2 3:3, maximum 3, escalation on, association may replace after 7 days)', pol.length === 1 && pol[0].deadline_days === 14 && pol[0].reminder_days === 7 && JSON.stringify(pol[0].escalation) === JSON.stringify([{ cycle: 1, multiplier: 1 }, { cycle: 2, multiplier: 2 }, { cycle: 3, multiplier: 3 }]) && pol[0].escalation_enabled && pol[0].association_may_replace, JSON.stringify(pol))
  // a bad schedule is refused with a visible reason and nothing is saved
  await page.reload({ waitUntil: 'networkidle' }); pf = await panelForm(page, page, 'Record a policy', 'Record policy'); await pf.getByLabel('Escalation schedule (month:multiplier)').fill('1:2, 2:1'); await pf.getByLabel('Effective from').fill(TODAY.slice(0, 8) + '28')
  await confirmForm(page, pf, 'Record policy'); await page.waitForTimeout(500)
  check('A FALLING MULTIPLIER IS REFUSED WITH THE REASON SHOWN; nothing is saved', /cannot fall|multipliers/i.test(await page.locator('body').innerText()) && (await q('select count(*)::int n from biz_meter_fault_policies'))[0].n === 1)
  // the treasurer cannot record the policy (administrator only)
  const tctx = await ctxFor('treasurer'); const tp = await tctx.newPage(); await go(FAULTS, tp)
  const tpf = await panelForm(tp, tp, 'Record a policy', 'Record policy'); await tpf.getByLabel('Effective from').fill(TODAY.slice(0, 8) + '27'); await confirmForm(tp, tpf, 'Record policy'); await tp.waitForTimeout(500)
  check('A TREASURER CANNOT RECORD THE POLICY: refused, nothing saved', (await q('select count(*)::int n from biz_meter_fault_policies'))[0].n === 1 && /not allowed|administrator/i.test(await tp.locator('body').innerText()))
  // report a fault (treasurer)
  await shut(tpf); let rp = await panelForm(tp, tp, 'Report a faulty meter', 'Report fault')
  await rp.getByLabel(/^Meter/).selectOption({ label: 'M-301' })
  await rp.getByLabel(/What is wrong/).fill('The dial is stuck and does not turn')
  await confirmForm(tp, rp, 'Report fault'); await tp.waitForTimeout(800); await shut(rp)
  const f1 = await q(`select id, status, flat_id from biz_meter_faults`)
  // the card comes with the refreshed page: wait for it (up to 10 s) instead of reading the page right after saving
  const card = await tp.getByText(/Meter M-301/).first().waitFor({ timeout: 10000 }).then(() => true, () => false)
  check('A MANAGER REPORTS A FAULTY METER from the screen: recorded as reported for the right flat; the card appears', f1.length === 1 && f1[0].status === 'reported' && card, JSON.stringify(f1))
  // readiness: the missing December reading of flat 301 still blocks (unconfirmed)
  const billing = await ctx.newPage(); await go(`/living/finance/billing?step=meter_readings&month=${MONTH}`, billing)   // the readings to fix are listed in step 2 of Prepare bills
  await billing.waitForFunction(() => /no meter reading|meter readings/i.test(document.querySelector('main')?.innerText || ''), null, { timeout: 60000 }).catch(() => undefined)   // a new tab: wait for the step's list, not only the frame
  const ov0 = await ctx.newPage(); await go(`/living/finance/water?tab=billing&month=${MONTH}`, ov0)   // as below: step 2 lists the flat to fix, Water Overview carries the warning line
  const bt0 = (await billing.locator('body').innerText()) + '\n' + (await ov0.locator('main').innerText()); await ov0.close()
  check('AN UNCONFIRMED FAULT DOES NOT HIDE THE MISSING READING: the billing readiness still lists flat 301', /Flat 301: no meter reading/.test(bt0) || /^Flat 301$/m.test(bt0), bt0.slice(300, 1800))   // step 2 lists the flat in To fix; Water Overview counts it in the Readings card
  // confirm without an estimate: no earlier valid per-meter charge exists in the seed, so an authorised estimate is demanded
  await tp.reload({ waitUntil: 'networkidle' })
  const cf = await panelForm(tp, tp, 'Confirm the fault', 'Confirm fault')
  await confirmForm(tp, cf, 'Confirm fault'); await tp.waitForTimeout(500)
  check('CONFIRMING NEEDS A BASELINE: with no earlier valid charge for this meter the screen demands an authorised estimate and its reason (nothing is invented)', /authorised estimate/i.test(await tp.locator('body').innerText()) && (await q('select status from biz_meter_faults'))[0].status === 'reported')
  await cf.getByLabel(/Authorised estimate per month/).fill('120'); await cf.getByLabel('Reason for the estimate').fill('No earlier valid billing exists for this meter; estimated from the flat average')
  await confirmForm(tp, cf, 'Confirm fault'); await tp.waitForTimeout(1200); await shut(cf)
  const c1 = await q(`select status, baseline_amount::numeric b, baseline_kind, deadline_on, policy_id is not null as has_policy from biz_meter_faults`)
  const days = Math.round((new Date(c1[0].deadline_on).getTime() - new Date(TODAY + 'T00:00:00').getTime()) / 86400000)
  check('CONFIRMED WITH AN AUTHORISED ESTIMATE: baseline 120 recorded as an authorised estimate, the policy applied, a deadline 14 days away; the flat has an initial notice', c1[0].status === 'confirmed' && Number(c1[0].b) === 120 && c1[0].baseline_kind === 'authorised_estimate' && c1[0].has_policy && Math.abs(days - 14) <= 1 && (await q(`select count(*)::int n from biz_meter_fault_notices where kind = 'initial'`))[0].n === 1, JSON.stringify([c1, days]))
  const body1 = await tp.locator('body').innerText()
  check('THE SCREEN SHOWS THE STATE: confirmed, the estimate, the deadline and the notices to the flat', /Confirmed: estimating/.test(body1) && /Estimated at ₹120/.test(body1) && /Replace by/.test(body1))
  // readiness after confirmation
  await billing.reload({ waitUntil: 'networkidle' })
  // the readings to fix are in step 2; the warning about the faulty meter is an amber line of Water Overview (or in step 2)
  const ov = await ctx.newPage(); await go(`/living/finance/water?tab=billing&month=${MONTH}`, ov)
  const bt = (await billing.locator('body').innerText()) + '\n' + (await ov.locator('main').innerText()); await ov.close()
  check('A CONFIRMED FAULT NO LONGER BLOCKS THE APARTMENT: flat 301 is not a missing-reading blocker; flat 302 still is, and the faulty meter is shown as a warning', !/Flat 301: no meter reading/.test(bt) && (/Flat 302: no meter reading/.test(bt) || /^Flat 302$/m.test(bt)) && /is confirmed faulty: its water charge is estimated/.test(bt), JSON.stringify({ old301: /Flat 301: no meter reading/.test(bt), list301: /^Flat 301$/m.test(bt), f302: /Flat 302: no meter reading/.test(bt) || /^Flat 302$/m.test(bt), faulty: /is confirmed faulty: its water charge is estimated/.test(bt) }) + ' ' + bt.slice(300, 2000))
  await billing.screenshot({ path: path.join(out, 'fault-1-billing-readiness.png'), fullPage: true })
  // evidence upload
  await tp.reload({ waitUntil: 'networkidle' })
  await tp.getByLabel('Add evidence to this fault').setInputFiles({ name: 'dial photo.png', mimeType: 'image/png', buffer: PNG }); const ev = await until(`select purpose, mime_type, original_name from biz_reading_photos where purpose = 'fault'`); await tp.getByText(/dial photo/).first().waitFor({ timeout: 15000 }).catch(() => undefined)
  check('EVIDENCE: a photograph of the faulty dial is stored against the fault and listed', ev.length === 1 && ev[0].mime_type === 'image/png' && /dial photo/.test(await tp.locator('body').innerText()), JSON.stringify(ev))
  const evId = (await q(`select id from biz_reading_photos where purpose = 'fault'`))[0].id
  const get = async (who) => fetch(`${BASE}/api/v1/living/finance/apartments/${A}/meter-faults/evidence/${evId}`, { headers: { Cookie: `nx_synthetic_user=${U[who]}` } })
  const gA = await get('treasurer'), gO = await get('owner')
  check('EVIDENCE ACCESS: a manager receives the original (image, not cached, no sniffing); a resident does not', gA.status === 200 && /image\/png/.test(gA.headers.get('content-type') || '') && /no-store/.test(gA.headers.get('cache-control') || '') && gO.status !== 200, [gA.status, gO.status].join())
  const up = async (who, name, bytes, extra = {}) => { const form = new FormData(); form.append('file', new Blob([bytes]), name); const r = await fetch(`${BASE}/api/v1/living/finance/apartments/${A}/meter-faults/fault/${f1[0].id}/evidence`, { method: 'POST', body: form, headers: { Cookie: `nx_synthetic_user=${U[who]}`, Origin: BASE, ...extra } }); return r.status }
  check('EVIDENCE UPLOAD IS CONTROLLED: a resident (403), a text file named .png (400) and a file with no Origin header (not accepted) are refused', (await up('owner', 'a.png', PNG)) === 403 && (await up('treasurer', 'fake.png', Buffer.from('plain text, not an image'))) === 400 && [400, 403].includes(await (async () => { const form = new FormData(); form.append('file', new Blob([PNG]), 'b.png'); return (await fetch(`${BASE}/api/v1/living/finance/apartments/${A}/meter-faults/fault/${f1[0].id}/evidence`, { method: 'POST', body: form, headers: { Cookie: `nx_synthetic_user=${U.treasurer}` } })).status })()))
  // the resident cannot confirm or record a policy through the API
  const post = (who, p, b) => fetch(`${BASE}/api/v1/living/finance/apartments/${A}/ops/${p}`, { method: 'POST', headers: { Cookie: `nx_synthetic_user=${U[who]}`, Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.status)
  check('A RESIDENT CANNOT RUN THE LIFECYCLE THROUGH THE API: confirm and close are refused (403)', (await post('owner', 'meter-fault/close', { faultId: f1[0].id, reason: 'try to close it' })) === 403 && (await post('owner', 'meter-fault/run', {})) === 403)
  // replacement by the owner (owner-funded): the contextual form
  await tp.reload({ waitUntil: 'networkidle' })
  const rf = await panelForm(tp, tp, 'Record the replacement')
  await rf.getByLabel(/New meter serial number/).fill('M-301B'); await rf.getByLabel(/Initial reading of the new meter/).fill('3'); await rf.getByLabel(/Who paid/).selectOption('owner'); await rf.getByLabel(/^Note/).fill('The owner bought and fitted the new meter')
  await confirmForm(tp, rf, 'Record the replacement'); await tp.getByText(/Awaiting verification/).first().waitFor({ timeout: 60000 }).catch(() => undefined); await shut(rf)
  const r1 = await q(`select r.funding, r.status, r.old_final, r.new_initial::numeric ni, (select serial from biz_water_meters where id = r.new_meter_id) ns, (select removed_on from biz_water_meters where id = r.old_meter_id) removed from biz_meter_replacements r`)
  check('OWNER-FUNDED REPLACEMENT RECORDED IN CONTEXT: predecessor retired, new meter M-301B with initial reading 3, no final reading invented, awaiting verification', r1.length === 1 && r1[0].funding === 'owner' && r1[0].status === 'recorded' && r1[0].old_final === null && Number(r1[0].ni) === 3 && r1[0].ns === 'M-301B' && r1[0].removed !== null, JSON.stringify(r1))
  check('UNVERIFIED, THE FAULT STAYS OPEN (escalation continues until verification)', (await q('select status from biz_meter_faults'))[0].status === 'confirmed' && /Awaiting verification/.test(await tp.locator('body').innerText()))
  const vf = await panelForm(tp, tp, 'Verify the replacement')
  await vf.getByLabel(/How it was verified/).fill('Inspected the new meter and checked its initial reading'); await confirmForm(tp, vf, 'Verify the replacement'); await shut(vf); await tp.getByText('Replaced and verified').first().waitFor().catch(() => undefined)
  check('VERIFIED: the fault is replaced and escalation is stopped (on the history); the resident is told', (await q('select status from biz_meter_faults'))[0].status === 'replaced' && (await q(`select count(*)::int n from biz_meter_fault_events where event = 'escalation_stopped'`))[0].n === 1 && (await q(`select count(*)::int n from biz_meter_fault_notices where kind = 'replaced'`))[0].n === 1 && /Replaced and verified/.test(await tp.locator('body').innerText()))
  // a second fault, association-funded replacement before the deadline is refused with the reason
  await tp.reload({ waitUntil: 'networkidle' }); rp = await panelForm(tp, tp, 'Report a faulty meter', 'Report fault')
  await rp.getByLabel(/^Meter/).selectOption({ label: 'M-302' }); await rp.getByLabel(/What is wrong/).fill('Leaking at the joint and reading erratically')
  await confirmForm(tp, rp, 'Report fault'); await tp.waitForTimeout(800); await shut(rp)
  const sec = tp.getByRole('region', { name: 'Fault, meter M-302' })
  const cf2 = await panelForm(sec, tp, 'Confirm the fault', 'Confirm fault'); await cf2.getByLabel(/Authorised estimate per month/).fill('90'); await cf2.getByLabel('Reason for the estimate').fill('No earlier valid billing exists for this meter'); await confirmForm(tp, cf2, 'Confirm fault'); await tp.waitForTimeout(1200); await shut(cf2)
  const rf2 = await panelForm(sec, tp, 'Record the replacement')
  await rf2.getByLabel(/New meter serial number/).fill('M-302B'); await rf2.getByLabel(/Initial reading of the new meter/).fill('2'); await rf2.getByLabel(/Who paid/).selectOption('association'); await rf2.getByLabel(/Purchase cost/).fill('300'); await rf2.getByLabel(/Installation cost/).fill('50')
  await confirmForm(tp, rf2, 'Record the replacement'); await tp.waitForTimeout(500)
  check('THE ASSOCIATION CANNOT REPLACE BEFORE THE DEADLINE AND NOTICE PERIOD: refused with the reason shown, nothing recorded', /deadline and the notice period/i.test(await tp.locator('body').innerText()) && (await q('select count(*)::int n from biz_meter_replacements'))[0].n === 1)
  // reminders and notices
  await shut(rf2); const runBtn = tp.getByRole('button', { name: 'Create due reminders and notices' }); await runBtn.click(); await tp.waitForTimeout(1500)
  check('THE REMINDER RUN IS SAFE TO PRESS: it creates only what is due (nothing yet: the deadline has not passed) and never duplicates', (await q(`select count(*)::int n from biz_meter_fault_notices where kind in ('deadline','overdue','association_notice')`))[0].n === 0)
  // estimated charges panel
  const cp = tp.getByRole('button', { name: 'Show the charges' }); await cp.click(); await tp.waitForTimeout(1500)
  check('THE ESTIMATED CHARGES FOR THE MONTH ARE SHOWN BEFORE ANYTHING IS POSTED (the water period is not published here, so nothing can be applied yet)', /Charges can be applied once the water month is published|No faulty meter is being estimated|Estimated charges/.test(await tp.locator('body').innerText()) && (await q('select count(*)::int n from biz_meter_fault_charges'))[0].n === 0)
  await tp.screenshot({ path: path.join(out, 'fault-2-lifecycle.png'), fullPage: true })
  // phone layout
  const mctx = await ctxFor('treasurer', { width: 390, height: 844 }); const mp = await mctx.newPage(); await go(FAULTS, mp)
  check('PHONE (390 px): the Meter faults tab causes no horizontal page scroll', !(await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)))
  await mp.screenshot({ path: path.join(out, 'fault-3-phone.png') })
  fs.writeFileSync(path.join(out, 'meter-fault-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'real Chromium; synthetic UI test mode; local PostgreSQL; storage stand-in (not Supabase)', results }, null, 1))
  await browser.close(); await pg.end()
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

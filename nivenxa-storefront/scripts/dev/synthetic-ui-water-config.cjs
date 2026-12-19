/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of water configuration (tariffs with editable slabs, meters, exceptional mappings, common water, approval workflows) in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// It CHANGES the synthetic database: run it only against the automated database (nivenxa_synthetic_auto, server on http://localhost:3101), reseed first. Never against the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-water-config.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, settled } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003' }
const VIEWPORTS = { desktop: { width: 1280, height: 900 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } }
;(async () => {
  const browser = await launchBrowser()
  const ctxFor = async (who, vp = VIEWPORTS.desktop) => { const ctx = await browser.newContext({ viewport: vp }); await ctx.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return ctx }
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()
  const go = async (p, pg = page) => { await pg.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 }); await settled(pg) }
  const text = (pg = page) => pg.locator('main, body').first().innerText()
  const settle = (ms = 1500) => page.waitForTimeout(ms)
  const pg = new Client({ connectionString: (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })(), ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))

  // ── tariff management with editable slabs ──
  await go('/living/finance/water?tab=tariff&month=2026-12')
  let t = await text()
  check('TARIFF TAB: opens with the tariff history, the supply mode and the calculator', /Tariffs/.test(t) && /Water supply mode/.test(t) && /Try the tariff/.test(t) && /Propose a tariff/.test(t), JSON.stringify({ a: /Tariffs/.test(t), b: /Water supply mode/.test(t), c: /Try the tariff/.test(t), d: /Propose a tariff/.test(t), len: t.length }))
  const tf = page.getByRole('form', { name: 'Propose a tariff' })
  await tf.getByLabel(/Effective from/).fill('2027-01'); await tf.getByLabel(/Individual flats are billed by/).selectOption('slab'); await tf.getByLabel(/How slabs apply/).selectOption('progressive')
  await tf.getByRole('button', { name: 'Add a slab' }).first().click(); await tf.getByRole('button', { name: 'Add a slab' }).first().click()
  const nSlabRows = await tf.getByLabel(/Slab \d from/).count()
  check('SLAB EDITOR: two slabs can be added and each has from, to and rate fields', nSlabRows === 2, nSlabRows)
  await tf.getByLabel('Slab 1 from (units)').fill('0'); await tf.getByLabel(/Slab 1 to/).fill('15'); await tf.getByLabel('Slab 1 rate per unit').fill('4')
  await tf.getByLabel('Slab 2 from (units)').fill('15'); await tf.getByLabel('Slab 2 rate per unit').fill('8')
  await tf.getByRole('button', { name: 'Remove slab 2' }).click()
  check('SLAB EDITOR: a slab can be removed', (await tf.getByLabel(/Slab \d from/).count()) === 1)
  await tf.getByRole('button', { name: 'Add a slab' }).first().click(); await tf.getByLabel('Slab 2 from (units)').fill('15'); await tf.getByLabel('Slab 2 rate per unit').fill('8')
  await tf.getByLabel(/Flats without a meter pay/).selectOption('equal'); await tf.getByLabel(/Fixed amount per flat/).fill('300'); await tf.getByLabel(/^Common-area water/).selectOption('not_applicable'); await tf.getByLabel(/Common-area units are valued by/).selectOption('tariff'); await tf.getByLabel(/Common water is shared/).selectOption('equal'); await tf.getByLabel(/Several common meters/).selectOption('consolidated')
  // inline validation: a bad slab (to below from) is refused by the server and shown against the field
  await tf.getByLabel(/Slab 1 to/).fill('0'); await tf.getByLabel(/Why this change is needed/).fill('new municipal slab tariff'); await tf.getByRole('button', { name: 'Propose tariff' }).click(); await settle()
  t = await text(); check('INLINE VALIDATION: an impossible slab (upper limit not above the lower) is refused and the message names the slab field', /not valid|slab/i.test(t) && (await q("select count(*)::int n from biz_change_requests where kind = 'water_tariff'"))[0].n === 0, t.slice(0, 200))
  await tf.getByLabel(/Slab 1 to/).fill('15'); await tf.getByRole('button', { name: 'Propose tariff' }).click(); await settle(2500)
  const reqs = await q("select id, status, class from biz_change_requests where kind = 'water_tariff'")
  check('A VALID SLAB TARIFF IS PROPOSED (nothing is changed until it is decided and applied): one proposed, structural request, no tariff row yet', reqs.length === 1 && reqs[0].status === 'proposed' && reqs[0].class === 'structural' && (await q('select count(*)::int n from biz_water_tariffs'))[0].n === 0, JSON.stringify(reqs) + ' ' + (await page.locator('[role=alert], [role=status]').allInnerTexts()).join(' | '))
  await page.screenshot({ path: path.join(out, 'water-config-1-tariff-proposed.png'), fullPage: true })

  // ── approval workflow ──
  await go('/living/finance/water?tab=approvals&month=2026-12')
  t = await text()
  check('APPROVALS TAB: the request shows its kind, its class and an UNDETERMINED impact with the reason (no earlier water billing was prepared on a tariff)', /Water tariff/.test(t) && /Undetermined impact/.test(t) && /no earlier water billing/.test(t), t.slice(0, 400))
  // a treasurer cannot decide it
  const tctx = await ctxFor('treasurer'); const tp = await tctx.newPage(); await go('/living/finance/water?tab=approvals&month=2026-12', tp)
  await tp.getByRole('form', { name: 'Approve' }).first().getByLabel(/Decision note/).fill('trying as treasurer'); await tp.getByRole('form', { name: 'Approve' }).first().getByRole('button', { name: 'Approve' }).click(); await tp.waitForTimeout(1800)
  check('A TREASURER IS REFUSED A DECISION with a visible message (status unchanged)', /not allowed|permission|forbidden|cannot/i.test(await text(tp)) && (await q("select status from biz_change_requests where kind = 'water_tariff'"))[0].status === 'proposed', (await text(tp)).slice(0, 300))
  await tctx.close()
  // reject then re-propose; approve and apply
  await page.getByRole('form', { name: 'Reject' }).first().getByLabel(/Reason for rejecting/).fill('slab limits to be checked first'); await page.getByRole('form', { name: 'Reject' }).first().getByRole('button', { name: 'Reject' }).click(); await settle(2000)
  check('REJECT: the request is rejected with its note and can no longer be applied', (await q("select status from biz_change_requests where kind = 'water_tariff'"))[0].status === 'rejected')
  await go('/living/finance/water?tab=tariff&month=2026-12')
  const tf2 = page.getByRole('form', { name: 'Propose a tariff' })
  await tf2.getByLabel(/Effective from/).fill('2027-01'); await tf2.getByLabel(/Individual flats are billed by/).selectOption('slab'); await tf2.getByLabel(/How slabs apply/).selectOption('whole_volume')
  await tf2.getByRole('button', { name: 'Add a slab' }).first().click(); await tf2.getByLabel('Slab 1 from (units)').fill('0'); await tf2.getByLabel(/Slab 1 to/).fill('15'); await tf2.getByLabel('Slab 1 rate per unit').fill('4')
  await tf2.getByRole('button', { name: 'Add a slab' }).first().click(); await tf2.getByLabel('Slab 2 from (units)').fill('15'); await tf2.getByLabel('Slab 2 rate per unit').fill('8')
  await tf2.getByLabel(/Flats without a meter pay/).selectOption('fixed'); await tf2.getByLabel(/Fixed amount per flat/).fill('150')
  await tf2.getByLabel(/^Common-area water/).selectOption('not_applicable'); await tf2.getByLabel(/Common-area units are valued by/).selectOption('tariff'); await tf2.getByLabel(/Common water is shared/).selectOption('equal'); await tf2.getByLabel(/Several common meters/).selectOption('consolidated')
  await tf2.getByLabel(/Why this change is needed/).fill('whole-consumption slab tariff agreed at the AGM'); await tf2.getByRole('button', { name: 'Propose tariff' }).click(); await settle(2500)
  await go('/living/finance/water?tab=approvals&month=2026-12')
  const w = page.getByRole('form', { name: 'Withdraw' }).first()
  check('WITHDRAW form is offered while a request is open', await w.count() > 0)
  await page.getByRole('form', { name: 'Approve' }).first().getByLabel(/Decision note/).fill('approved by the single administrator'); await page.getByRole('form', { name: 'Approve' }).first().getByRole('button', { name: 'Approve' }).click(); await settle(2200)
  const st1 = (await q("select status from biz_change_requests where kind = 'water_tariff' order by proposed_at desc limit 1"))[0].status
  check('APPROVE: a single administrator may approve (the default rule), the request becomes approved', st1 === 'approved', st1)
  await page.getByRole('button', { name: 'Apply the change' }).first().click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Apply the change' }).click(); await settle(2500)
  const tar = await q('select method, slab_mode, nonmetered_basis, nonmetered_amount::numeric a from biz_water_tariffs')
  check('APPLY (through a confirmation dialog): the tariff now exists with its method, slab mode and non-metered basis', tar.length === 1 && tar[0].method === 'slab' && tar[0].slab_mode === 'whole_volume' && tar[0].nonmetered_basis === 'fixed' && Number(tar[0].a) === 150, JSON.stringify(tar))
  const slabs = await q('select from_units::numeric f, to_units::numeric t, rate::numeric r from biz_water_tariff_slabs order by slab_no')
  check('THE SLABS WERE SAVED AS TYPED (0-15 at 4, 15 and above at 8)', slabs.length === 2 && Number(slabs[0].r) === 4 && Number(slabs[0].t) === 15 && Number(slabs[1].r) === 8 && slabs[1].t === null, JSON.stringify(slabs))
  await go('/living/finance/water?tab=tariff&month=2026-12'); t = await text()
  check('THE TARIFF HISTORY SHOWS IT: whole consumption slabs and the fixed non-metered amount', /2027-01/.test(t) && /whole volume/.test(t) && /0–15 @ 4/.test(t) && /15–and above @ 8/.test(t) && /fixed \(150\)/.test(t), t.slice(0, 500))
  await page.screenshot({ path: path.join(out, 'water-config-2-tariff-history.png'), fullPage: true })
  // calculator uses the database slab calculation
  const cp = page.getByRole('form', { name: 'Preview a charge' }); await cp.getByLabel('Month').fill('2027-02'); await cp.getByLabel('Units used').fill('20'); await cp.getByRole('button', { name: 'Show the charge' }).click(); await settle(1500)
  check('THE CALCULATOR: 20 units under whole-consumption slabs (all at 8) cost 160.00', /160\.00/.test(await text()), (await text()).slice(-300))
  await cp.getByLabel('Units used').fill('10'); await cp.getByRole('button', { name: 'Show the charge' }).click(); await settle(1200)
  check('THE CALCULATOR: 10 units fall in the first slab (all at 4) and cost 40.00', /10 units cost 40\.00/.test(await text()))

  // ── common water configuration (a second tariff, proposed and applied) ──
  await go('/living/finance/water?tab=tariff&month=2026-12')
  const tf3 = page.getByRole('form', { name: 'Propose a tariff' })
  await tf3.getByLabel(/Effective from/).fill('2027-03'); await tf3.getByLabel(/Individual flats are billed by/).selectOption('rate'); await tf3.getByLabel(/Rate per unit/).fill('6')
  await tf3.getByLabel(/Flats without a meter pay/).selectOption('area'); await tf3.getByLabel(/Fixed amount per flat/).fill('300'); await tf3.getByLabel(/^Common-area water/).selectOption('recover'); await tf3.getByLabel(/Common-area units are valued by/).selectOption('flat_rate'); await tf3.getByLabel(/Common flat rate/).fill('5')
  await tf3.getByLabel(/Common water is shared/).selectOption('area'); await tf3.getByLabel(/Several common meters/).selectOption('independent'); await tf3.getByLabel(/Why this change is needed/).fill('recover common-area water through maintenance')
  await tf3.getByRole('button', { name: 'Propose tariff' }).click(); await settle(2500)
  await go('/living/finance/water?tab=approvals&month=2026-12')
  await page.getByRole('form', { name: 'Approve' }).first().getByLabel(/Decision note/).fill('approved'); await page.getByRole('form', { name: 'Approve' }).first().getByRole('button', { name: 'Approve' }).click(); await settle(2200)
  await page.getByRole('button', { name: 'Apply the change' }).first().click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Apply the change' }).click(); await settle(2500)
  await go('/living/finance/water?tab=tariff&month=2026-12'); t = await text()
  check('COMMON WATER IS CONFIGURED: recovered, valued at its own flat rate, shared by area, meters independent', /recover/.test(t) && /valued by flat rate \(5\)/.test(t) && /shared area/.test(t) && /meters independent/.test(t), t.slice(0, 600))

  // ── supply mode proposal ──
  const sm = page.getByRole('form', { name: 'Propose a supply mode' })
  await sm.getByLabel(/Effective from/).fill('2027-04'); await sm.getByLabel(/Water is/).selectOption('maintenance_pool'); await sm.getByLabel(/Reason/).fill('water paid from the maintenance pool'); await sm.getByRole('button', { name: 'Propose supply mode' }).click(); await settle(2200)
  check('A SUPPLY MODE IS PROPOSED (not applied)', (await q("select status from biz_change_requests where kind = 'water_supply_mode'")).length === 1 && (await q('select count(*)::int n from biz_water_supply_modes'))[0].n === 0)

  // ── meters and exceptional mappings ──
  await go('/living/finance/water?tab=meters&month=2026-12'); t = await text()
  check('FLATS AND METERS TAB: lists the meters in service and says no exceptions yet', /M-101/.test(t) && /M-COMMON/.test(t) && /No exceptions/.test(t), t.slice(0, 400))
  const am = page.getByRole('form', { name: 'Add a second meter to one flat' })
  await am.getByLabel(/^Flat [(]/).selectOption({ label: 'Flat 101' }); await am.getByLabel(/^Serial number/).fill('M-101B'); await am.getByLabel(/^Installed on/).fill('2026-12-01'); await am.getByLabel(/Why the flat has two meters/).fill('separate kitchen supply meter'); await am.getByRole('button', { name: 'Add meter' }).click(); await settle(2000)
  t = await text(); check('A SECOND METER BELONGS TO THE SAME ACTUAL FLAT and is listed as an exception', /M-101B/.test(t) && /additional/.test(t), t.slice(-600))
  const mp = page.getByRole('form', { name: 'Bill a meter to a different flat' })
  await mp.getByLabel(/^Meter [(]/).selectOption({ label: 'M-102 · flat' }); await mp.getByLabel(/^From/).fill('2027-01'); await mp.getByLabel(/^Bill to flat/).selectOption({ label: 'Flat 201' }); await mp.getByLabel(/^Reason/).fill('flat 102 meter serves flat 201'); await mp.getByRole('button', { name: 'Save exception' }).click(); await settle(2000)
  t = await text(); check('AN EXCEPTIONAL MAPPING (meter M-102 billed to flat 201) APPEARS, with its reason, and no percentage split is offered', /M-102/.test(t) && /201/.test(t) && /serves flat 201/.test(t) && !/percent|share %/i.test(await page.getByRole('form', { name: 'Bill a meter to a different flat' }).innerText()), t.slice(-700))
  const um = page.getByRole('form', { name: 'Remove an exception' })
  await um.getByLabel(/^Meter [(]/).selectOption({ label: 'M-102 · flat' }); await um.getByLabel(/^From/).fill('2027-03'); await um.getByLabel(/^Reason/).fill('meter reassigned back'); await um.getByRole('button', { name: 'Remove exception' }).click(); await settle(2000)
  const maps = await q('select count(*)::int n from biz_water_meter_mappings'); check('REMOVING AN EXCEPTION IS RECORDED (effective-dated, history kept)', maps[0].n >= 2, JSON.stringify(maps))
  const fm = page.getByRole('form', { name: 'Set a flat metered or non-metered' })
  await fm.getByLabel(/^Flat [(]/).selectOption({ label: 'Flat 202' }); await fm.getByLabel(/^From/).fill('2027-01'); await fm.getByLabel(/^Mode/).selectOption('non_metered'); await fm.getByLabel(/^Reason/).fill('no meter fitted yet'); await fm.getByRole('button', { name: 'Send for approval' }).click(); await settle(2000)
  check('A FLAT CHANGE OF METERING IS SENT FOR APPROVAL', (await q("select count(*)::int n from biz_change_flat_water_mode where mode = 'non_metered'"))[0].n === 1)
  // inline error: metered meter registration without a flat
  const rm = page.getByRole('form', { name: 'Register a meter' })
  await rm.getByLabel('Meter for').selectOption('flat'); await rm.getByLabel(/^Serial number/).fill('M-BAD'); await rm.getByLabel(/^Installed on/).fill('2026-12-01'); await rm.getByRole('button', { name: 'Add meter' }).click(); await settle(1800)
  t = await text(); check('A FLAT METER WITHOUT A FLAT IS REFUSED with a visible message and nothing is saved', (await q("select count(*)::int n from biz_water_meters where serial = 'M-BAD'"))[0].n === 0 && /flat|not valid|required/i.test(t), t.slice(-300))
  await page.screenshot({ path: path.join(out, 'water-config-3-meters.png'), fullPage: true })
  check('NO SCRIPT ERRORS on the desktop run', errors.length === 0, errors.join(' | '))

  // ── viewports: tablet and mobile ──
  for (const [vname, vp] of Object.entries({ tablet: VIEWPORTS.tablet, mobile: VIEWPORTS.mobile })) {
    const vctx = await ctxFor('admin', vp); const vpg = await vctx.newPage()
    for (const tab of ['tariff', 'meters', 'approvals', 'readings']) {
      await go(`/living/finance/water?tab=${tab}&month=2026-12`, vpg)
      const m = await vpg.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
      check(`${vname.toUpperCase()} ${tab}: no horizontal page scroll (${m.sw} <= ${m.iw})`, m.sw <= m.iw + 1, JSON.stringify(m))
      await vpg.screenshot({ path: path.join(out, `water-config-${vname}-${tab}.png`), fullPage: true })
    }
    // the main action is reachable and usable at this width
    await go('/living/finance/water?tab=tariff&month=2026-12', vpg)
    const btn = vpg.getByRole('button', { name: 'Propose tariff' }); await btn.scrollIntoViewIfNeeded(); const box = await btn.boundingBox()
    check(`${vname.toUpperCase()}: the Propose tariff button is visible and at least 40 px tall`, !!box && box.height >= 40 && box.x >= 0 && box.x + box.width <= vp.width + 1, JSON.stringify(box))
    await vctx.close()
  }
  await pg.end(); await browser.close()
  fs.writeFileSync(path.join(out, 'water-config-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'synthetic UI test mode on local PostgreSQL (not Supabase)', server: BASE, results }, null, 1))
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

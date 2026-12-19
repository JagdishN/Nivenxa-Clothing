/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow for the payments screen in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase).
// It CHANGES the synthetic database: only the automated one (nivenxa_synthetic_auto, server on http://localhost:3101), never the owner's on port 3100. Reseed first.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-payments.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, pressAndAnswer } = require('./lib/browser.cjs')
const { Client } = require('pg')
const dbUrl = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used: this suite records money, and port 3100 is the owner\'s.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)) }
;(async () => {
  const pg = new Client({ connectionString: dbUrl, ssl: false }); await pg.connect(); await pg.query("select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', false)")   // the views answer as the synthetic administrator
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const browser = await launchBrowser(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 2200 } })
  await ctx.addCookies([{ name: 'nx_synthetic_user', value: '10000000-0000-4000-8000-000000000001', url: BASE }])
  const page = await ctx.newPage(); const go = (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 }); const text = () => page.locator('body').innerText()
  await go('/living/finance/payments?tab=history'); let t = await text()
  check('history shows the seeded payments with allocated and unallocated amounts', /Received/.test(t) && /Used for dues/.test(t) && /Not used for dues/.test(t) && /Changes to how it was used \(\d+\)/.test(t) && /UTR-SYNTH/.test(t), t.slice(0, 400))
  await page.screenshot({ path: path.join(out, 'payments-history.png'), fullPage: true })
  await go('/living/finance/payments?tab=record'); t = await text()
  check('the record form states that screenshots and payment-app launches do not confirm a payment', /does not confirm a payment/.test(t))
  const form = page.getByRole('form', { name: 'Record a confirmed payment' })
  const opts = await form.getByLabel('How you confirmed it').locator('option').allInnerTexts()
  check('only manager-confirmed evidence can be chosen', opts.length === 3 && !opts.some((o) => /screenshot|app/i.test(o)), opts.join('|'))
  await form.getByLabel('Flat').selectOption({ label: '102' }); await form.getByLabel('Amount received').fill('1000'); await form.getByLabel('Reference').fill('UTR-UI-0001')
  await form.getByLabel('Choose the bills').check(); await page.waitForTimeout(500)
  t = await text(); check('selecting a flat lists its unpaid bills with amounts owed', /Unpaid bills/.test(t) && /2026-11/.test(t))
  await form.getByLabel(/Amount for 2026-11/).first().fill('600'); await page.waitForTimeout(300)
  check('the form shows what is selected and that the rest needs a choice; it cannot be recorded without one', /Selected ₹600\.00 of ₹1,000\.00/.test(await text()) && await form.getByRole('button', { name: 'Record payment' }).isDisabled(), (await form.innerText()).slice(-500))
  // package 7g: money left over is never placed silently. The server lists what can happen to it, and the manager chooses.
  await pressAndAnswer(page, form.getByRole('button', { name: 'See what can happen to the remaining ₹400.00' }), /payment\/preview-remainder/)
  const rest = form.getByRole('group', { name: /What happens to the remaining ₹400\.00/ }); const choices = await rest.innerText()
  check('the choices for the remaining money are shown with their amounts, and nothing is chosen for the manager', /Keep it as an advance/.test(choices) && /Hold it as unapplied money/.test(choices) && (await rest.locator('input:checked').count()) === 0 && await form.getByRole('button', { name: 'Record payment' }).isDisabled(), choices)
  await rest.getByRole('radio', { name: /^\s*Keep it as an advance/ }).check()
  await page.screenshot({ path: path.join(out, 'payments-record.png'), fullPage: true })
  const bill = (await q("select bill_id from biz_v_maintenance_bills where apartment_id = 'a0000000-0000-4000-8000-00000000000a' and flat_no = '102' and month = '2026-11-01' limit 1"))[0]
  const owedSql = 'select outstanding::numeric o from biz_v_maintenance_bills where bill_id = $1', advSql = "select coalesce(sum(a.advance_balance), 0)::numeric b from biz_v_advances a join living_flats f on f.id = a.flat_id where f.flat_no = '102' and a.apartment_id = 'a0000000-0000-4000-8000-00000000000a'"
  const owed0 = Number((await q(owedSql, [bill.bill_id]))[0].o), adv0 = Number((await q(advSql))[0].b)
  const before = (await q("select count(*)::int n from biz_resident_payments where reference = 'UTR-UI-0001'"))[0].n
  await form.getByRole('button', { name: 'Record payment' }).click()
  const effect = await form.getByRole('group', { name: 'Check what this will do' }).innerText()
  check('the effect is explained and nothing is recorded until it is confirmed', /₹1,000\.00/.test(effect) && /102/.test(effect) && before === 0 && (await q("select count(*)::int n from biz_resident_payments where reference = 'UTR-UI-0001'"))[0].n === 0, effect)
  await pressAndAnswer(page, form.getByRole('button', { name: 'Yes, go ahead' }), /payment\/record/); await page.waitForTimeout(800)
  t = await form.innerText(); check('the payment is recorded and the part kept as an advance is reported', /₹400\.00/.test(t) && /advance/i.test(t) && (await form.getByRole('status').count()) > 0, t.slice(-300))
  const pay = await q("select id, amount::numeric a, status from biz_resident_payments where reference = 'UTR-UI-0001'")
  const parts = pay.length ? await q('select target_kind k, sum(amount)::numeric a from biz_v_payment_settlements where payment_id = $1 group by 1 order by 1', [pay[0].id]) : []
  const owed1 = Number((await q(owedSql, [bill.bill_id]))[0].o), adv1 = Number((await q(advSql))[0].b)
  const alloc = Number((await q('select coalesce(sum(amount), 0)::numeric a from biz_allocation_events where payment_id = $1 and bill_id = $2', [pay[0] && pay[0].id, bill.bill_id]))[0].a)
  check('RECONCILIATION: one payment of 1,000 = 600 to the chosen bill + 400 advance; the bill owes 600 less and the advance is 400 more', pay.length === 1 && Number(pay[0].a) === 1000 && alloc === 600 && owed0 - owed1 === 600 && adv1 - adv0 === 400, JSON.stringify({ pay, alloc, owed0, owed1, adv0, adv1 }))
  await go('/living/finance/payments?tab=settled'); t = await text()
  check('What each payment paid: the 600 for the bill is listed, and how it was placed is in words (never the stored word "explicit")', /Bill for 2026-11 \(chosen\)\s*₹600\.00/.test(t) && !/explicit/.test(t), t.slice(0, 600))
  // OPEN DEFECT CR-11 (19 Dec 2026): the view biz_v_payment_settlements (7g) has no line for a remainder kept as an advance when the payment is recorded, although the page says it lists it. The money itself is right
  // (the reconciliation above). The correction is a database package and waits for the owner's approval; until then this check fails on purpose and must not be removed or relaxed.
  check('CR-11 What each payment paid: the parts listed for the payment add up to the whole payment, including the 400 kept as an advance', parts.reduce((a, x) => a + Number(x.a), 0) === 1000 && Number((parts.find((x) => x.k === 'advance') || {}).a) === 400, JSON.stringify(parts))
  await go('/living/finance/payments?tab=history'); t = await text(); check('the new payment appears in the history', /UTR-UI-0001/.test(t))
  await go('/living/finance/credits'); t = await text()
  check('advances and reimbursements are shown as separate things', /Advances/.test(t) && /Owed to residents/.test(t) && /An advance is money a resident paid ahead/.test(t) && /The two are kept apart/.test(t) && /102/.test(t) && /₹400\.00/.test(t), t.slice(0, 500))
  await page.screenshot({ path: path.join(out, 'payments-advances.png'), fullPage: true })
  // a resident sees only their own flat
  const r = await browser.newContext({ viewport: { width: 1280, height: 1400 } }); await r.addCookies([{ name: 'nx_synthetic_user', value: '30000000-0000-4000-8000-000000000003', url: BASE }])
  const rp = await r.newPage(); await rp.goto(BASE + '/living/finance/payments', { waitUntil: 'networkidle', timeout: 120000 }); const rt = await rp.locator('body').innerText()
  check('a resident sees only their own flat payments and no record form', /My payments/.test(rt) && !/Record a confirmed payment/.test(rt) && !/UTR-SYNTH-seed-pay-102/.test(rt) && !/UTR-UI-0001/.test(rt))
  await rp.screenshot({ path: path.join(out, 'payments-resident.png'), fullPage: true })
  await pg.end(); await browser.close()
  fs.writeFileSync(path.join(out, 'payments-workflow-results.json'), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, not real authentication or Supabase', log }, null, 1))
  console.log(`\n${log.length - failed}/${log.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

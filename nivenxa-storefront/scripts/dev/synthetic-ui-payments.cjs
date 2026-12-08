/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow for the payments screen in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase).
//   node scripts/dev/synthetic-ui-payments.cjs <output folder>   (after scripts/dev/synthetic-ui-seed.cjs; needs the synthetic dev server on http://localhost:3100)
const fs = require('fs'), path = require('path')
const { chromium } = require('playwright')
const BASE = process.env.SYNTH_URL || 'http://localhost:3100'
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Local URL only.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)) }
;(async () => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 2200 } })
  await ctx.addCookies([{ name: 'nx_synthetic_user', value: '10000000-0000-4000-8000-000000000001', url: BASE }])
  const page = await ctx.newPage(); const go = (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 }); const text = () => page.locator('body').innerText()
  await go('/living/finance/payments?tab=history'); let t = await text()
  check('history shows the seeded payments with allocated and unallocated amounts', /Received/.test(t) && /Allocation history/.test(t) && /UTR-SYNTH/.test(t))
  await page.screenshot({ path: path.join(out, 'payments-history.png'), fullPage: true })
  await go('/living/finance/payments?tab=record'); t = await text()
  check('the record form states that screenshots and payment-app launches do not confirm a payment', /does not confirm a payment/.test(t))
  const form = page.getByRole('form', { name: 'Record a payment' })
  const opts = await form.getByLabel('How you confirmed it').locator('option').allInnerTexts()
  check('only manager-confirmed evidence can be chosen', opts.length === 3 && !opts.some((o) => /screenshot|app/i.test(o)), opts.join('|'))
  await form.getByLabel('Flat').selectOption({ label: '102' }); await form.getByLabel('Amount received').fill('1000'); await form.getByLabel('Reference').fill('UTR-UI-0001')
  await form.getByLabel('Choose the bills').check(); await page.waitForTimeout(500)
  t = await text(); check('selecting a flat lists its unpaid bills with amounts owed', /Unpaid bills/.test(t) && /2026-11/.test(t))
  await form.getByLabel(/Amount for 2026-11/).first().fill('600'); await page.waitForTimeout(300)
  check('the form shows what is selected and what stays unallocated', /Selected/.test(await text()) && /stays unallocated/.test(await text()))
  await page.screenshot({ path: path.join(out, 'payments-record.png'), fullPage: true })
  await form.getByRole('button', { name: 'Record payment' }).click(); await page.waitForTimeout(2500)
  t = await text(); check('the payment is recorded and the unallocated remainder is reported', /Recorded\./.test(t) && /400/.test(t) || /unallocated/.test(t), t.slice(0, 200))
  await go('/living/finance/payments?tab=history'); t = await text(); check('the new payment appears in the history', /UTR-UI-0001/.test(t))
  await go('/living/finance/payments?tab=advances'); t = await text()
  check('advances and reimbursements are shown as separate things', /Advances held/.test(t) && /Reimbursements owed/.test(t) && /never netted/.test(t))
  await page.screenshot({ path: path.join(out, 'payments-advances.png'), fullPage: true })
  // a resident sees only their own flat
  const r = await browser.newContext({ viewport: { width: 1280, height: 1400 } }); await r.addCookies([{ name: 'nx_synthetic_user', value: '30000000-0000-4000-8000-000000000003', url: BASE }])
  const rp = await r.newPage(); await rp.goto(BASE + '/living/finance/payments', { waitUntil: 'networkidle', timeout: 120000 }); const rt = await rp.locator('body').innerText()
  check('a resident sees only their own flat payments and no record form', /My payments/.test(rt) && !/Record a confirmed payment/.test(rt) && !/UTR-SYNTH-seed-pay-102/.test(rt) && !/UTR-UI-0001/.test(rt))
  await rp.screenshot({ path: path.join(out, 'payments-resident.png'), fullPage: true })
  await browser.close()
  fs.writeFileSync(path.join(out, 'payments-workflow-results.json'), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, not real authentication or Supabase', log }, null, 1))
  console.log(`\n${log.length - failed}/${log.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

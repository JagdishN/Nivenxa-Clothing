/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow test in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase): an administrator resolves the December water readiness blockers through
// the real forms, prepares the calculation and publishes. It changes the synthetic database: re-run scripts/dev/synthetic-ui-seed.cjs to reset. Needs the synthetic dev server (default http://localhost:3100).
//   node scripts/dev/synthetic-ui-workflow.cjs <output folder>
const fs = require('fs'), path = require('path')
const { chromium } = require('playwright')
const BASE = process.env.SYNTH_URL || 'http://localhost:3100'
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Local URL only.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)) }
;(async () => {
  const browser = await chromium.launch(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 2000 } })
  await ctx.addCookies([{ name: 'nx_synthetic_user', value: '10000000-0000-4000-8000-000000000001', url: BASE }])
  const page = await ctx.newPage(); const go = (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 })
  const text = () => page.locator('main, body').first().innerText()

  await go('/living/finance/water?tab=billing&month=2026-12')
  let t = await text(); check('readiness shows the blockers with direct links', /No water reading for flat 301/.test(t) && /No water reading for flat 302/.test(t) && /cost/i.test(t) || /3 things to fix first|things to fix first/.test(t))
  check('a direct link leads to the readings tab', (await page.getByRole('link', { name: /Enter the reading/ }).first().getAttribute('href')).includes('tab=readings'))

  // preparing before fixing is refused by the database and says why (nothing is saved)
  await page.getByRole('button', { name: 'Prepare and calculate' }).click(); await page.getByRole('status').filter({ hasText: /not valid|missing|try again/i }).first().waitFor({ timeout: 30000 }).catch(() => undefined)
  t = await text(); check('calculating with missing inputs is refused with a visible message', /not valid|missing|try again/i.test(t), t.slice(0, 200))

  // enter the three missing readings through the form
  await go('/living/finance/water?tab=readings&month=2026-12')
  const enter = async (meterLabel, closing, opening) => {
    const form = page.getByRole('form', { name: 'Enter a reading' })
    await form.getByLabel(/Meter/).selectOption({ label: meterLabel }); if (opening) await form.getByLabel(/Opening/).fill(String(opening))
    await form.getByLabel(/Closing reading/).fill(String(closing)); await form.getByLabel(/Reading date/).fill('2026-12-07'); await form.getByRole('button', { name: 'Save reading' }).click(); await page.waitForTimeout(1500)
  }
  await enter('M-301 · flat', 120, 80 + 12); await enter('M-302 · flat', 95, 60 + 15); await enter('M-COMMON · common', 78, 60)
  t = await text(); check('readings appear in the table, including the estimate with its reason', /301/.test(t) && /302/.test(t) && /Estimated/.test(t) && /meter glass broken/.test(t))
  await page.screenshot({ path: path.join(out, 'workflow-1-readings-entered.png'), fullPage: true })

  // supply cost
  await go('/living/finance/water?tab=supply&month=2026-12')
  const sup = page.getByRole('form', { name: 'Record supply for this month' })
  await sup.getByLabel(/Source/).selectOption({ label: 'Private tanker 10 kL (private tanker)' }); await sup.getByLabel(/Quantity delivered/).fill('20000'); await sup.getByLabel(/^Cost/).fill('4200'); await sup.getByRole('button', { name: 'Add supply' }).click(); await page.waitForTimeout(1500)
  check('supply cost appears for the month', /4,200\.00/.test(await text()))

  await go('/living/finance/water?tab=billing&month=2026-12')
  t = await text(); check('readiness is now ready', /Ready to calculate/.test(t), t.slice(0, 400))
  await page.getByRole('button', { name: 'Prepare and calculate' }).click(); await page.waitForTimeout(2000)
  t = await text(); check('the calculation shows actual cost, billed amount and the unbilled recovery gap (from the database)', /Actual water cost/.test(t) && /Unbilled recovery gap/.test(t) && /Billed to flats/.test(t))
  await page.screenshot({ path: path.join(out, 'workflow-2-calculated.png'), fullPage: true })

  await page.getByRole('button', { name: 'Publish water bills' }).first().click(); await page.waitForTimeout(500)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish water bills' }).click(); await page.waitForTimeout(2500)
  await go('/living/finance/water?tab=history&month=2026-12'); t = await text()
  check('history shows December as published', /2026-12/.test(t) && /published/i.test(t))
  await go('/living/finance/maintenance?tab=collection&month=2026-12'); t = await text()
  check('the water bills appear for collection, unpaid', /Water/.test(t) && /Unpaid/.test(t))
  await page.screenshot({ path: path.join(out, 'workflow-3-collection.png'), fullPage: true })

  // a resident cannot use the manager workspace
  const rctx = await browser.newContext({ viewport: { width: 1280, height: 900 } }); await rctx.addCookies([{ name: 'nx_synthetic_user', value: '30000000-0000-4000-8000-000000000003', url: BASE }])
  const rp = await rctx.newPage(); await rp.goto(BASE + '/living/finance/water?tab=billing&month=2026-12', { waitUntil: 'networkidle', timeout: 120000 })
  await rp.waitForURL((u) => !/\/finance\/water/.test(u.toString()), { timeout: 30000 }).catch(() => undefined)   // the redirect is delivered to the browser after the first render
  check('a resident is redirected away from the water workspace', !/\/finance\/water/.test(rp.url()), rp.url())
  await browser.close()
  fs.writeFileSync(path.join(out, 'workflow-results.json'), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, not real authentication or Supabase', log }, null, 1))
  console.log(`\n${log.length - failed}/${log.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

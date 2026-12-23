/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow test in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase): an administrator resolves the December water readiness blockers through
// the real forms, prepares the calculation and publishes. It changes the synthetic database: re-run scripts/dev/synthetic-ui-seed.cjs to reset. Needs the synthetic dev server (default http://localhost:3100).
//   node scripts/dev/synthetic-ui-workflow.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, confirmForm } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used (port 3100 is the owner\'s).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail)) }
;(async () => {
  const browser = await launchBrowser(); const ctx = await browser.newContext({ viewport: { width: 1280, height: 2000 } })
  await ctx.addCookies([{ name: 'nx_synthetic_user', value: '10000000-0000-4000-8000-000000000001', url: BASE }])
  const page = await ctx.newPage(); const go = (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 })
  const text = () => page.locator('main, body').first().innerText()

  // Water Overview: the Readings card counts what is missing and links to step 2 of Prepare bills; the month's actions are under More actions
  const more = async (name) => { await page.getByRole('button', { name: 'More actions', exact: true }).click(); await page.getByRole('button', { name, exact: true }).click() }
  const details = async () => { const b = page.getByRole('button', { name: /^Details for / }); if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click() }
  await go('/living/finance/water?tab=billing&month=2026-12')
  let t = await text(); check('the Readings card shows how many readings are still to fix', /3 to fix/.test(t), t.slice(0, 900))
  check('its link leads to step 2 of Prepare bills', (await page.getByRole('link', { name: /^Open step 2 of Prepare bills/ }).getAttribute('href')).includes('step=meter_readings'))

  // preparing before fixing is refused by the database and says why (nothing is saved)
  await more('Prepare and calculate water only'); await page.getByRole('status').filter({ hasText: /not valid|missing|try again/i }).first().waitFor({ timeout: 30000 }).catch(() => undefined)
  t = await text(); check('calculating with missing inputs is refused with a visible message', /not valid|missing|try again/i.test(t), t.slice(0, 200))

  // enter the three missing readings through the form in the heading of Details for December
  await go('/living/finance/water?tab=billing&month=2026-12')
  const enter = async (meterLabel, closing, opening) => {
    await page.getByRole('button', { name: 'Enter one reading', exact: true }).click(); const form = page.getByRole('dialog', { name: 'Enter one reading' }); await form.waitFor()   // the form opens in a side panel (UI step 1)
    await form.getByLabel(/Meter/).selectOption({ label: meterLabel }); if (opening) await form.getByLabel(/Opening/).fill(String(opening))
    await form.getByLabel(/Closing reading/).fill(String(closing)); await form.getByLabel(/Reading date/).fill('2026-12-07'); await confirmForm(page, form, 'Save reading'); await page.waitForTimeout(800); if (await form.isVisible()) await form.getByRole('button', { name: 'Close', exact: true }).click()
  }
  await enter('M-301 · A flat', 120, 80 + 12); await enter('M-302 · A flat', 95, 60 + 15); await enter('M-COMMON · Common area', 78, 60)
  await details(); t = await text(); check('readings appear in the table, including the estimate with its reason', /301/.test(t) && /302/.test(t) && /Estimated/.test(t) && /meter glass broken/.test(t))
  await page.screenshot({ path: path.join(out, 'workflow-1-readings-entered.png'), fullPage: true })

  // supply cost: added in step 3 of Prepare bills
  await go('/living/finance/billing?step=water_supply&month=2026-12')
  await page.getByRole('button', { name: 'Add supply', exact: true }).click(); const sup = page.getByRole('dialog', { name: 'Add supply' }).getByRole('form', { name: 'Add supply' }); await sup.waitFor()
  await sup.getByLabel('Source').selectOption({ label: 'Private tanker 10 kL (private tanker)' }); await sup.getByLabel(/^(Quantity|Number of tankers)$/).fill('20000'); await sup.getByLabel('Cost').fill('4200'); await sup.getByRole('button', { name: 'Add supply' }).click(); await page.getByRole('dialog', { name: 'Add supply' }).waitFor({ state: 'hidden', timeout: 30000 }); await page.waitForTimeout(800)
  check('supply cost appears for the month', /4,200\.00/.test(await text()))

  await go('/living/finance/water?tab=billing&month=2026-12')
  t = await text(); check('nothing is left to fix in the readings', !/\d+ to fix/.test(t), t.slice(0, 400))
  await more('Prepare and calculate water only'); await page.waitForTimeout(2000)
  await go('/living/finance/water?tab=billing&month=2026-12'); await details()
  t = await text(); check('the calculation shows actual cost, billed amount and what was billed above or below the cost (from the database)', /Actual water cost/.test(t) && /(Billed above cost|Not yet billed)/.test(t) && /Billed to flats/.test(t))
  await page.screenshot({ path: path.join(out, 'workflow-2-calculated.png'), fullPage: true })

  await more('Publish water only'); await page.waitForTimeout(500)
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish water only' }).click(); await page.waitForTimeout(2500)
  await go('/living/finance/water?tab=history&month=2026-12'); t = await text()
  check('history shows December as published', /Published/.test(await page.getByRole('row').filter({ hasText: 'Dec 2026' }).innerText().catch(() => '')), t.slice(0, 900))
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

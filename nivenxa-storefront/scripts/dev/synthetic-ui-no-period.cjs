/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser check, SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase): recording expenses must NOT depend on a billing period.
// Uses "Synthetic Orchard" (no billing period of any kind, no expense). Needs the seed and the synthetic dev server on http://localhost:3100.
//   node scripts/dev/synthetic-ui-no-period.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used (port 3100 is the owner\'s).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const ADMIN = '90000000-0000-4000-8000-000000000009', TREAS = 'b1000000-0000-4000-8000-00000000000b'
;(async () => {
  const browser = await launchBrowser()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1800 } }); await ctx.addCookies([{ name: 'nx_synthetic_user', value: TREAS, url: BASE }]); const page = await ctx.newPage()
  const text = () => page.locator('body').innerText()
  await page.goto(BASE + '/living/home', { waitUntil: 'networkidle' }); await page.waitForTimeout(500)
  check('the synthetic test-mode banner is visible on the dashboard (every page of the app, not only the finance screens)', /SYNTHETIC UI TEST MODE/.test(await text()))
  await page.getByRole('link', { name: 'Expenses', exact: true }).first().click(); await page.waitForURL('**/living/finance/expenses', { timeout: 60000 }); await page.waitForTimeout(800)
  await page.getByText(/No expenses/).first().waitFor({ timeout: 30000 }).catch(() => undefined)
  let t = await text()
  check('the Expenses navigation link opens the finance expenses screen', /\/living\/finance\/expenses$/.test(page.url()))
  check('no billing period exists, yet there is no "Start a billing period" dead end', !/Start a billing period/i.test(t))
  check('an empty state is shown instead of a blank page, with a New expense action', /No expenses/.test(t) && await page.getByRole('button', { name: 'New expense' }).isVisible())
  await page.goto(BASE + '/living/expenses', { waitUntil: 'networkidle' }); await page.waitForTimeout(1500)
  check('the legacy /living/expenses address also leads to the finance screen', /\/living\/finance\/expenses$/.test(page.url()), page.url())
  await page.goto(BASE + '/living/finance/expenses', { waitUntil: 'networkidle' })   // the old address reloads the new page once, about a second after arriving
  await page.getByRole('button', { name: 'New expense' }).click(); await page.waitForTimeout(300)
  const panel = page.getByRole('dialog', { name: 'New expense' })
  await panel.getByLabel('Category', { exact: true }).selectOption({ index: 1 }); await panel.getByLabel('Description').fill('Gate motor repair'); await panel.getByLabel('Amount').first().fill('7500')
  await panel.getByLabel('The apartment bears it').check()
  await panel.getByRole('button', { name: 'Save draft' }).click(); await page.getByRole('button', { name: 'Open Gate motor repair' }).waitFor({ timeout: 60000 }).catch(() => undefined); await page.waitForTimeout(500)
  check('an expense is recorded with NO billing period and appears in the history', /Gate motor repair/.test(await text()))
  await page.getByRole('button', { name: 'New expense' }).click(); await page.waitForTimeout(300)
  await panel.getByLabel('Category', { exact: true }).selectOption({ index: 1 }); await panel.getByLabel('Description').fill('Roof leak repair'); await panel.getByLabel('Amount').first().fill('12000')
  await panel.getByLabel('Recover from flats in maintenance').check(); await panel.getByText(/Include the expense in:/).first().waitFor({ timeout: 30000 }).catch(() => undefined); await page.waitForTimeout(300)   // the choice comes from the server
  const pt = await panel.innerText()
  check('recovery planning works before any billing period exists: the cycle choice is offered (nothing is published)', /Include the expense in:/.test(pt), pt.slice(0, 300))
  await panel.getByRole('button', { name: 'Save draft' }).click(); await page.getByRole('button', { name: 'Open Roof leak repair' }).waitFor({ timeout: 60000 }).catch(() => undefined); await page.waitForTimeout(500)
  { const tx = await text(); check('a recoverable expense is recorded with a plan and no billing period', /Roof leak repair/.test(tx), tx.slice(0, 1500)) }
  await page.screenshot({ path: path.join(out, 'no-billing-period-expenses.png'), fullPage: true })
  await browser.close()
  console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

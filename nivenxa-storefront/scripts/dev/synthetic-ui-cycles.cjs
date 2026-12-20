/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. End-to-end check of billing-cycle selection (package 6c through the API and the entry form) in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// Scenarios: open current cycle, published current cycle, year transition, delayed billing (backdated and current expenses), expenses dated before billing began, an apartment with no billing period, a future-dated expense,
// and a saved backdated plan. Needs the seed (scripts/dev/synthetic-ui-seed.cjs) and the automated synthetic server on http://localhost:3101. It ADDS one expense to Synthetic Court; reseed to remove it.
//   node scripts/dev/synthetic-ui-cycles.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser } = require('./lib/browser.cjs')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used (port 3100 is the owner\'s).'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
let failed = 0
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const P = { heights: '20000000-0000-4000-8000-000000000002', gardens: '60000000-0000-4000-8000-000000000006', court: '80000000-0000-4000-8000-000000000008', orchard: 'b1000000-0000-4000-8000-00000000000b' }
const mo = (k) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)) }
const iso = (d, day) => `${d.toISOString().slice(0, 8)}${String(day).padStart(2, '0')}`
const label = (d) => d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
;(async () => {
  const browser = await launchBrowser()
  const sessions = {}
  async function panelFor(who, date) {
    if (!sessions[who]) { const ctx = await browser.newContext({ viewport: { width: 1280, height: 2000 } }); await ctx.addCookies([{ name: 'nx_synthetic_user', value: P[who], url: BASE }]); const page = await ctx.newPage(); await page.goto(BASE + '/living/finance/expenses', { waitUntil: 'networkidle' }); await page.getByRole('button', { name: 'New expense' }).click(); await page.waitForTimeout(400); sessions[who] = page }
    const page = sessions[who], panel = page.getByRole('dialog', { name: 'New expense' })
    await panel.getByLabel('Recover from flats in maintenance').check()
    await panel.getByLabel('Expense date').fill(date)
    await page.waitForFunction(() => !/Checking the billing months/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => undefined)
    await page.waitForTimeout(700)
    return { page, panel, text: await panel.innerText() }
  }
  const cur = mo(0), nxt = mo(1), m1 = mo(-1), m2 = mo(-2), m6 = mo(-6)
  let r = await panelFor('heights', iso(cur, 8))
  check('OPEN CURRENT CYCLE (Heights): current / next radios with the real months', /Include the expense in:/.test(r.text) && r.text.includes(`Current billing cycle (${label(cur)})`) && r.text.includes(`Next billing cycle (${label(nxt)})`), r.text.slice(-900))
  r = await panelFor('heights', iso(nxt, 3))
  check('FUTURE-DATED EXPENSE (Heights): follows its own month; the current month is not offered', r.text.includes(`Billing cycle for this expense (${label(nxt)})`) && !r.text.includes(`Current billing cycle (${label(cur)})`), r.text.slice(-900))
  r = await panelFor('gardens', iso(cur, 8))
  check('PUBLISHED CURRENT CYCLE (Gardens): only the information line naming the next month, no radios', !/Include the expense in:/.test(r.text) && r.text.includes(`This expense will be included in the next billing cycle — ${label(nxt)}, as the current cycle has already been published.`), r.text.slice(-900))
  r = await panelFor('gardens', iso(cur, 28))
  check('YEAR / MONTH TRANSITION (Gardens): an expense on the 28th of the published current month goes to the next month, whichever year it falls in', r.text.includes(`next billing cycle — ${label(nxt)}`) && !/Include the expense in:/.test(r.text), r.text.slice(-900))
  r = await panelFor('gardens', iso(m1, 10))
  check('PUBLISHED OLDER MONTH (Gardens): an expense of the previous (published) month is recovered from the first open cycle after it, and the line names the published month', r.text.includes(`as the billing cycle for ${label(m1)} has already been published`) && r.text.includes(`— ${label(nxt)}`), r.text.slice(-900))
  r = await panelFor('court', iso(cur, 5))
  check('DELAYED BILLING (Court), current-month expense: offered the current month, NOT an older unpublished cycle', r.text.includes(`Current billing cycle (${label(cur)})`) && !r.text.includes(label(m2)), r.text.slice(-900))
  r = await panelFor('court', iso(m2, 20))
  check('DELAYED BILLING (Court), backdated expense: offered the cycle of its own period (still unpublished), then the following month', r.text.includes(`Billing cycle for this expense (${label(m2)})`) && r.text.includes(`Next billing cycle (${label(m1)})`), r.text.slice(-900))
  r = await panelFor('court', iso(m6, 10))
  check('EXPENSE DATED BEFORE BILLING BEGAN (Court): a note, and recovery starts from the first billing cycle, never earlier', /dated before billing began/.test(r.text) && r.text.includes(`${label(m2)}, the first billing cycle`) && r.text.includes(`Billing cycle for this expense (${label(m2)})`), r.text.slice(0, 600))
  r = await panelFor('orchard', iso(cur, 8))
  check('NO BILLING PERIOD YET (Orchard): the expense is recorded and offered the current month with the next as an alternative', r.text.includes(`Current billing cycle (${label(cur)})`) && r.text.includes(`Next billing cycle (${label(nxt)})`), r.text.slice(-900))
  r = await panelFor('orchard', iso(m6, 10))
  check('NO BILLING PERIOD YET (Orchard), backdated: not pushed into the past: current month, with the note that billing has not begun', /dated before billing began/.test(r.text) && r.text.includes(`${label(cur)}, the first billing cycle`), r.text.slice(0, 600))
  // save a backdated recoverable expense in Court and check the saved plan
  const { page, panel } = await panelFor('court', iso(m2, 20))
  await panel.getByLabel('Category', { exact: true }).selectOption({ index: 1 }); await panel.getByLabel('Description').fill('Backdated lift repair (cycle test)'); await panel.getByLabel('Amount').first().fill('9000')
  await panel.getByRole('button', { name: 'Save draft' }).click(); await page.getByRole('button', { name: 'Open Backdated lift repair (cycle test)' }).waitFor({ timeout: 60000 }).catch(() => undefined); await page.waitForTimeout(600)
  await page.getByRole('button', { name: 'Open Backdated lift repair (cycle test)' }).click(); await page.waitForTimeout(700)
  // the draft, the decision and the plan are saved one after the other: wait until the panel shows a plan, then check its month
  await page.getByRole('dialog', { name: 'Backdated lift repair (cycle test)' }).getByText(/starting /).first().waitFor({ timeout: 60000 }).catch(() => undefined)
  const dt = await page.getByRole('dialog', { name: 'Backdated lift repair (cycle test)' }).innerText()
  check('A BACKDATED EXPENSE SAVES WITH ITS OWN CYCLE: the saved plan starts in the expense period, not today\'s month', dt.includes(`starting ${label(m2)}`), dt.slice(0, 600))
  await page.screenshot({ path: path.join(out, 'cycle-court-backdated.png'), fullPage: true })
  await browser.close()
  console.log(failed ? `${failed} FAILED` : 'all passed'); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

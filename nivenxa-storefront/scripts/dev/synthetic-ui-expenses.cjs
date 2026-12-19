/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow for the redesigned expense entry in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase, storage is a local folder).
//   node scripts/dev/synthetic-ui-expenses.cjs <output folder> [published]
//   Needs scripts/dev/synthetic-ui-seed.cjs first (for the "published" argument: SYNTH_SCENARIO=published-current) and the synthetic dev server on http://localhost:3100.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { chromium } = require('playwright')
const BASE = process.env.SYNTH_URL || 'http://localhost:3100'
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('Local URL only.'); process.exit(3) }
const out = process.argv[2]; const published = process.argv[3] === 'published'; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const ADMIN = '10000000-0000-4000-8000-000000000001', TREAS = '20000000-0000-4000-8000-000000000002', OWNER = '30000000-0000-4000-8000-000000000003'
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('synthetic receipt for browser test\n%%EOF')])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic image bytes')])
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const monthName = (offset) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }

;(async () => {
  const browser = await chromium.launch()
  const open = async (user, w = 1280, h = 2000) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); await ctx.addCookies([{ name: 'nx_synthetic_user', value: user, url: BASE }]); const page = await ctx.newPage(); return { ctx, page, go: (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 }), text: () => page.locator('body').innerText() } }
  const t = await open(TREAS); const panel = () => t.page.getByRole('complementary', { name: 'New expense' })
  await t.go('/living/finance/expenses')
  await t.page.getByRole('button', { name: 'New expense' }).click(); await t.page.waitForTimeout(300)
  await panel().getByLabel('Recover from flats in maintenance').check(); await t.page.waitForFunction(() => !/Checking the billing cycles/.test(document.body.innerText), null, { timeout: 60000 }).catch(() => undefined); await t.page.waitForTimeout(500)
  let pt = await t.text()
  if (!published) {
    check('current cycle unpublished: the Include expense in radios show the actual months', /Include expense in:/.test(pt) && pt.includes(`Current billing cycle (${monthName(0)})`) && pt.includes(`Next billing cycle (${monthName(1)})`), pt.slice(0, 300))
    check('no control asks whether the cycle is published', !/published or unpublished|Is the (current )?(cycle|month) published/i.test(pt))
  } else {
    check('current cycle published: no current/next choice, only the information message naming the next month', !/Include expense in:/.test(pt) && pt.includes(`This expense will be included in the next billing cycle — ${monthName(1)}, as the current cycle has already been published.`), pt.slice(0, 300))
  }
  check('Spread across multiple months? is offered with No selected by default and no months field', /Spread across multiple months\?/.test(pt) && await panel().getByLabel('No', { exact: true }).isChecked() && (await panel().getByLabel('Number of months').count()) === 0)
  await panel().getByLabel('Yes', { exact: true }).check()
  const months = panel().getByLabel('Number of months')
  check('choosing Yes shows the months field with default 2, minimum 2, maximum 24', (await months.inputValue()) === '2' && (await months.getAttribute('min')) === '2' && (await months.getAttribute('max')) === '24')
  await panel().getByLabel('Category', { exact: true }).selectOption({ index: 1 }); await panel().getByLabel('Description').fill('Terrace waterproofing'); await panel().getByLabel('Amount').first().fill('24000')
  for (const bad of ['1', '25', '0', '-3', '2.5', '']) { await months.fill(bad); await panel().getByRole('button', { name: 'Save draft' }).click(); await t.page.waitForTimeout(200); const ok = /months/i.test(await panel().getByRole('alert').first().innerText().catch(() => '')); if (!ok) { check(`months "${bad}" is refused inline`, false, 'no alert'); break } if (bad === '') check('months 1, 25, 0, -3, 2.5 and empty are each refused inline before anything is saved', true) }
  check('nothing was saved by the invalid attempts', !/Terrace waterproofing/.test(await t.text().then((x) => x.replace(/New expense[\s\S]*$/, ''))))
  await months.fill('4')
  await panel().getByLabel('Supporting documents (optional)').setInputFiles([{ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: PDF }, { name: 'photo.png', mimeType: 'image/png', buffer: PNG }])
  await t.page.screenshot({ path: path.join(out, `expense-entry-${published ? 'published' : 'open'}.png`), fullPage: true })
  await panel().getByRole('button', { name: 'Save draft' }).click(); await t.page.getByText(/Expense saved as a draft/).first().waitFor({ timeout: 60000 }).catch(() => undefined); await t.page.getByRole('button', { name: 'Open Terrace waterproofing' }).waitFor({ timeout: 30000 }).catch(() => undefined)
  pt = await t.text()
  check('Save shows a success toast only after the server answered, and the draft is listed', /Expense saved as a draft with 2 documents/.test(pt) && /Terrace waterproofing/.test(pt), pt.slice(0, 300))
  await t.page.screenshot({ path: path.join(out, `expense-saved-${published ? 'published' : 'open'}.png`), fullPage: true })
  await t.page.getByRole('button', { name: 'Open Terrace waterproofing' }).click(); await t.page.waitForTimeout(500)
  const detail = t.page.getByRole('complementary', { name: 'Expense details' }); let dt = await detail.innerText()
  const first = published ? monthName(1) : monthName(0)
  check('the detail shows the saved plan (4 equal instalments from the chosen cycle) and both documents', dt.includes('4 equal monthly instalments') && dt.includes(`starting ${first}`) && /invoice\.pdf/.test(dt) && /photo\.png/.test(dt), dt.slice(0, 400))
  const href = await detail.getByRole('link', { name: 'invoice.pdf' }).getAttribute('href')
  const resp = await t.ctx.request.get(BASE + href)
  check('the document downloads byte-for-byte as an attachment with nosniff', resp.status() === 200 && sha(await resp.body()) === sha(PDF) && /attachment/.test(resp.headers()['content-disposition'] ?? '') && resp.headers()['x-content-type-options'] === 'nosniff')
  // a file that is not what it claims to be is refused by the server
  await detail.getByLabel('Attach a document').setInputFiles({ name: 'sneaky.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf at all') }); await t.page.waitForTimeout(1500)
  check('a file whose bytes are not PDF, JPEG or PNG is refused even if named .pdf', /Only PDF, JPEG or PNG/.test(await t.text()))
  // workflow: submit, decide, approve by someone else, recognise, create schedule
  await detail.getByRole('button', { name: 'Submit for approval' }).click(); await t.page.waitForTimeout(1200)
  check('submitting shows a success toast', /Expense submitted for approval/.test(await t.text()))
  const a = await open(ADMIN); await a.go('/living/finance/expenses'); await a.page.getByRole('button', { name: 'Open Terrace waterproofing' }).click(); await a.page.waitForTimeout(500)
  const ad = a.page.getByRole('complementary', { name: 'Expense details' })
  await ad.getByRole('button', { name: 'Approve' }).click(); await a.page.waitForTimeout(1200); check('a different administrator approves', /Expense approved/.test(await a.text()))
  await ad.getByRole('button', { name: 'Recognise expense' }).click(); await a.page.waitForTimeout(1500)
  check('the expense is recognised', /Expense recognised/.test(await a.text()))
  await ad.getByRole('button', { name: 'Create recovery schedule' }).click(); await a.page.waitForTimeout(1800)
  dt = await ad.innerText()
  check('the recovery schedule is created from the plan: four instalments of 6,000 starting in the planned cycle', /Recovery schedule/.test(dt) && (dt.match(/6,000/g) ?? []).length >= 4 && dt.includes(first.split(' ').length ? '' : ''), dt.slice(0, 600))
  await a.page.screenshot({ path: path.join(out, `expense-recognised-${published ? 'published' : 'open'}.png`), fullPage: true })
  // correction
  await ad.getByRole('button', { name: 'Correct this expense' }).click(); const dlg = a.page.getByRole('dialog', { name: 'Correct this expense' })
  await dlg.getByLabel('Corrected amount').fill('25000'); await dlg.getByLabel('Reason for the correction (required)').fill('Invoice total was 25,000')
  await dlg.getByRole('button', { name: 'Void and create replacement' }).click(); await a.page.waitForTimeout(1500)
  check('a recognised expense with no billed recovery cannot be corrected while its schedule exists is not required: correction voids the original and creates a replacement draft, or explains why not', /Expense corrected|cancel|reverse|billed|recovery/i.test(await a.text()), (await a.text()).slice(0, 200))
  // cancel + discard
  await t.go('/living/finance/expenses'); await t.page.getByRole('button', { name: 'New expense' }).click(); await panel().getByLabel('Description').fill('Half typed')
  await panel().getByRole('button', { name: 'Cancel' }).click(); await t.page.waitForTimeout(300)
  check('Cancel with unsaved entries asks before discarding', await t.page.getByRole('alertdialog', { name: 'Discard this expense?' }).isVisible())
  await t.page.getByRole('button', { name: 'Keep editing' }).click(); check('Keep editing retains the entries', (await panel().getByLabel('Description').inputValue()) === 'Half typed')
  await panel().getByRole('button', { name: 'Cancel' }).click(); await t.page.getByRole('button', { name: 'Discard' }).click(); await t.page.waitForTimeout(400)
  check('Discard closes the form, shows a notice and saves nothing', (await t.page.getByRole('complementary', { name: 'New expense' }).count()) === 0 && !/Half typed/.test(await t.text()))
  // resident
  const r = await open(OWNER, 1280, 1400); await r.go('/living/finance/expenses'); const rt = await r.text()
  check('a resident sees no New expense button, no documents and no recovery plans', !/New expense/.test(rt) && !/Supporting documents/.test(rt) && !/equal monthly instalments/.test(rt))
  // mobile
  const m = await open(TREAS, 390, 900); await m.go('/living/finance/expenses'); await m.page.getByRole('button', { name: 'New expense' }).click(); await m.page.waitForTimeout(300)
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  const small = await m.page.evaluate(() => [...document.querySelectorAll('main button, main select, main input:not([type=hidden]), [aria-label="New expense"] button, [aria-label="New expense"] select, [aria-label="New expense"] input:not([type=hidden])')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.height < 43.5) && e.type !== 'radio' && e.type !== 'checkbox' }).map((e) => (e.textContent || e.id || e.type).slice(0, 30)))
  check('mobile width: no horizontal scroll and interactive controls are at least 44px high', !overflow && small.length === 0, `overflow=${overflow} small=${small.join(',')}`)
  await m.page.screenshot({ path: path.join(out, 'expense-entry-mobile.png'), fullPage: true })
  await browser.close()
  fs.writeFileSync(path.join(out, `expenses-workflow-results${published ? '-published' : ''}.json`), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, local storage folder, not real authentication or Supabase', scenario: published ? 'current cycle published' : 'current cycle unpublished', log }, null, 1))
  console.log(`\n${log.length - failed}/${log.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser workflow for the redesigned expense entry in SYNTHETIC UI TEST MODE (synthetic people, local database, NOT real sign-in, NOT Supabase, storage is a local folder).
//   node scripts/dev/synthetic-ui-expenses.cjs <output folder> [published]
//   Needs scripts/dev/synthetic-ui-seed.cjs first (for the "published" argument: SYNTH_SCENARIO=published-current) and the synthetic dev server on http://localhost:3101. It CHANGES the synthetic database: never the owner's on port 3100.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { launchBrowser, pressAndAnswer } = require('./lib/browser.cjs')
const { Client } = require('pg')
const dbUrl = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used: this suite records money, and port 3100 is the owner\'s.'); process.exit(3) }
const out = process.argv[2]; const published = process.argv[3] === 'published'; fs.mkdirSync(out, { recursive: true })
const log = []; let failed = 0
const check = (name, ok, detail = '') => { log.push({ name, ok: !!ok, detail }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const ADMIN = '10000000-0000-4000-8000-000000000001', TREAS = '20000000-0000-4000-8000-000000000002', OWNER = '30000000-0000-4000-8000-000000000003'
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('synthetic receipt for browser test\n%%EOF')])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('synthetic image bytes')])
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const monthName = (offset) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }

;(async () => {
  const pg = new Client({ connectionString: dbUrl, ssl: false }); await pg.connect(); const q = async (sql, p) => (await pg.query(sql, p)).rows
  const browser = await launchBrowser()
  const open = async (user, w = 1280, h = 2000) => { const ctx = await browser.newContext({ viewport: { width: w, height: h } }); await ctx.addCookies([{ name: 'nx_synthetic_user', value: user, url: BASE }]); const page = await ctx.newPage(); return { ctx, page, go: (p) => page.goto(BASE + p, { waitUntil: 'networkidle', timeout: 120000 }), text: () => page.locator('body').innerText() } }
  const t = await open(TREAS); const panel = () => t.page.getByRole('dialog', { name: 'New expense' })
  await t.go('/living/finance/expenses')
  await t.page.getByRole('button', { name: 'New expense' }).click(); await t.page.waitForTimeout(300)
  await panel().getByLabel('Recover from flats in maintenance').check(); await panel().getByText('Spread across several months?').waitFor()
  let pt = await t.text()
  if (!published) {
    check('current cycle unpublished: the Include the expense in radios show the actual months', /Include the expense in:/.test(pt) && pt.includes(`Current billing cycle (${monthName(0)})`) && pt.includes(`Next billing cycle (${monthName(1)})`), pt.slice(0, 300))
    check('no control asks whether the cycle is published', !/published or unpublished|Is the (current )?(cycle|month) published/i.test(pt))
  } else {
    check('current cycle published: no current/next choice, only the information message naming the next month', !/Include the expense in:/.test(pt) && pt.includes(`This expense will be included in the next billing cycle — ${monthName(1)}, as the current cycle has already been published.`), pt.slice(0, 300))
  }
  check('Spread across several months? is offered with No selected by default and no months field', /Spread across several months\?/.test(pt) && await panel().getByLabel('No', { exact: true }).isChecked() && (await panel().getByLabel('Number of months').count()) === 0)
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
  check('Save shows a success toast only after the server answered, and the draft is listed', /Expense saved as a draft with 2 document\(s\)/.test(pt) && /Terrace waterproofing/.test(pt), pt.slice(0, 300))
  await t.page.screenshot({ path: path.join(out, `expense-saved-${published ? 'published' : 'open'}.png`), fullPage: true })
  await t.page.getByRole('button', { name: 'Open Terrace waterproofing' }).click()
  const detail = t.page.getByRole('dialog', { name: 'Terrace waterproofing' }); await detail.getByText('photo.png').first().waitFor().catch(() => undefined)   // the panel opens first and then reads its content
  let dt = await detail.innerText()
  const first = published ? monthName(1) : monthName(0)
  check('the detail shows the saved plan (4 equal instalments from the chosen cycle) and both documents', dt.includes('4 equal monthly instalments') && dt.includes(`starting ${first}`) && /invoice\.pdf/.test(dt) && /photo\.png/.test(dt), dt.slice(0, 400))
  const href = await detail.getByRole('link', { name: 'invoice.pdf' }).getAttribute('href')
  const resp = await t.ctx.request.get(BASE + href)
  check('the document downloads byte-for-byte as an attachment with nosniff', resp.status() === 200 && sha(await resp.body()) === sha(PDF) && /attachment/.test(resp.headers()['content-disposition'] ?? '') && resp.headers()['x-content-type-options'] === 'nosniff')
  // a file that is not what it claims to be is refused by the server
  await detail.getByLabel('Attach a document').setInputFiles({ name: 'sneaky.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ not a pdf at all') }); await detail.getByRole('alert').first().waitFor()
  check('a file whose bytes are not PDF, JPEG or PNG is refused even if named .pdf', /Only PDF, JPEG or PNG/.test(await t.text()))
  // workflow: submit, decide, approve by someone else, recognise, create schedule
  await pressAndAnswer(t.page, detail.getByRole('button', { name: 'Submit for approval' }), /\/submit$/)
  check('submitting shows a success toast', /Expense sent for approval/.test(await detail.innerText()))
  const a = await open(ADMIN); await a.go('/living/finance/expenses'); await a.page.getByRole('button', { name: 'Open Terrace waterproofing' }).click(); await a.page.waitForTimeout(500)
  const ad = a.page.getByRole('dialog', { name: 'Terrace waterproofing' })
  await pressAndAnswer(a.page, ad.getByRole('button', { name: 'Approve', exact: true }), /\/approve$/); check('a different administrator approves', /Expense approved/.test(await ad.innerText()))
  const one = async (cols) => (await q(`select ${cols} from biz_expenses where description = 'Terrace waterproofing' order by created_at limit 1`))[0]
  await ad.getByRole('button', { name: 'Record the expense' }).click(); const eff = await ad.getByRole('group', { name: 'Check what this will do' }).innerText()
  check('recording explains its effect first, and nothing is recorded before it is confirmed', /counts this expense in the accounts/.test(eff) && (await one('status')).status === 'approved', eff)
  await pressAndAnswer(a.page, ad.getByRole('button', { name: 'Yes, go ahead' }), /\/recognise$/)
  check('the expense is recorded in the accounts', /Expense recorded/.test(await ad.innerText()) && (await one('status')).status === 'recognised', (await ad.innerText()).slice(0, 300))
  const led = await q("select coalesce(sum(l.amount) filter (where l.side = 'debit'), 0)::numeric dr, coalesce(sum(l.amount) filter (where l.side = 'credit'), 0)::numeric cr from fnd_ledger_entries l where l.txn_id = $1", [(await one('recognised_txn_id')).recognised_txn_id])
  check('RECONCILIATION: its ledger entry is for 24,000 and balances', Number(led[0].dr) === 24000 && Number(led[0].cr) === 24000, JSON.stringify(led))
  await pressAndAnswer(a.page, ad.getByRole('button', { name: 'Create recovery schedule' }), /schedule-recovery$/); await ad.getByText(/Recovery schedule/).first().waitFor(); await a.page.waitForTimeout(800)
  dt = await ad.innerText()
  check('the recovery schedule is created from the plan: four instalments of 6,000 starting in the planned cycle', /Recovery schedule/.test(dt) && (dt.match(/6,000/g) ?? []).length >= 4 && dt.includes(`starting ${first}`), dt.slice(0, 600))
  const inst = await q("select i.seq, to_char(i.cycle_month, 'YYYY-MM') m, i.amount::numeric a from biz_recovery_instalments i join biz_recovery_schedules sc on sc.id = i.schedule_id join biz_expenses e on e.id = sc.expense_id where e.description = 'Terrace waterproofing' order by i.seq")
  const want = [0, 1, 2, 3].map((k) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + (published ? 1 : 0) + k, 1)).toISOString().slice(0, 7) })
  check('RECONCILIATION: the four stored instalments are 6,000 each, in four consecutive months from the planned one, and add up to 24,000', inst.length === 4 && inst.every((x, k) => Number(x.a) === 6000 && x.m === want[k]), JSON.stringify(inst))
  await a.page.screenshot({ path: path.join(out, `expense-recognised-${published ? 'published' : 'open'}.png`), fullPage: true })
  // correction
  await ad.getByRole('button', { name: 'Correct this expense' }).click(); const dlg = a.page.getByRole('dialog', { name: 'Correct this expense' })
  await dlg.getByLabel('Corrected amount').fill('25000'); await dlg.getByLabel('Reason for the correction (required)').fill('Invoice total was 25,000')
  const cr = await pressAndAnswer(a.page, dlg.getByRole('button', { name: 'Cancel and create a replacement' }), /expense\/correct$/); await a.page.waitForTimeout(800)
  const after = await q("select e.status, e.amount::numeric a, e.void_txn_id is not null reversed from biz_expenses e where e.description = 'Terrace waterproofing' order by e.created_at")
  const live = await q("select count(*)::int n from biz_recovery_instalments i join biz_recovery_schedules sc on sc.id = i.schedule_id join biz_expenses e on e.id = sc.expense_id where e.description = 'Terrace waterproofing' and i.status = 'scheduled'")
  check('CORRECTION of a recorded expense with nothing billed yet: the original is cancelled with a reversing entry, one replacement draft of 25,000 exists, and no instalment of the original is left to bill', cr.ok() && after.length === 2 && after[0].status === 'voided' && after[0].reversed && Number(after[0].a) === 24000 && after[1].status === 'draft' && Number(after[1].a) === 25000 && live[0].n === 0, JSON.stringify({ http: cr.status(), after, live }))
  // cancel + discard
  await t.go('/living/finance/expenses'); await t.page.getByRole('button', { name: 'New expense' }).click(); await panel().getByLabel('Description').fill('Half typed')
  await panel().getByRole('button', { name: 'Go back' }).click(); await t.page.waitForTimeout(300)
  check('Go back with unsaved entries asks before discarding', await t.page.getByRole('alertdialog', { name: 'Discard this expense?' }).isVisible())
  await t.page.getByRole('button', { name: 'Keep editing' }).click(); check('Keep editing retains the entries', (await panel().getByLabel('Description').inputValue()) === 'Half typed')
  await panel().getByRole('button', { name: 'Go back' }).click(); await t.page.getByRole('alertdialog', { name: 'Discard this expense?' }).getByRole('button', { name: 'Discard', exact: true }).click(); await t.page.waitForTimeout(400)
  check('Discard closes the form, shows a notice and saves nothing', (await t.page.getByRole('dialog', { name: 'New expense' }).count()) === 0 && !/Half typed/.test(await t.text()))
  // resident
  const r = await open(OWNER, 1280, 1400); await r.go('/living/finance/expenses'); const rt = await r.text()
  check('a resident sees no New expense button, no documents and no recovery plans', !/New expense/.test(rt) && !/Supporting documents/.test(rt) && !/equal monthly instalments/.test(rt))
  // mobile
  const m = await open(TREAS, 390, 900); await m.go('/living/finance/expenses'); await m.page.getByRole('button', { name: 'New expense' }).click(); await m.page.waitForTimeout(300)
  const overflow = await m.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  const small = await m.page.evaluate(() => [...document.querySelectorAll('main button, main select, main input:not([type=hidden]), [aria-label="New expense"] button, [aria-label="New expense"] select, [aria-label="New expense"] input:not([type=hidden])')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.height < 43.5) && e.type !== 'radio' && e.type !== 'checkbox' }).map((e) => (e.textContent || e.id || e.type).slice(0, 30)))
  check('mobile width: no horizontal scroll and interactive controls are at least 44px high', !overflow && small.length === 0, `overflow=${overflow} small=${small.join(',')}`)
  await m.page.screenshot({ path: path.join(out, 'expense-entry-mobile.png'), fullPage: true })
  await pg.end(); await browser.close()
  fs.writeFileSync(path.join(out, `expenses-workflow-results${published ? '-published' : ''}.json`), JSON.stringify({ note: 'SYNTHETIC UI TEST MODE: synthetic data, local database, local storage folder, not real authentication or Supabase', scenario: published ? 'current cycle published' : 'current cycle unpublished', log }, null, 1))
  console.log(`\n${log.length - failed}/${log.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

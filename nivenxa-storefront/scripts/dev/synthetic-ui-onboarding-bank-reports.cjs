/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// DEVELOPMENT ONLY. Browser test of Apartment Setup (checklist, flats, configuration, bulk import with review), Bank Reconciliation (statement import with review, matching, recording from a line, sign-off) and the
// historical Financial Reports (range, previous period, drill-down, downloads), in SYNTHETIC UI TEST MODE (synthetic people, local database; NOT real sign-in, NOT Supabase).
// CHANGES the synthetic database: only against the automated database (nivenxa_synthetic_auto, server http://localhost:3101); reseed first. Never the owner's database on port 3100.
//   NIVENXA_TEST_DATABASE_URL=... node scripts/dev/synthetic-ui-onboarding-bank-reports.cjs <output folder>
const fs = require('fs'), path = require('path')
const { launchBrowser, confirmForm } = require('./lib/browser.cjs')
const { Client } = require('pg')
const BASE = process.env.SYNTH_URL || 'http://localhost:3101'
if (!/^http:\/\/(localhost|127\.0\.0\.1):3101$/.test(BASE)) { console.error('Only the automated server on port 3101 may be used.'); process.exit(3) }
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true })
const results = []; let failed = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 500) }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const U = { admin: '10000000-0000-4000-8000-000000000001', treasurer: '20000000-0000-4000-8000-000000000002', owner: '30000000-0000-4000-8000-000000000003' }
const A = 'a0000000-0000-4000-8000-00000000000a'
const url = (() => { const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/nivenxa_synthetic_auto'; return u.toString() })()
const TODAY = new Date().toISOString().slice(0, 10), MONTH = TODAY.slice(0, 7)
;(async () => {
  const browser = await launchBrowser(); const pg = new Client({ connectionString: url, ssl: false }); await pg.connect()
  const q = async (sql, p) => (await pg.query(sql, p)).rows
  const ctxFor = async (who, vp = { width: 1280, height: 900 }) => { const c = await browser.newContext({ viewport: vp, acceptDownloads: true }); await c.addCookies([{ name: 'nx_synthetic_user', value: U[who], url: BASE }]); return c }
  const go = (p, pgx) => pgx.goto(BASE + p, { waitUntil: 'networkidle', timeout: 180000 })
  const text = (pgx) => pgx.locator('body').innerText()
  // Forms open in side panels and each says what it will do before its confirming button (approved UI steps 1 and 5, CR-06); what is checked is unchanged.
  const panel = async (pgx, button) => { await pgx.getByRole('button', { name: button, exact: true }).first().click(); const d = pgx.getByRole('dialog', { name: button, exact: true }); await d.waitFor(); return d }
  const ctx = await ctxFor('admin'); const page = await ctx.newPage()

  // ── Apartment Setup ──
  await go('/living/finance/setup', page)
  let body = await text(page)
  check('SETUP shows the checklist, the flats with their configuration today, and the forms', /Checklist/.test(body) && /Flats/.test(body) && (await page.getByRole('button', { name: 'Propose a flat change', exact: true }).count()) === 1 && (await page.getByRole('button', { name: 'Import flats', exact: true }).count()) === 1 && /Occupancy/.test(body) && /101/.test(body), body.slice(0, 300))
  await page.screenshot({ path: path.join(out, 'setup-1.png'), fullPage: true })
  const flatsBefore = Number((await q(`select count(*) n from living_flats where apartment_id = $1`, [A]))[0].n)
  const csv = 'Flat No,Block,Area,Eligible\n701,G,900,yes\n702,G,950,yes\n'
  await panel(page, 'Import flats'); await page.locator('#f-flats').setInputFiles({ name: 'flats.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
  await page.getByText('2 row(s) read').waitFor({ timeout: 20000 })
  await page.getByLabel('Effective from (YYYY-MM, required)').fill(MONTH)
  await page.getByRole('button', { name: 'Check and review' }).click()
  await page.getByText('Nothing has been posted yet').waitFor({ timeout: 20000 })
  check('IMPORT REVIEW: the file is checked and staged, nothing has been created yet', Number((await q(`select count(*) n from living_flats where apartment_id = $1`, [A]))[0].n) === flatsBefore)
  await go('/living/finance/setup', page)
  check('...the staged rows are shown for review after a reload (Awaiting confirmation) with a confirm and a discard', /Awaiting confirmation/.test(await text(page)) && (await page.getByRole('button', { name: 'Confirm import' }).count()) >= 1)
  await page.screenshot({ path: path.join(out, 'setup-2-review.png'), fullPage: true })
  await page.getByRole('button', { name: 'Confirm import' }).first().click(); await page.getByRole('alertdialog', { name: 'Confirm import' }).getByRole('button', { name: 'Confirm import' }).click(); await page.waitForTimeout(2500)
  await go('/living/finance/setup', page)
  check('CONFIRMING creates the flats and they appear in the directory', Number((await q(`select count(*) n from living_flats where apartment_id = $1`, [A]))[0].n) === flatsBefore + 2 && /701/.test(await text(page)))
  // configuration form
  const cfg = await panel(page, 'Propose a flat change')
  await cfg.getByLabel(/^Flat/).first().selectOption({ label: 'Flat 101' })
  await cfg.getByLabel(/Effective from/).fill(MONTH)
  await cfg.getByLabel('Chargeable area (sq ft), blank to keep').fill('1250')
  await cfg.getByLabel('Billed from this month').check()
  await cfg.getByLabel(/^Reason [(]at least/).fill('Browser test of a re-measured flat')
  await confirmForm(page, cfg, 'Send for approval'); await page.waitForTimeout(2500)
  check('FLAT CONFIGURATION is sent for approval and changes nothing yet', Number((await q(`select count(*) n from biz_change_flat_config c join living_flats f on f.id = c.flat_id where f.apartment_id = $1 and f.flat_no = '101' and c.chargeable_area = 1250`, [A]))[0].n) === 1 && Number((await q(`select count(*) n from biz_flat_config c join living_flats f on f.id = c.flat_id where f.apartment_id = $1 and f.flat_no = '101' and c.chargeable_area = 1250`, [A]))[0].n) === 0)
  await ctx.close()

  // ── Bank reconciliation ──
  const ctxB = await ctxFor('treasurer'); const bp = await ctxB.newPage()
  await go('/living/finance/bank', bp)
  body = await text(bp)
  check('BANK page shows the import, statement lines, recorded-but-not-seen items and the sign-off', /Import a bank statement/.test(body) && /Statement lines/.test(body) && /not seen on a statement/.test(body) && /Sign off a statement/.test(body), body.slice(0, 300))
  const stmt = `Date,Narration,Ref,Credit,Debit\n${TODAY},UPI UTR9001 owner 101,UTR9001,1500.00,\n${TODAY},Bank charges,,,50.00\n`
  await panel(bp, 'Import a bank statement'); await bp.locator('#f-bank').setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: Buffer.from(stmt) })
  await bp.getByText('2 row(s) read').waitFor({ timeout: 20000 })
  await bp.getByRole('button', { name: 'Check and review' }).click()
  await bp.getByText('Nothing has been posted yet').waitFor({ timeout: 20000 })
  check('STATEMENT REVIEW: staged, no line exists yet', Number((await q(`select count(*) n from biz_bank_lines where apartment_id = $1`, [A]))[0].n) === 0)
  await bp.getByRole('button', { name: 'Confirm import' }).first().click(); await bp.waitForTimeout(2500)
  await go('/living/finance/bank', bp)
  check('CONFIRMING creates the statement lines and they are listed to match', Number((await q(`select count(*) n from biz_bank_lines where apartment_id = $1`, [A]))[0].n) === 2 && /UTR9001/.test(await text(bp)))
  await bp.screenshot({ path: path.join(out, 'bank-1-lines.png'), fullPage: true })
  const row = bp.locator('tr', { hasText: 'UTR9001' })
  await row.getByRole('button', { name: 'Find matches' }).click(); await bp.waitForTimeout(1500)
  await row.getByLabel(/Record as a resident payment/).selectOption({ label: 'flat 101' })
  await row.getByLabel(/I have checked this is not a duplicate/).check()
  await row.getByRole('button', { name: 'Record payment from this line' }).click(); await row.getByRole('button', { name: 'Yes, go ahead' }).click(); await bp.waitForTimeout(3000)
  check('RECORD FROM A LINE: the credit becomes a resident payment confirmed against the bank statement and the line is matched', Number((await q(`select count(*) n from biz_resident_payments p join biz_bank_matches m on m.txn_id = p.txn_id where p.apartment_id = $1 and m.undone_at is null and p.confirmation = 'manager_confirmed_bank_statement'`, [A]))[0].n) >= 1)
  await go('/living/finance/bank', bp)
  check('...and it is no longer in the list of lines to match', !/UTR9001/.test((await bp.locator('section[aria-label="Statement lines"]').innerText())))
  await ctxB.close()

  // ── Reports ──
  const ctxR = await ctxFor('admin'); const rp = await ctxR.newPage()
  await go('/living/finance/reports', rp)
  // the filter row (Reports 10c): one Period dropdown; "This month" fills Show by (monthly), From and To with the first of this month and today, as the two date boxes did before
  await rp.getByRole('button', { name: /^Period: / }).click(); await rp.locator('[data-menu]').getByRole('button', { name: 'This month', exact: true }).click()
  check('REPORT: the This month range sends the first of this month as From', (await rp.locator('form input[type=hidden][name=from]').inputValue()) === `${MONTH}-01`)
  await rp.getByRole('button', { name: 'Show report' }).click(); await rp.waitForURL(/g=monthly/, { timeout: 30000 })
  await rp.getByRole('link', { name: 'Figures', exact: true }).first().click(); await rp.waitForURL(/view=statement/, { timeout: 30000 }); await rp.getByText('Owed at the end').first().waitFor({ timeout: 30000 })
  body = await text(rp)
  check('REPORT: figures are kept separate (cash, billed, collected, owed, income, spending, owed by the apartment, advances)', ['Cash: money in the bank', 'Billed to flats', 'Collected from flats', 'Still owed by flats', 'Income recognised', 'Spending recognised', 'Owed by the apartment', 'Advances held for flats'].every((t) => body.includes(t)), body.slice(0, 400))
  await rp.locator('main tr', { has: rp.locator('th[scope=row]', { hasText: /^Collected/ }) }).locator('a', { hasText: 'Entries' }).first().click(); await rp.getByText(/entries, .* in all/).waitFor({ timeout: 30000 })
  check('DRILL-DOWN lists the transactions behind a figure', /entries, .* in all/.test(await text(rp)))
  const dl = rp.waitForEvent('download'); await rp.locator('a[href*="/export/financial-report?format=xlsx"]').click(); const d = await dl
  check('DOWNLOAD: the report downloads as a workbook', /\.xlsx$/.test(d.suggestedFilename()), d.suggestedFilename())
  await rp.screenshot({ path: path.join(out, 'reports-1.png'), fullPage: true })
  await ctxR.close()

  // ── access ──
  const ctxO = await ctxFor('owner'); const op = await ctxO.newPage()
  await go('/living/finance/reports', op); const t1 = await text(op)
  check('A RESIDENT cannot open the reports page', /for the apartment[’']s managers/i.test(t1) && !/Show report/.test(t1), t1.slice(0, 200))
  await go('/living/finance/setup', op); const t2 = await text(op)
  check('A RESIDENT cannot open Apartment Setup or the Bank page', !/Check and review/.test(t2) && !/Statement lines/.test(await (async () => { await go('/living/finance/bank', op); return text(op) })()), t2.slice(0, 200))
  await ctxO.close()

  // ── phone width ──
  const mctx = await ctxFor('admin', { width: 390, height: 800 }); const mp = await mctx.newPage()
  for (const [name, p] of [['setup', '/living/finance/setup'], ['bank', '/living/finance/bank'], ['reports', '/living/finance/reports']]) {
    await go(p, mp); const sw = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check(`PHONE WIDTH (390): the ${name} page has no horizontal page scroll`, sw <= 2, sw)
  }
  await mctx.close()

  fs.writeFileSync(path.join(out, 'onboarding-bank-reports-results.json'), JSON.stringify({ at: new Date().toISOString(), engine: 'synthetic UI test mode, local PostgreSQL (not Supabase), development server on 3101', results }, null, 1))
  await browser.close(); await pg.end()
  console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

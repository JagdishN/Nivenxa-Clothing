// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-claims-browser.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R55 (package 7l) — genuine browser walk-through of the resident claim and the managers' review, synthetic UI mode
// on a local copy of the restored staging backup with 7l applied (nivenxa_synthetic_r55). No hosted service is touched.
// usage: node r55-claims-browser.cjs <out.json>
const REPO = (require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/')
const { chromium } = require(REPO + 'node_modules/playwright')
const { Client } = require(REPO + 'node_modules/pg')
const fs = require('fs'), path = require('path'), os = require('os')
const [out] = process.argv.slice(2)
const APP = process.env.R55_APP || 'http://localhost:3101'
const DB = 'postgres://postgres@localhost:54331/' + (process.env.R55_DB || 'nivenxa_synthetic_r55')
const A = 'a0000000-0000-0000-0000-00000000000a'
const P = {
  adminA: '52dae8d0-d06a-4936-93ed-1ae864f4d436', treasA: '2cf2da00-0fcb-4037-8aa3-4e961ae827b3',
  ownerA1: '3e77ff33-effc-4354-9984-3c5fa8ef282a', ownerA2: '9992063e-4737-4235-9d3d-a214e3759183', reviewerA: 'a3dba0a5-904f-44d3-8d4f-40d2e583d57a',
  adminB: 'ae72e33d-007c-4d90-9ab4-33187ffd5d61',
}
const STAMP = Date.now().toString(36)
const D1 = `R55 browser claim ${STAMP} plumber visit`, D2 = `R55 browser claim ${STAMP} second bill`
const results = []; let pass = 0, fail = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(detail).slice(0, 400))) }
const ERR = /Application error|Unhandled Runtime Error|Internal Server Error|server-side exception/i
// a tiny valid PNG (1x1), distinct per run so the document checksums never collide with earlier runs
const png = (tag) => { const f = path.join(os.tmpdir(), `r55-${STAMP}-${tag}.png`); const b = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201b2d6f8c40000000049454e44ae426082', 'hex'); fs.writeFileSync(f, Buffer.concat([b, Buffer.from(tag + STAMP)])); return f }

;(async () => {
  const db = new Client({ connectionString: DB }); await db.connect()
  const S = async (q, p = []) => (await db.query(q, p)).rows
  const until = async (fn, ms = 60000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 1000)) } return v }
  const claim = (d) => S(`select id, status, funding, paid_by_flat_id, created_by, claim_round, suspected_duplicate, amount::text, recognised_txn_id, returned_reason from public.biz_expenses where apartment_id = $1 and description = $2`, [A, d]).then((r) => r[0])
  const flat = async (no) => (await S(`select id from public.living_flats where apartment_id = $1 and flat_no = $2`, [A, no]))[0].id
  const browser = await chromium.launch()
  const as = async (who) => { const ctx = await browser.newContext(); await ctx.addCookies([{ name: 'nx_synthetic_user', value: P[who], url: APP }]); const page = await ctx.newPage(); return { ctx, page } }
  const go = async (page, url) => { const r = await page.goto(APP + url, { waitUntil: 'load', timeout: 180000 }).catch(() => null); await page.waitForFunction(() => !document.body.innerText.includes('Loading…'), null, { timeout: 30000 }).catch(() => {}); await page.waitForTimeout(1000); return { status: r ? r.status() : -1, text: await page.locator('body').innerText().catch(() => ''), path: new URL(page.url()).pathname } }
  const ledger = async () => (await S(`select count(*)::int n from public.fnd_ledger_transactions where apartment_id = $1`, [A]))[0].n
  try {
    const f101 = await flat('101')
    const ledger0 = await ledger()

    // ── 1. the resident's screen ──
    const o1 = await as('ownerA1')
    let r = await go(o1.page, '/living/finance/claims')
    rec('RESIDENT: owner A1 opens My expense claims (no server error)', r.status === 200 && r.path === '/living/finance/claims' && !ERR.test(r.text) && /My expense claims/.test(r.text), { status: r.status, path: r.path, text: r.text.slice(0, 300) })
    rec('RESIDENT: the navigation offers My expense claims', await o1.page.locator('a[href="/living/finance/claims"]').count() > 0)

    // ── 2. a new claim, with its receipt, saved and submitted from the form ──
    await o1.page.getByRole('button', { name: 'New claim' }).click()
    const form = o1.page.locator('form[data-claim-form]'); await form.waitFor({ timeout: 30000 })
    await form.locator('#cl-amount').fill('1234.50')
    await form.locator('#cl-vendor').fill('R55 Synthetic Plumbers')
    await form.locator('#cl-what').fill(D1)
    await form.locator('#cl-file').setInputFiles(png('a'))
    await form.getByRole('button', { name: 'Save and submit' }).click()
    let c1 = await until(async () => { const x = await claim(D1); return x && x.status === 'submitted' ? x : null })
    rec('SUBMIT: the claim is stored as a submitted resident claim of flat 101, made by owner A1, round 1', !!c1 && c1.funding === 'resident' && c1.paid_by_flat_id === f101 && c1.created_by === P.ownerA1 && c1.claim_round === 1 && Number(c1.amount) === 1234.5, c1 || await claim(D1))
    c1 = c1 || await claim(D1)
    const docs1 = c1 ? (await S(`select count(*)::int n from public.biz_expense_documents where expense_id = $1`, [c1.id]))[0].n : 0
    rec('SUBMIT: the receipt is attached to the claim', docs1 === 1, docs1)
    rec('SUBMIT: nothing is recorded in the ledger before approval', (await ledger()) === ledger0 && c1 && !c1.recognised_txn_id)
    r = await go(o1.page, '/living/finance/claims')
    rec('RESIDENT: the claim is listed on the resident\'s screen', r.text.includes(D1), r.text.slice(0, 400))

    // ── 3. other residents see nothing of it ──
    const o2 = await as('ownerA2'); r = await go(o2.page, '/living/finance/claims')
    rec('ISOLATION: owner A2 (flat 102) does not see flat 101\'s claim', r.status === 200 && !r.text.includes(D1) && !ERR.test(r.text), r.text.slice(0, 300))
    r = await go(o2.page, '/living/finance/expenses')
    rec('ISOLATION: owner A2\'s expenses page does not show the unapproved claim', !r.text.includes(D1), r.text.slice(0, 300))
    await o2.ctx.close()
    const rv = await as('reviewerA'); r = await go(rv.page, '/living/finance/expenses')
    rec('ISOLATION: a resident of flat 104 gets no Return or Approve controls and does not see the claim', !r.text.includes(D1) && await rv.page.locator('[data-claim-return]').count() === 0, r.text.slice(0, 300))
    await rv.ctx.close()
    const ab = await as('adminB'); r = await go(ab.page, '/living/finance/expenses')
    rec('ISOLATION: the other apartment\'s administrator does not see the claim', !r.text.includes(D1), r.text.slice(0, 300))
    await ab.ctx.close()

    // ── 4. the administrator returns it for correction ──
    const ad = await as('adminA'); r = await go(ad.page, '/living/finance/expenses?status=submitted')
    rec('MANAGER: the administrator sees the submitted claim', r.text.includes(D1), r.text.slice(0, 400))
    await ad.page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const panel = ad.page.locator(`[data-claim-review="${c1.id}"]`); await panel.waitFor({ timeout: 30000 })
    rec('MANAGER: the claim review panel is shown with the paying flat', /101/.test(await panel.innerText()), await panel.innerText())
    await panel.locator('[data-claim-return]').click()
    const dlg = panel.locator('dialog'); await dlg.locator('textarea').fill('Please attach the itemised bill as well.')
    await dlg.getByRole('button', { name: 'Confirm' }).click()
    let c = await until(async () => { const x = await claim(D1); return x.status === 'returned' ? x : null })
    rec('RETURN: the claim is returned with its reason', !!c && c.returned_reason === 'Please attach the itemised bill as well.', await claim(D1))

    // ── 5. the resident corrects it and submits it again (round 2) ──
    r = await go(o1.page, '/living/finance/claims')
    await o1.page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const det = o1.page.locator(`[data-claim-detail="${c1.id}"]`); await det.waitFor({ timeout: 30000 })
    rec('RESIDENT: the returned claim shows the reason given', (await det.innerText()).includes('itemised bill'), (await det.innerText()).slice(0, 400))
    await det.locator('#ce-amount').fill('1200')
    await det.getByRole('button', { name: 'Save changes' }).click()
    c = await until(async () => { const x = await claim(D1); return Number(x.amount) === 1200 ? x : null })
    rec('CORRECT: the corrected amount is saved on the same claim', !!c, await claim(D1))
    await o1.page.waitForTimeout(1500)
    await det.locator('[data-claim-submit]').click()
    c = await until(async () => { const x = await claim(D1); return x.status === 'submitted' && x.claim_round === 2 ? x : null })
    rec('RESUBMIT: the same claim is submitted again in round 2', !!c, await claim(D1))

    // ── 6. a second claim from flat 101 for the same amount within 7 days is flagged, not refused ──
    r = await go(o1.page, '/living/finance/claims')
    await o1.page.getByRole('button', { name: 'New claim' }).click()
    const form2 = o1.page.locator('form[data-claim-form]'); await form2.waitFor({ timeout: 30000 })
    await form2.locator('#cl-amount').fill('1200')
    await form2.locator('#cl-what').fill(D2)
    await form2.locator('#cl-file').setInputFiles(png('b'))
    await form2.getByRole('button', { name: 'Save and submit' }).click()
    const c2 = await until(async () => { const x = await claim(D2); return x && x.status === 'submitted' ? x : null })
    rec('DUPLICATE: the second claim is accepted and flagged as a suspected duplicate (never silently refused)', !!c2 && c2.suspected_duplicate === true, await claim(D2))

    // ── 7. the treasurer decides: recovery choice, then approve; the flagged one needs a review first ──
    const tr = await as('treasA'); r = await go(tr.page, '/living/finance/expenses?status=submitted')
    await tr.page.getByRole('button', { name: new RegExp(D2) }).first().click()
    let p2 = tr.page.locator(`[data-claim-review="${c2.id}"]`); await p2.waitFor({ timeout: 30000 })
    rec('REVIEW: the flagged claim says it must be reviewed before approval', /Possible duplicate/.test(await p2.innerText()), await p2.innerText())
    const bear = tr.page.getByRole('button', { name: 'The apartment bears it' }); if (await bear.count()) { await bear.first().click(); await until(async () => (await S('select recovery_decision from public.biz_expenses where id = $1', [c2.id]))[0].recovery_decision !== null, 30000); await tr.page.waitForTimeout(1500) }
    const approve2 = tr.page.getByRole('button', { name: 'Approve', exact: true })
    rec('REVIEW: Approve stays disabled until the duplicate review is recorded', await approve2.count() === 1 && await approve2.isDisabled())
    await p2.locator('[data-claim-review-btn]').click()
    const dlg2 = p2.locator('dialog'); await dlg2.getByLabel('Not a duplicate').check(); await dlg2.locator('textarea').fill('A different visit, the bill numbers differ.')
    await dlg2.getByRole('button', { name: 'Confirm' }).click()
    const rev = await until(async () => (await S('select decision from public.biz_expense_duplicate_reviews where expense_id = $1', [c2.id]))[0])
    rec('REVIEW: the treasurer\'s "not a duplicate" review is recorded', !!rev && rev.decision === 'not_duplicate', rev)
    await tr.page.waitForTimeout(2000)
    rec('REVIEW: the claim\'s side panel stays open after the review dialog closes (run 1 found it closed: nested dialog close event)', await tr.page.locator(`[data-claim-review="${c2.id}"]`).isVisible())
    const approveNow = tr.page.getByRole('button', { name: 'Approve', exact: true })
    await until(async () => (await approveNow.count()) === 1 && !(await approveNow.isDisabled()), 30000)
    await approveNow.click()
    const a2 = await until(async () => { const x = await claim(D2); return x.status === 'approved' ? x : null })
    rec('APPROVE: after the review the treasurer approves it (not in the paying flat)', !!a2, await claim(D2))
    rec('APPROVE: approval alone records nothing in the ledger', (await ledger()) === ledger0)
    await tr.ctx.close()

    // ── 8. the resident sees the history ──
    r = await go(o1.page, '/living/finance/claims')
    await o1.page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const h = o1.page.locator('[data-claim-history]'); await h.first().waitFor({ timeout: 30000 })
    const ht = await h.first().innerText()
    rec('HISTORY: the resident sees submitted, returned and submitted again', /Submitted/i.test(ht) && /Returned/i.test(ht) && /again/i.test(ht), ht)
    await o1.ctx.close(); await ad.ctx.close()

    // ── 9. Telugu and Hindi render without missing keys ──
    for (const lang of ['te', 'hi']) {
      const x = await as('ownerA1'); await x.ctx.addCookies([{ name: 'nx_living_lang', value: lang, url: APP }])
      r = await go(x.page, '/living/finance/claims')
      rec(`LANGUAGE ${lang}: the screen renders without a server error or raw text keys`, r.status === 200 && !ERR.test(r.text) && !/\b(newClaim|saveSubmit|ev_[a-z]+)\b/.test(r.text), r.text.slice(0, 300))
      await x.ctx.close()
    }
    rec('LEDGER: the whole walk-through left the ledger unchanged (nothing was recognised)', (await ledger()) === ledger0)
  } catch (e) { rec('UNEXPECTED ERROR', false, e.stack) } finally {
    await browser.close(); await db.end()
    fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), app: APP, db: DB.replace(/\/\/[^@]*@/, '//'), stamp: STAMP, passed: pass, failed: fail, results }, null, 1))
    console.log(`${pass}/${pass + fail} passed`)
  }
})()

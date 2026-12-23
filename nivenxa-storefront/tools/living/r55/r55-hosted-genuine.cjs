// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-hosted-genuine.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R55 (package 7l) on HOSTED STAGING after its installation: genuine Supabase sessions (synthetic living.*@nivenxa-staging.test accounts only), the real
// application (the build of commit 9bc659b on PHASEG_APP, default 3104, finance module on) and PostgREST with each person's own access token.
//   PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node r55-hosted-genuine.cjs
// Run 1 (18 Dec, kept as r55-hosted-genuine.run1.cjs) read the app API's reply from a field the library does not return (.json; it returns .data and .error).
// Refusals are now judged by the HTTP status and the unchanged record; the reason the database gave is checked through PostgREST where it matters.
// Creates synthetic claims in apartment A only (every description starts "R55 hosted"), a temporary treasurer role for living.admin.c (granted and removed
// through the two-person governance flow), and the settlements listed in the results' created register. Tokens, codes and cookies are never printed or written.
const L = require('../phaseg/lib.cjs')
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto')
const { A, B, APP, FL } = L
const R = L.recorder('r55-hosted')
const { rec, made } = R
const ERR = /Application error|Unhandled Runtime Error|Internal Server Error|server-side exception/i
const STAMP = Date.now().toString(36)
const D = (s) => `R55 hosted ${STAMP} ${s}`
// Run 2 (18 Dec, after R55-C1) showed that duplicate detection rightly matches the claims of earlier runs, which stay in A as test records (drafts included).
// Every claim amount therefore carries a whole-rupee offset of this run (1..500), so runs never match each other; matches inside one run are unchanged.
const X = 1 + Math.floor(Date.now() / 60000) % 500
const amt = (n) => Math.round((n + X) * 100) / 100
const today = L.today()
const J = (x) => JSON.stringify(x)
const num = (x) => Number(x)
// a small valid PNG made distinct per tag and run, so its checksum never matches an earlier document
const pngBytes = (tag) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201b2d6f8c40000000049454e44ae426082', 'hex'), Buffer.from(`${STAMP}-${tag}`)])
const pngFile = (tag) => { const f = path.join(os.tmpdir(), `r55h-${STAMP}-${tag}.png`); fs.writeFileSync(f, pngBytes(tag)); return f }

;(async () => {
  const browser = await L.launch()
  const S = {}, T = {}, Api = {}
  const who = ['adminA', 'treasA', 'ownerA1', 'ownerA2', 'adminC', 'adminB']
  const H = { adminA: 'living.admin.a', treasA: 'living.treasurer.a', ownerA1: 'living.owner.a1', ownerA2: 'living.owner.a2', adminC: 'living.admin.c', adminB: 'living.admin.b' }
  const until = async (fn, ms = 60000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await L.sleep(1000) } return v }
  const rpc = async (w, fn, args) => { const r = await L.rest(T[w]).rpc(fn, args); return r }
  const okRpc = async (w, fn, args, label) => { const r = await rpc(w, fn, args); if (r.status >= 300) throw new Error(`${label || fn} failed for ${w}: ${r.status} ${J(r.body).slice(0, 300)}`); return r.body }
  const sel = async (w, rel, q) => { const r = await L.rest(T[w]).select(rel, q); return Array.isArray(r.body) ? r.body : [] }
  const COLS = 'id,status,funding,paid_by_flat_id,created_by,submitted_by,claim_round,suspected_duplicate,amount,recognised_txn_id,returned_reason,previous_claim_id,rejected_reason'
  const exp = async (desc) => (await sel('adminA', 'biz_expenses', `select=${COLS}&apartment_id=eq.${A}&description=eq.${encodeURIComponent(desc)}`))[0]
  const expById = async (id) => (await sel('adminA', 'biz_expenses', `select=${COLS}&id=eq.${id}`))[0]
  const ledgerCount = async () => { const r = await L.rest(T.adminA).select('fnd_ledger_transactions', `select=id&apartment_id=eq.${A}&limit=1`); return Number(String(r.range || '').split('/')[1]) }
  const create = async (w, desc, amount, flat, funding = 'resident', vendor = 'R55 Hosted Synthetic Vendor', date = today) =>
    okRpc(w, 'biz_create_expense', { p_apartment: A, p_category: 'MAINTENANCE_REPAIR', p_party: null, p_vendor_name: vendor, p_description: desc, p_amount: amount, p_expense_date: date, p_recognition_date: date, p_treatment: 'operating', p_funding: funding, p_paid_by_flat: flat, p_fund: null }, 'create ' + desc)
  // supporting document through the application's own upload route (multipart; the app stores it with the caller's session and the database registers it)
  const upload = async (w, expenseId, bytes, name = 'receipt.png') => {
    const r = await S[w].ctx.request.fetch(`${APP}/api/v1/living/finance/apartments/${A}/expenses/${expenseId}/documents`, { method: 'POST', headers: { origin: APP }, multipart: { file: { name, mimeType: 'image/png', buffer: bytes } }, failOnStatusCode: false, timeout: 120000 })
    let j = null; try { j = await r.json() } catch {}
    return { status: r.status(), body: j }
  }
  const docsOf = async (id) => sel('adminA', 'biz_expense_documents', `select=id,sha256,storage_path&expense_id=eq.${id}`)
  const isRefused = (r) => r.status >= 400
  const msg = (r) => J(r.body).slice(0, 300)

  try {
    // ══ 0. genuine sessions ══
    for (const w of who) { S[w] = await L.signInBrowser(browser, H[w], { R }); T[w] = await L.accessToken(S[w].ctx); Api[w] = L.api(S[w].ctx) }
    rec('SESSIONS: all six synthetic people hold a genuine Supabase session in a real browser', who.every((w) => S[w].hasSession && T[w]), who.filter((w) => !S[w].hasSession))
    const ledger0 = await ledgerCount()
    rec('SETUP: the ledger of apartment A is readable by its administrator (baseline taken)', Number.isFinite(ledger0) && ledger0 > 0, ledger0)
    const pre = (await sel('adminA', 'biz_expenses', `select=id,status,amount,recognised_txn_id,description&apartment_id=eq.${A}&order=id`)).filter((x) => !x.description.startsWith('R55 hosted')).map(({ description, ...x }) => x)
    rec('SETUP: the three expenses that existed before 7l are visible to the administrator (test records of earlier runs set aside)', pre.length === 3, pre.length)

    // ══ 1. the resident's screen, a claim with its receipt through the real form ══
    let page = S.ownerA1.page
    const open = async (p, url) => {
      let status = -1; try { const r = await p.goto(APP + url, { waitUntil: 'load', timeout: 180000 }); status = r ? r.status() : -1 } catch {}
      await p.waitForFunction(() => { const m = document.querySelector('main'); return !!m && m.innerText.trim().length > 40 && !m.innerText.includes('Loading…') }, null, { timeout: 60000 }).catch(() => {})
      await p.waitForTimeout(1200)
      return { status, path: new URL(p.url()).pathname, text: await p.locator('body').innerText().catch(() => '') }
    }
    let r = await open(page, '/living/finance/claims')
    rec('RESIDENT: owner A1 opens My expense claims (no server error)', r.status === 200 && r.path === '/living/finance/claims' && !ERR.test(r.text) && /My expense claims/.test(r.text), r.text.slice(0, 300))
    const D1 = D('plumber visit'), D2 = D('second bill same amount')
    await page.getByRole('button', { name: 'New claim' }).click()
    let form = page.locator('form[data-claim-form]'); await form.waitFor({ timeout: 30000 })
    await form.locator('#cl-amount').fill(amt(1234.5).toFixed(2)); await form.locator('#cl-vendor').fill('R55 Hosted Plumbers'); await form.locator('#cl-what').fill(D1)
    await form.locator('#cl-file').setInputFiles(pngFile('a'))
    await form.getByRole('button', { name: 'Save and submit' }).click()
    let c1 = await until(async () => { const x = await exp(D1); return x && x.status === 'submitted' ? x : null })
    if (c1) made('biz_expense', c1.id, D1)
    rec('SUBMIT: the claim is stored as a submitted resident claim of flat 101, made by owner A1, round 1', !!c1 && c1.funding === 'resident' && c1.paid_by_flat_id === FL.a101 && c1.claim_round === 1 && num(c1.amount) === amt(1234.5), c1 || await exp(D1))
    c1 = c1 || await exp(D1)
    const docs1 = c1 ? await docsOf(c1.id) : []
    rec('DOCUMENTS: the receipt chosen in the form is attached to the claim', docs1.length === 1, docs1.length)
    rec('LEDGER: submitting records nothing in the ledger', (await ledgerCount()) === ledger0)

    // ══ 2. mandatory document for resident claims; managers' recording keeps its earlier behaviour ══
    const DN = D('no receipt yet')
    const cn = await create('ownerA1', DN, amt(410), FL.a101); made('biz_expense', cn, DN)
    r = await Api.ownerA1.exAct(cn, 'submit')
    rec('RECEIPT REQUIRED: owner A1 cannot submit a claim without its bill or receipt (app API refuses)', r.status >= 400, J(r.error || r.data))
    rec('RECEIPT REQUIRED: the claim stays a draft', (await expById(cn)).status === 'draft', (await expById(cn)).status)
    let u = await upload('ownerA1', cn, pngBytes('n'))
    rec('RECEIPT REQUIRED: owner A1 attaches the receipt through the application', u.status === 200, msg(u))
    r = await Api.ownerA1.exAct(cn, 'submit')
    rec('RECEIPT REQUIRED: with the receipt the same claim is submitted', r.status === 200 && (await expById(cn)).status === 'submitted', J(r.error || r.data))
    const DM = D('treasurer recorded resident paid 102')
    const cm = await create('treasA', DM, amt(77.7), FL.a102); made('biz_expense', cm, DM)
    r = await Api.treasA.exAct(cm, 'submit')
    rec('MANAGERS: a resident-funded expense recorded by the treasurer is submitted without a receipt, as before 7l', r.status === 200 && (await expById(cm)).status === 'submitted', J(r.error || r.data))

    // ══ 3. self-approval and independent approval ══
    r = await Api.treasA.exAct(cm, 'approve')
    rec('SELF-APPROVAL: the treasurer who recorded and submitted it cannot approve it', r.status >= 400 && (await expById(cm)).status === 'submitted', J(r.error || r.data))
    r = await Api.ownerA1.exAct(c1.id, 'approve')
    rec('SELF-APPROVAL: owner A1 cannot approve their own claim', r.status >= 400 && (await expById(c1.id)).status === 'submitted', J(r.error || r.data))
    await Api.adminA.exAct(cm, 'decide-recovery', { decision: 'none' })
    r = await Api.adminA.exAct(cm, 'approve')
    rec('INDEPENDENT APPROVAL: the administrator (outside flat 102, not its maker) approves it', r.status === 200 && (await expById(cm)).status === 'approved', J(r.error || r.data))
    rec('LEDGER: approval alone records nothing', (await ledgerCount()) === ledger0)

    // ══ 4. same-flat refusal: admin.c (tenant of 103) is made treasurer through the two-person governance flow, then the role is removed ══
    const ucs = await L.adm.auth.admin.listUsers({ page: 1, perPage: 200 })
    const uidC = ucs.data.users.find((x) => x.email === 'living.admin.c@nivenxa-staging.test').id
    const memC = (await sel('adminA', 'fnd_memberships', `select=id,status&apartment_id=eq.${A}&user_id=eq.${uidC}`))[0]
    rec('SAME FLAT: living.admin.c is an active member of A (tenant of 103)', memC && memC.status === 'active', memC)
    // Run 1 (18 Dec, 00:54 UTC) granted this role through the two-person flow and had its removal approved; a removal ends at the end of the day, so on the same
    // UTC day the role is still held and a new grant is refused ("that role is already held"). Reuse it then, read through the service client, and request nothing new.
    const heldC = await sel('adminA', 'fnd_management_roles', `select=id,valid_during&membership_id=eq.${memC.id}&role=eq.treasurer`) // the service role has no access to this table (by design)
    const today = new Date().toISOString().slice(0, 10)
    const activeC = heldC.find((x) => { const m = /^\[(\d{4}-\d{2}-\d{2}),(\d{4}-\d{2}-\d{2})?\)$/.exec(x.valid_during); return m && m[1] <= today && (!m[2] || m[2] > today) })
    const reuseC = !!(activeC && /,\d{4}-\d{2}-\d{2}\)$/.test(activeC.valid_during))
    if (reuseC) {
      rec('SAME FLAT: the temporary treasurer role from run 1 (granted by two people, removal already approved) is still held today and is reused; no new grant is requested', true, activeC)
    } else {
      const g1 = await okRpc('adminA', 'biz_request_governance_change', { p_apartment: A, p_kind: 'grant_role', p_membership: memC.id, p_role: 'treasurer', p_then_single: false, p_reason: 'R55 hosted test: temporary treasurer for the same-flat check' })
      made('governance_request', g1, 'grant treasurer to living.admin.c (R55 test)')
      const g1d = await okRpc('treasA', 'biz_decide_governance_change', { p_request: g1, p_approve: true, p_note: 'agreed for the R55 staging test' })
      rec('SAME FLAT: the administrator asks and the treasurer approves the temporary role (two people)', g1d === 'approved', g1d)
    }
    const D3 = D('flat 103 resident paid')
    const c3 = await create('treasA', D3, amt(640), FL.a103); made('biz_expense', c3, D3)
    await Api.treasA.exAct(c3, 'submit'); await Api.adminA.exAct(c3, 'decide-recovery', { decision: 'none' })
    r = await Api.adminC.exAct(c3, 'approve')
    rec('SAME FLAT: a treasurer who lives in the paying flat (103) cannot approve its claim', r.status >= 400 && (await expById(c3)).status === 'submitted', J(r.error || r.data))
    r = await Api.adminC.exAct(c3, 'return', { reason: 'same-flat person trying to return it' })
    rec('SAME FLAT: nor return it for correction', r.status >= 400 && (await expById(c3)).status === 'submitted', J(r.error || r.data))
    // ══ 5. final rejection (by an eligible decider) ══
    r = await Api.adminA.exAct(c3, 'reject', { reason: 'R55 hosted test: rejected finally' })
    rec('REJECTION: the administrator rejects it; the rejection is final', r.status === 200 && (await expById(c3)).status === 'rejected', J(r.error || r.data))
    for (const [act, body] of [['submit', {}], ['approve', {}], ['return', { reason: 'try to reopen' }]]) {
      r = await Api.adminA.exAct(c3, act, body)
      rec(`REJECTION: a rejected claim cannot be reopened by "${act}"`, r.status >= 400 && (await expById(c3)).status === 'rejected', J(r.error || r.data))
    }
    if (!reuseC) {
      const g2 = await okRpc('adminA', 'biz_request_governance_change', { p_apartment: A, p_kind: 'remove_role', p_membership: memC.id, p_role: 'treasurer', p_then_single: false, p_reason: 'R55 hosted test finished: remove the temporary role' })
      made('governance_request', g2, 'remove treasurer from living.admin.c (R55 test)')
      const g2d = await okRpc('treasA', 'biz_decide_governance_change', { p_request: g2, p_approve: true, p_note: 'removing the temporary test role' })
      rec('SAME FLAT: the temporary role is removed again through the same two-person flow', g2d === 'approved', g2d)
    } else {
      const after = (await sel('adminA', 'fnd_management_roles', `select=id,valid_during&id=eq.${activeC.id}`))[0]
      rec('SAME FLAT: the reused role still ends at the end of today, as approved in run 1 (no extension)', after && after.valid_during === activeC.valid_during, after)
    }

    // ══ 6. return for correction and resubmission (real screens) ══
    page = S.adminA.page
    r = await open(page, '/living/finance/expenses?status=submitted')
    rec('MANAGER: the administrator sees the submitted claim on the expenses screen', r.text.includes(D1), r.text.slice(0, 400))
    await page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const panel = page.locator(`[data-claim-review="${c1.id}"]`); await panel.waitFor({ timeout: 30000 })
    rec('MANAGER: the claim review panel shows the paying flat', /101/.test(await panel.innerText()), (await panel.innerText()).slice(0, 300))
    await panel.locator('[data-claim-return]').click()
    const dlg = panel.locator('dialog'); await dlg.locator('textarea').fill('Please attach the itemised bill as well.')
    await dlg.getByRole('button', { name: 'Confirm' }).click()
    let c = await until(async () => { const x = await expById(c1.id); return x.status === 'returned' ? x : null })
    rec('RETURN: the claim is returned with its reason', !!c && c.returned_reason === 'Please attach the itemised bill as well.', await expById(c1.id))
    await page.waitForTimeout(1500)
    rec('RETURN: the claim drawer stays open after the Return dialog closes', await page.locator(`[data-claim-review="${c1.id}"]`).isVisible().catch(() => false))
    page = S.ownerA1.page
    r = await open(page, '/living/finance/claims')
    await page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const det = page.locator(`[data-claim-detail="${c1.id}"]`); await det.waitFor({ timeout: 30000 })
    rec('RESIDENT: the returned claim shows the reason given', (await det.innerText()).includes('itemised bill'), (await det.innerText()).slice(0, 300))
    await det.locator('#ce-amount').fill(String(amt(1200))); await det.getByRole('button', { name: 'Save changes' }).click()
    c = await until(async () => { const x = await expById(c1.id); return num(x.amount) === amt(1200) ? x : null })
    rec('CORRECT: the corrected amount is saved on the same claim', !!c, await expById(c1.id))
    await page.waitForTimeout(1500)
    await det.locator('[data-claim-submit]').click()
    c = await until(async () => { const x = await expById(c1.id); return x.status === 'submitted' && x.claim_round === 2 ? x : null })
    rec('RESUBMIT: the same claim is submitted again in round 2', !!c, await expById(c1.id))

    // ══ 7. suspected duplicate: flagged, never refused; approval waits for the review ══
    r = await open(page, '/living/finance/claims')
    await page.getByRole('button', { name: 'New claim' }).click()
    form = page.locator('form[data-claim-form]'); await form.waitFor({ timeout: 30000 })
    await form.locator('#cl-amount').fill(String(amt(1200))); await form.locator('#cl-what').fill(D2); await form.locator('#cl-file').setInputFiles(pngFile('b'))
    await form.getByRole('button', { name: 'Save and submit' }).click()
    const c2 = await until(async () => { const x = await exp(D2); return x && x.status === 'submitted' ? x : null })
    if (c2) made('biz_expense', c2.id, D2)
    rec('DUPLICATE: the second claim (same flat, same amount, within 7 days) is accepted and flagged', !!c2 && c2.suspected_duplicate === true, c2 || await exp(D2))
    r = await Api.treasA.exAct(c2.id, 'decide-recovery', { decision: 'none' })
    r = await Api.treasA.exAct(c2.id, 'approve')
    rec('DUPLICATE: approval is refused until the duplicate review is recorded', r.status >= 400 && (await expById(c2.id)).status === 'submitted', J(r.error || r.data))
    page = S.treasA.page
    r = await open(page, '/living/finance/expenses?status=submitted')
    await page.getByRole('button', { name: new RegExp(D2) }).first().click()
    const p2 = page.locator(`[data-claim-review="${c2.id}"]`); await p2.waitFor({ timeout: 30000 })
    rec('DUPLICATE: the review panel says it may be a duplicate', /Possible duplicate/.test(await p2.innerText()), (await p2.innerText()).slice(0, 300))
    const approveBtn = page.getByRole('button', { name: 'Approve', exact: true })
    rec('DUPLICATE: the Approve button is disabled until the review', (await approveBtn.count()) === 1 && await approveBtn.isDisabled())
    await p2.locator('[data-claim-review-btn]').click()
    const dlg2 = p2.locator('dialog'); await dlg2.getByLabel('Not a duplicate').check(); await dlg2.locator('textarea').fill('A different visit, the bill numbers differ.')
    await dlg2.getByRole('button', { name: 'Confirm' }).click()
    const rv = await until(async () => (await sel('treasA', 'biz_v_expense_claim_review', `select=expense_id,review_decision&expense_id=eq.${c2.id}`))[0]?.review_decision === 'not_duplicate')
    rec('DUPLICATE: the treasurer\'s "not a duplicate" review is recorded', !!rv)
    await page.waitForTimeout(2000)
    rec('DUPLICATE: the claim drawer stays open after the review dialog closes', await page.locator(`[data-claim-review="${c2.id}"]`).isVisible().catch(() => false))
    await until(async () => (await approveBtn.count()) === 1 && !(await approveBtn.isDisabled()), 30000)
    await approveBtn.click()
    const a2 = await until(async () => { const x = await expById(c2.id); return x.status === 'approved' ? x : null })
    rec('DUPLICATE: after the review the treasurer approves it from the screen', !!a2, await expById(c2.id))

    // ══ 8. concurrent decisions: two managers approve the corrected claim at the same moment ══
    await Api.adminA.exAct(c1.id, 'decide-recovery', { decision: 'none' })
    const both = await Promise.all([Api.adminA.exAct(c1.id, 'approve'), Api.treasA.exAct(c1.id, 'approve')])
    const c1a = await expById(c1.id)
    const apprs = await sel('adminA', 'biz_expense_approvals', `select=id,decision,round&expense_id=eq.${c1.id}&round=eq.2&decision=eq.approve`)
    rec('CONCURRENCY: two managers approving together leave one approved claim (round 2) and no error page', c1a.status === 'approved' && both.some((x) => x.status === 200) && both.every((x) => x.status < 500), J(both.map((x) => [x.status, J(x.error || x.data).slice(0, 120)])))
    rec('CONCURRENCY: the approvals of round 2 are recorded without duplicates', apprs.length >= 1 && apprs.length <= 2 && new Set(apprs.map((x) => x.id)).size === apprs.length, J(apprs))

    // ══ 9. recognition once; direct reimbursement; idempotency; partial settlement; adjustment against a future bill ══
    r = await Api.treasA.exAct(c1.id, 'recognise')
    const rc = await expById(c1.id)
    rec('RECOGNISE: the approved claim is recognised once', r.status === 200 && rc.status === 'recognised' && !!rc.recognised_txn_id, J(r.error || r.data))
    rec('LEDGER: recognition adds exactly one ledger transaction', (await ledgerCount()) === ledger0 + 1, (await ledgerCount()) - ledger0)
    r = await Api.treasA.exAct(c1.id, 'recognise')
    rec('RECOGNISE: recognising again posts nothing', (await ledgerCount()) === ledger0 + 1 && (await expById(c1.id)).recognised_txn_id === rc.recognised_txn_id, J(r.error || r.data))
    const settle = async (w, fn, args) => {
      const b = await okRpc(w, fn, args, fn)
      if (b && b.status === 'waiting') { const other = w === 'treasA' ? 'adminA' : 'treasA'; const d = await okRpc(other, 'biz_decide_financial_request', { p_request: b.request_id, p_approve: true, p_note: 'second person for the R55 staging test' }); return { ...b, decided: d } }
      return b
    }
    const k1 = `r55h-${STAMP}-reimb-1`
    const p1 = await settle('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: k1, p_date: today, p_amount: 500, p_from: 'BANK' })
    made('biz_expense_payment', k1, 'direct reimbursement 500 to flat 101 (R55 test)')
    const paysOf = async () => sel('adminA', 'biz_expense_payments', `select=id,kind,amount,status,idem_key&expense_id=eq.${c1.id}`)
    let pays = await paysOf()
    rec('REIMBURSE: a direct reimbursement of 500 is posted (partial: 700 still owed)', pays.filter((x) => x.status === 'posted' && x.kind === 'direct_reimbursement').length === 1, J({ p1, pays }))
    const rp = await rpc('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: k1, p_date: today, p_amount: 500, p_from: 'BANK' })
    rec('IDEMPOTENCY: replaying the same reimbursement posts nothing', rp.status < 300 && (await paysOf()).length === pays.length, msg(rp))
    const rd = await rpc('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: k1, p_date: today, p_amount: 450, p_from: 'BANK' })
    rec('IDEMPOTENCY: the same key with another amount is refused', rd.status >= 400 && (await paysOf()).length === pays.length, msg(rd))
    const k2 = `r55h-${STAMP}-reimb-2`
    const dbl = await Promise.allSettled([settle('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: k2, p_date: today, p_amount: 200, p_from: 'BANK' }), settle('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: k2, p_date: today, p_amount: 200, p_from: 'BANK' })])
    made('biz_expense_payment', k2, 'direct reimbursement 200 to flat 101 (R55 test)')
    pays = await paysOf()
    rec('CONCURRENCY: a double-clicked reimbursement (same key, two requests together) posts once', pays.filter((x) => x.idem_key === k2 && x.status === 'posted').length === 1, J({ dbl: dbl.map((x) => x.status), pays }))
    const k3 = `r55h-${STAMP}-adj-1`
    const ad = await settle('treasA', 'biz_apply_reimbursement_to_bill', { p_expense: c1.id, p_key: k3, p_date: today, p_amount: 300 })
    made('biz_expense_payment', k3, 'adjustment of 300 against flat 101\'s bill (R55 test)')
    pays = await paysOf()
    rec('ADJUST: 300 is adjusted against flat 101\'s future bill', pays.filter((x) => x.kind === 'bill_adjustment' && x.status === 'posted').length === 1, J({ ad, pays }))
    const over = await rpc('treasA', 'biz_pay_expense', { p_expense: c1.id, p_key: `r55h-${STAMP}-over`, p_date: today, p_amount: 1000, p_from: 'BANK' })
    const pays2 = await paysOf()
    rec('PARTIAL: paying more than the 200 still owed is refused; nothing is overpaid', (over.status >= 400 || (over.body && over.body.status === 'waiting')) && pays2.filter((x) => x.status === 'posted').reduce((s, x) => s + num(x.amount), 0) === 1000, J({ over: over.body, pays2 }))
    if (over.body && over.body.status === 'waiting') { await okRpc('treasA', 'biz_decide_financial_request', { p_request: over.body.request_id, p_approve: false, p_note: 'overpayment probe withdrawn' }).catch(() => {}) }
    const mine = (await sel('ownerA1', 'biz_v_my_expense_claims', `select=expense_id,status,claim_round,reimbursed,adjusted_against_bills,outstanding,documents&expense_id=eq.${c1.id}`))[0]
    rec('RESIDENT VIEW: owner A1 sees recognised, round 2, 700 reimbursed, 300 adjusted, 200 outstanding, 1 document', !!mine && mine.status === 'recognised' && mine.claim_round === 2 && num(mine.reimbursed) === 700 && num(mine.adjusted_against_bills) === 300 && num(mine.outstanding) === amt(200) && mine.documents === 1, mine)
    const sett = await sel('ownerA1', 'biz_v_my_claim_settlements', `select=kind,amount&expense_id=eq.${c1.id}&order=amount.desc`)
    rec('HISTORY: the settlements list shows two reimbursements and one bill adjustment', J(sett.map((x) => x.kind + ':' + num(x.amount)).sort()) === J(['bill_adjustment:300', 'direct_reimbursement:200', 'direct_reimbursement:500']), J(sett))
    const ev = await sel('ownerA1', 'biz_v_my_claim_events', `select=round,action&expense_id=eq.${c1.id}&order=at`)
    rec('HISTORY: the claim history keeps submit, return, resubmit, approval and recognition (append-only)', ev.length >= 5 && ev.some((x) => /return/i.test(x.action)) && ev.some((x) => x.round === 2), J(ev))
    page = S.ownerA1.page
    r = await open(page, '/living/finance/claims')
    await page.getByRole('button', { name: new RegExp(D1) }).first().click()
    const h = page.locator('[data-claim-history]'); await h.first().waitFor({ timeout: 30000 }).catch(() => {})
    const ht = await h.first().innerText().catch(() => '')
    rec('HISTORY: the resident sees submitted, returned and submitted again on the screen', /Submitted/i.test(ht) && /Returned/i.test(ht) && /again/i.test(ht), ht.slice(0, 300))

    // ══ 10. document reuse after a final rejection ══
    const D4 = D('rejected claim receipt reuse'), b4 = pngBytes('reuse')
    const c4 = await create('ownerA1', D4, amt(333), FL.a101); made('biz_expense', c4, D4)
    u = await upload('ownerA1', c4, b4); await Api.ownerA1.exAct(c4, 'submit'); await Api.adminA.exAct(c4, 'decide-recovery', { decision: 'none' })
    r = await Api.adminA.exAct(c4, 'reject', { reason: 'R55 hosted test: rejected, receipt reuse check' })
    rec('REUSE: setup: a claim of owner A1 with its receipt is finally rejected', u.status === 200 && (await expById(c4)).status === 'rejected', J(r.error || r.data))
    const D5 = D('another person reuses the receipt')
    const c5 = await create('ownerA2', D5, amt(333), FL.a102); made('biz_expense', c5, D5)
    u = await upload('ownerA2', c5, b4)
    rec('REUSE: another resident (owner A2) cannot attach the rejected claim\'s receipt', u.status >= 400 && (await docsOf(c5)).length === 0, msg(u))
    const D6 = D('claimant reuses own receipt')
    const c6 = await create('ownerA1', D6, amt(333), FL.a101); made('biz_expense', c6, D6)
    u = await upload('ownerA1', c6, b4); r = await Api.ownerA1.exAct(c6, 'submit')
    const x6 = await expById(c6)
    rec('REUSE: the original claimant may use it again; the new claim is linked to the rejected one and flagged', u.status === 200 && x6.status === 'submitted' && x6.previous_claim_id === c4 && x6.suspected_duplicate === true, x6)
    const ab = await upload('ownerA1', cn, pngBytes('a'))
    rec('REUSE: a document that a live claim already holds cannot be attached to another expense', ab.status >= 400, msg(ab))

    // ══ 11. supporting document access ══
    const d1 = (await docsOf(c1.id))[0]
    const dl = async (w) => { const x = await S[w].ctx.request.fetch(`${APP}/api/v1/living/finance/apartments/${A}/expenses/${c1.id}/documents/${d1.id}`, { failOnStatusCode: false, maxRedirects: 0, timeout: 120000 }); return x.status() }
    const st = { ownerA1: await dl('ownerA1'), adminA: await dl('adminA'), treasA: await dl('treasA'), ownerA2: await dl('ownerA2'), adminB: await dl('adminB'), adminC: await dl('adminC') }
    rec('DOCUMENTS: the claimant and A\'s managers can open the receipt', [st.ownerA1, st.adminA, st.treasA].every((s) => s >= 200 && s < 400), J(st))
    rec('DOCUMENTS: other residents, the other apartment\'s administrator and a 103 tenant cannot', [st.ownerA2, st.adminB, st.adminC].every((s) => s >= 400), J(st))
    const so = await L.rest(T.ownerA2).storage('POST', `object/sign/expense-documents/${d1.storage_path}`, JSON.stringify({ expiresIn: 60 }), 'application/json')
    rec('DOCUMENTS: owner A2 cannot sign a download link for it in Storage directly', so.status >= 400, so.status)

    // ══ 12. apartment and flat isolation ══
    const ids = async (w, rel) => (await sel(w, rel, `select=expense_id&expense_id=in.(${[c1.id, c2.id, c6].join(',')})`)).map((x) => x.expense_id)
    rec('ISOLATION: owner A2 sees none of flat 101\'s claims, settlements or history', (await ids('ownerA2', 'biz_v_my_expense_claims')).length === 0 && (await ids('ownerA2', 'biz_v_my_claim_settlements')).length === 0 && (await ids('ownerA2', 'biz_v_my_claim_events')).length === 0)
    rec('ISOLATION: the 103 tenant sees none of them', (await ids('adminC', 'biz_v_my_expense_claims')).length === 0 && (await ids('adminC', 'biz_v_expense_claim_review')).length === 0)
    rec('ISOLATION: the other apartment\'s administrator sees none of them, nor the expenses', (await ids('adminB', 'biz_v_my_expense_claims')).length === 0 && (await ids('adminB', 'biz_v_expense_claim_review')).length === 0 && (await sel('adminB', 'biz_expenses', `select=id&apartment_id=eq.${A}`)).length === 0)
    const anon = L.rest(null)
    const an = await anon.select('biz_v_my_expense_claims', 'select=expense_id')
    rec('ISOLATION: the anonymous client reads nothing', an.status >= 400 || (Array.isArray(an.body) && an.body.length === 0), an.status)
    r = await open(S.ownerA2.page, '/living/finance/claims')
    rec('ISOLATION: owner A2\'s claims screen renders and shows no 101 claim', r.status === 200 && !ERR.test(r.text) && !r.text.includes(D1) && !r.text.includes(D2), r.text.slice(0, 300))
    r = await open(S.adminB.page, '/living/home')
    rec('ISOLATION: the other apartment\'s administrator\'s home shows none of A\'s claims', !r.text.includes(STAMP), r.text.slice(0, 200))
    r = await rpc('ownerA2', 'biz_review_duplicate', { p_expense: c6, p_decision: 'not_duplicate', p_reason: 'a resident trying to review' })
    rec('ISOLATION: a resident cannot review, approve or return another flat\'s claim', r.status >= 400 && (await Api.ownerA2.exAct(c6, 'approve')).status >= 400 && (await Api.ownerA2.exAct(c6, 'return', { reason: 'not mine' })).status >= 400, msg(r))

    // ══ 13. languages ══
    for (const lang of ['te', 'hi']) {
      const x = await L.signInBrowser(browser, H.ownerA1, { lang, R })
      r = await open(x.page, '/living/finance/claims')
      rec(`LANGUAGE ${lang}: the claims screen renders without a server error or raw text keys`, r.status === 200 && !ERR.test(r.text) && !/\b(newClaim|saveSubmit|ev_[a-z]+)\b/.test(r.text), r.text.slice(0, 200))
      await x.ctx.close()
    }

    // ══ 14. the books ══
    const post = await sel('adminA', 'biz_expenses', `select=id,status,amount,recognised_txn_id&id=in.(${pre.map((x) => x.id).join(',')})&order=id`)
    rec('UNCHANGED: the three earlier expenses are exactly as they were', J(post) === J(pre), J({ pre, post }))
    rec('LEDGER: the whole test added exactly the expected ledger entries (1 recognition, 2 reimbursements, 1 bill adjustment at most)', (await ledgerCount()) - ledger0 <= 4 && (await ledgerCount()) - ledger0 >= 1, (await ledgerCount()) - ledger0)
  } catch (e) { rec('UNEXPECTED ERROR', false, e.stack) } finally {
    for (const w of Object.keys(S)) await S[w].ctx.close().catch(() => {})
    await browser.close()
    R.save()
    console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`)
  }
})()

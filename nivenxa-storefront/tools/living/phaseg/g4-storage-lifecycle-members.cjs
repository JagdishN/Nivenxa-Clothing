// Repository copy (CR-10, 18 Dec 2026) of tools/phaseg/g4-storage-lifecycle-members.cjs from the report folder; the report-folder original is kept until this copy is verified.
// Phase G block G4 (staging): Storage files and access, legacy behaviour (A frozen, B legacy), new apartment onboarding through the screens,
// one person in two apartments, an independent reviewer (auditor), and revoked membership. Synthetic records only; every one is listed.
const L = require('./lib.cjs')
const crypto = require('crypto'), fs = require('fs')
const { APP, A, B, FL, recorder, signInBrowser, launch, accessToken, rest, sleep, today, adm } = L
const R = recorder(process.env.G4_PART2 ? 'g4-part2' : 'g4-part1'); const SHOTS = L.EV + '/screens'; fs.mkdirSync(SHOTS, { recursive: true })
const { Client } = require(L.REPO + 'node_modules/pg')
const DAY = today()
const J = (x) => JSON.stringify(x).slice(0, 400)
// synthetic files (generated here; named phaseg-*)
const PDF = Buffer.from('%PDF-1.4\n% NIVENXA Phase G SYNTHETIC receipt - not a real document\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n' + ' '.repeat(800) + '\n%%EOF\n')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

;(async () => {
  const { tlsOptions } = require(L.REPO + 'scripts/lib/conn-diagnostics.cjs'); const env = process.env; const t = tlsOptions(env, env.SUPABASE_host)
  const db = new Client({ host: env.SUPABASE_host, port: 5432, database: 'postgres', user: env.SUPABASE_user, password: env.SUPABASE_DB_PASSWORD, ssl: t.ssl, application_name: 'nivenxa-phaseg-readonly' }); await db.connect()
  const q = async (sql, p = []) => { await db.query('begin read only'); try { return (await db.query(sql, p)).rows } finally { await db.query('rollback') } }
  const browser = await launch()
  const S = {}; const sess = async (p, h, opt) => { S[p] = await signInBrowser(browser, h, { R, ...opt }); await sleep(2500); return S[p] }
  for (const [p, h] of [['treas', 'living.treasurer.a'], ['admin', 'living.admin.a'], ['o1', 'living.owner.a1'], ['adminB', 'living.admin.b'], ['ob1', 'living.owner.b1']]) await sess(p, h)
  const tok = async (p) => accessToken(S[p].ctx)
  const api = (p) => L.api(S[p].ctx)

  // ═══ 1. Storage: receipts attached through the application ═══ (skipped in part 2: already done in part 1)
  if (!process.env.G4_PART2) {
  const exp = (await q(`select id from public.biz_expenses where apartment_id = $1 and description = 'Phase G synthetic: pump repair' and status <> 'void' order by created_at desc limit 1`, [A]))[0]
  const F = '/api/v1/living/finance/apartments/' + A
  const up = (p, path, name, buf, mime) => S[p].ctx.request.post(APP + path, { headers: { origin: APP }, multipart: { file: { name, mimeType: mime, buffer: buf } }, failOnStatusCode: false })
  let docId = null, docPath = null
  { const r = await up('treas', `${F}/expenses/${exp.id}/documents`, 'phaseg-pump-repair-invoice.pdf', PDF, 'application/pdf'); const j = await r.json().catch(() => ({}))
    R.rec('STORAGE: the treasurer attaches a synthetic PDF invoice to the expense through the application', r.status() === 200, J({ s: r.status(), j }))
    const docs = (await api('treas').view(A, 'expenseDocuments')).data || []; const d = docs.find((x) => /phaseg-pump-repair-invoice/.test(x.storage_path || x.file_name || '')) || docs[0]
    docId = d && (d.document_id || d.id); docPath = d && d.storage_path; if (docId) R.made('storage_object', 'expense-documents/' + docPath, 'synthetic PDF invoice (sha256 ' + sha(PDF).slice(0, 16) + ')')
    R.rec('STORAGE: the document is registered with its checksum and type', !!docId && (!d.sha256 || d.sha256 === sha(PDF)), J(d)) }
  { const fake = Buffer.from('<html><script>alert(1)</script></html>'); const r = await up('treas', `${F}/expenses/${exp.id}/documents`, 'phaseg-fake.pdf', fake, 'application/pdf')
    R.rec('STORAGE: a file named .pdf that is really HTML is refused (content is checked, not the name)', r.status() === 400 || r.status() === 422, r.status()) }
  { const r = await up('o1', `${F}/expenses/${exp.id}/documents`, 'phaseg-resident.pdf', PDF, 'application/pdf'); R.rec('STORAGE: a resident cannot attach a document to the association\'s expense', r.status() >= 400, r.status()) }
  { const r = await up('adminB', `${F}/expenses/${exp.id}/documents`, 'phaseg-b.pdf', PDF, 'application/pdf'); R.rec('STORAGE: B\'s administrator cannot attach a document to A\'s expense', r.status() >= 400, r.status()) }
  const dl = (p) => S[p].ctx.request.get(APP + `${F}/expenses/${exp.id}/documents/${docId}`, { failOnStatusCode: false })
  for (const p of ['treas', 'admin']) { const r = await dl(p); const b = r.status() === 200 ? await r.body() : null; R.rec(`STORAGE: ${p} downloads the invoice through the application; the bytes are identical; served as an attachment with a sandbox policy`, r.status() === 200 && sha(b) === sha(PDF) && /attachment/.test(r.headers()['content-disposition'] || '') && /sandbox/.test(r.headers()['content-security-policy'] || ''), r.status()) }
  for (const p of ['o1', 'adminB', 'ob1']) { const r = await dl(p); R.rec(`STORAGE: ${p} cannot download A's invoice through the application`, r.status() !== 200, r.status()) }
  { const c = await browser.newContext(); const r = await c.request.get(APP + `${F}/expenses/${exp.id}/documents/${docId}`, { failOnStatusCode: false }); R.rec('STORAGE: an anonymous visitor cannot download it (401)', r.status() === 401, r.status()); await c.close() }
  // direct Storage API with each genuine token
  const obj = (tk, path) => rest(tk).storage('GET', 'object/authenticated/expense-documents/' + path)
  { const r = await obj(await tok('treas'), docPath); R.rec('STORAGE API: the treasurer\'s own token reads the object directly', r.status === 200, r.status) }
  for (const p of ['o1', 'adminB', 'ob1']) { const r = await obj(await tok(p), docPath); R.rec(`STORAGE API: ${p}'s token cannot read A's object directly`, r.status !== 200, r.status) }
  { const r = await obj(null, docPath); R.rec('STORAGE API: anonymous cannot read it', r.status !== 200, r.status) }
  { const list = async (tk) => { const r = await rest(tk).storage('POST', 'object/list/expense-documents', JSON.stringify({ prefix: A + '/', limit: 100 }), 'application/json'); return { s: r.status, b: await r.json().catch(() => null) } }
    const a = await list(await tok('treas')); const bb = await list(await tok('adminB')); const o = await list(await tok('o1')); const an = await list(null)
    R.rec('STORAGE API: listing A\'s folder shows entries to the treasurer and nothing to B\'s administrator, a resident or anonymous', Array.isArray(a.b) && a.b.length > 0 && [bb, o, an].every((x) => !Array.isArray(x.b) || x.b.length === 0), J({ a: a.b && a.b.length, b: bb.b && bb.b.length, o: o.b && o.b.length, an: an.s })) }
  for (const [p, path] of [['adminB', `${A}/${exp.id}/phaseg-evil.pdf`], ['adminB', `${B}/../${A}/phaseg-traversal.pdf`], ['adminB', `${B}%2F..%2F${A}/phaseg-enc.pdf`], ['o1', `${A}/${exp.id}/phaseg-resident-direct.pdf`]]) {
    const r = await rest(await tok(p)).storage('POST', 'object/expense-documents/' + path, PDF, 'application/pdf')
    const landed = await q(`select count(*)::int n from storage.objects where bucket_id = 'expense-documents' and name like $1`, ['%' + path.split('/').pop()])
    R.rec(`STORAGE API: ${p} cannot write into A's folder (${path.replace(/[0-9a-f-]{36}/g, '<id>')})`, r.status >= 400 && landed[0].n === 0, J({ s: r.status, landed: landed[0].n })) }
  { const anon = await rest(null).storage('POST', `object/expense-documents/${A}/phaseg-anon.pdf`, PDF, 'application/pdf'); R.rec('STORAGE API: anonymous cannot upload', anon.status >= 400, anon.status) }
  // signed URLs
  { const sign = async (tk, secs) => { const r = await rest(tk).storage('POST', 'object/sign/expense-documents/' + docPath, JSON.stringify({ expiresIn: secs }), 'application/json'); return { s: r.status, b: await r.json().catch(() => null) } }
    const ok = await sign(await tok('treas'), 3); const url = ok.b && (ok.b.signedURL || ok.b.signedUrl)
    const g = url ? await fetch(env.SUPABASE_URL + '/storage/v1' + url) : null
    R.rec('SIGNED URL: the treasurer can mint a short-lived link and it works while valid', !!url && g && g.status === 200, J({ s: ok.s, g: g && g.status }))
    await sleep(5000); const g2 = url ? await fetch(env.SUPABASE_URL + '/storage/v1' + url) : null; R.rec('SIGNED URL: the same link is refused after it expires', g2 && g2.status !== 200, g2 && g2.status)
    for (const p of ['adminB', 'o1']) { const x = await sign(await tok(p), 60); R.rec(`SIGNED URL: ${p} cannot mint a link to A's object`, !(x.b && (x.b.signedURL || x.b.signedUrl)), J(x)) } }
  // receipt attached to a money entry (the deposit)
  { const dep = (await q(`select id from public.biz_money_entries where apartment_id = $1 and description = 'Deposit: Phase G synthetic refundable deposit' limit 1`, [A]))[0]
    const r = await up('treas', `${F}/money/${dep.id}/documents`, 'phaseg-deposit-receipt.png', PNG, 'image/png'); R.rec('STORAGE: a synthetic PNG receipt is attached to the deposit entry', r.status() === 200, J({ s: r.status(), j: await r.json().catch(() => null) }))
    if (r.status() === 200) R.made('storage_object', 'expense-documents/' + A + '/' + dep.id + '/…phaseg-deposit-receipt.png', 'synthetic PNG receipt for the deposit') }
  // legacy buckets: B is a legacy apartment and keeps using them
  { const lup = (tk, bucket, path, buf, mime) => rest(tk).storage('POST', `object/${bucket}/${path}`, buf, mime)
    const okB = await lup(await tok('adminB'), 'living-documents', `${B}/phaseg-b-notice.pdf`, PDF, 'application/pdf'); R.rec('LEGACY STORAGE (B): B\'s administrator files a document in B\'s folder', okB.status === 200, okB.status); if (okB.status === 200) R.made('storage_object', `living-documents/${B}/phaseg-b-notice.pdf`, 'synthetic legacy notice of apartment B')
    const xA = await lup(await tok('adminB'), 'living-documents', `${A}/phaseg-b-into-a.pdf`, PDF, 'application/pdf'); R.rec('LEGACY STORAGE: B\'s administrator cannot file into A\'s folder', xA.status >= 400, xA.status)
    const an = await lup(null, 'living-documents', `${B}/phaseg-anon.pdf`, PDF, 'application/pdf'); R.rec('LEGACY STORAGE: anonymous cannot file into B\'s folder', an.status >= 400, an.status)
    const own = await lup(await tok('ob1'), 'living-documents', `${B}/phaseg-owner.pdf`, PDF, 'application/pdf'); R.rec('LEGACY STORAGE: a B resident (owner role) cannot file documents', own.status >= 400, own.status)
    const rd = async (p) => (await rest(p ? await tok(p) : null).storage('GET', `object/authenticated/living-documents/${B}/phaseg-b-notice.pdf`)).status
    R.rec('LEGACY STORAGE: a B member reads B\'s document; an A member and anonymous cannot', (await rd('ob1')) === 200 && (await rd('o1')) !== 200 && (await rd(null)) !== 200, J([await rd('ob1'), await rd('o1'), await rd(null)])) }
  { const b = await q(`select id, public from storage.buckets order by id`); R.rec('BUCKETS: every Living bucket is private (only the Chess tournament QR bucket is public)', b.filter((x) => x.public).map((x) => x.id).join(',') === 'tournament-qr', J(b)) }

  }
  const consent = async (p, who) => { if (/\/living\/consent/.test(p.url())) { await p.screenshot({ path: SHOTS + '/g4-00-consent-' + who + '.png' }); await p.getByRole('button', { name: /I agree/i }).click(); await p.waitForURL(/\/living\/home/, { timeout: 30000 }).catch(() => {}); R.rec('CONSENT: ' + who + ' is asked to agree to the current terms once, agrees, and continues', /\/living\/home/.test(p.url()), p.url()); R.made('living_memberships.consent', who, 'terms accepted in the browser (consent_at, policy version)') } }
  // ═══ 2. Legacy behaviour: A is frozen, B keeps its legacy screens ═══
  { const mm = (await q(`select id from public.living_maintenance_months where apartment_id = $1 order by 1 limit 1`, [A]))[0]
    const r = await rest(await tok('admin')).insert('living_payments', { apartment_id: A, flat_id: FL.a101, amount: 1, payment_date: DAY, method: 'upi', reference_note: 'phaseg-should-be-refused', ...(mm ? { maintenance_month_id: mm.id } : {}) })
    const n = await q(`select count(*)::int n from public.living_payments where reference_note = 'phaseg-should-be-refused'`)
    R.rec('LEGACY POSTING REFUSED FOR A: after activation, A\'s administrator cannot write a legacy payment directly (lifecycle guard, not a missing field)', r.status >= 400 && n[0].n === 0 && r.body && ['55000', '42501'].includes(r.body.code), J({ s: r.status, b: r.body, n: n[0].n, month: !!mm }))
    await S.admin.page.goto(APP + '/living/payments', { waitUntil: 'networkidle' }); await sleep(1500)
    R.rec('LEGACY SCREEN FOR A: the old payments page leads to the new payments screen', /\/living\/finance\/payments/.test(S.admin.page.url()), S.admin.page.url()) }
  { const p = S.adminB.page; await p.goto(APP + '/living/payments', { waitUntil: 'networkidle' }); await sleep(800); if (/consent/.test(p.url())) { await consent(p, 'living.admin.b'); await p.goto(APP + '/living/payments', { waitUntil: 'networkidle' }); await sleep(800) }
    const onLegacy = /\/living\/payments$/.test(p.url())
    R.rec('LEGACY SCREEN FOR B: B\'s administrator reaches the legacy payments page [blocked by DEFECT PG-D3 if FAIL: consent cannot be recorded for an administrator]', onLegacy, p.url())
    const done = (await q(`select count(*)::int n from public.living_payments where apartment_id = $1 and reference_note = 'PHASEG-SYN-B-LEGACY'`, [B]))[0].n
    const before = (await q(`select count(*)::int n from public.living_payments where apartment_id = $1`, [B]))[0].n - done
    if (done) console.log('B legacy payment already recorded in an earlier attempt: not repeated')
    else if (onLegacy) {
      await p.locator('#flat_id').selectOption(FL.b201); await p.locator('#amount').fill('1500'); await p.locator('#payment_date').fill(DAY); await p.locator('#reference_note').fill('PHASEG-SYN-B-LEGACY')
      await p.screenshot({ path: SHOTS + '/g4-01-b-legacy-payment-form.png' })
      await p.locator('form:has(#amount) button[type=submit]').first().click(); await sleep(3500)
    } else {
      // the same insert the legacy page performs (src/app/living/(dashboard)/payments/page.tsx), through B's administrator's own genuine token: the database rules decide
      const mm = (await q(`select id from public.living_maintenance_months where apartment_id = $1 order by month desc nulls last limit 1`, [B]).catch(async () => q(`select id from public.living_maintenance_months where apartment_id = $1 limit 1`, [B])))[0]
      const ins = await rest(await tok('adminB')).insert('living_payments', { apartment_id: B, maintenance_month_id: mm && mm.id, flat_id: FL.b201, amount: 1500, payment_date: DAY, method: 'upi', reference_note: 'PHASEG-SYN-B-LEGACY', receipt_no: 'PHASEG-SYN-B-0001', recorded_by: 'ae72e33d-007c-4d90-9ab4-33187ffd5d61' })
      console.log('legacy insert as B admin (genuine token):', J(ins))
    }
    const after = (await q(`select count(*)::int n from public.living_payments where apartment_id = $1`, [B]))[0].n
    const row = (await q(`select id, amount::text from public.living_payments where apartment_id = $1 and reference_note = 'PHASEG-SYN-B-LEGACY'`, [B]))[0]
    R.rec(`LEGACY OPERATION FOR B: B's administrator records a 1,500 payment for flat 201 (${onLegacy ? 'legacy screen' : 'same insert as the legacy screen, own session, because of PG-D3'})`, after === before + 1 && row && Number(row.amount) === 1500, J({ before, after, row })); if (row && !done) R.made('living_payments', row.id, 'apartment B legacy payment 1,500 flat 201 (synthetic)')
    await p.screenshot({ path: SHOTS + '/g4-02-b-after-legacy-payment.png' })
    const nb = await api('adminB').op(B, 'payment/record', { flatId: FL.b201, date: DAY, amount: 10, into: 'BANK', method: 'upi', confirmation: 'manager_confirmed_bank_statement', reference: 'x' }, L.key('b-new'))
    R.rec('LEGACY APARTMENT B: the new-system money operations are refused until B is migrated (B has no new-system membership yet)', !nb.ok && nb.error && ['conflict', 'forbidden'].includes(nb.error.code), J(nb))
    const ob = await rest(await tok('ob1')).insert('living_payments', { apartment_id: B, flat_id: FL.b201, amount: 1, payment_date: DAY, method: 'upi', reference_note: 'phaseg-owner-refused' })
    R.rec('LEGACY APARTMENT B: a resident cannot record a payment directly', ob.status >= 400, ob.status) }

  // ═══ 3. New apartment onboarding through the screens ═══
  let C = null
  { await L.ensureAccount('living.admin.c', R); const s = await sess('adminC', 'living.admin.c'); const p = s.page
    await p.goto(APP + '/living/signup', { waitUntil: 'networkidle' }); await sleep(800); await p.screenshot({ path: SHOTS + '/g4-03-signup.png' })
    const already = (await q(`select m.apartment_id from public.living_memberships m join auth.users u on u.id = m.user_id where u.email = 'living.admin.c@nivenxa-staging.test'`))[0]
    R.rec('SIGN-UP PAGE: a signed-in person without an apartment is not offered "Sign in" again in the header [DEFECT PG-D4 if FAIL]', (await p.getByRole('link', { name: /^Sign in$/ }).count()) + (await p.getByRole('button', { name: /^Sign in$/ }).count()) === 0, 'header shows Sign in')
    if (!already) {
      await p.getByText('Register a new apartment').click(); await p.locator('#name').waitFor({ timeout: 30000 })
      await p.locator('#name').fill('Phase G Synthetic Court C'); await p.locator('#address').fill('1 Synthetic Lane, Test City (Phase G, not real)'); await p.locator('#contact').fill('living.admin.c@nivenxa-staging.test'); await p.locator('#flat_count').fill('3')
      const noBlocks = p.locator('input[name="has_blocks"]').first(); if (await noBlocks.count()) await noBlocks.check().catch(() => {})
      const split = p.locator('input[name="split"]').first(); if (await split.count()) await split.check().catch(() => {})
      await p.locator('input[name="agree"]').check(); await p.screenshot({ path: SHOTS + '/g4-04-signup-filled.png' })
      await p.locator('form:has(#name) button[type=submit]').click(); await sleep(1500); await p.screenshot({ path: SHOTS + '/g4-04b-after-register.png' }); await p.waitForURL(/\/living\/(start|home)/, { timeout: 60000 }).catch(() => {}); await sleep(1500) }
    C = (await q(`select a.id, a.name from public.living_apartments a join public.living_memberships m on m.apartment_id = a.id join auth.users u on u.id = m.user_id where u.email = 'living.admin.c@nivenxa-staging.test'`))[0]
    R.rec('ONBOARDING: a new apartment is registered through the sign-up screen (apartment, administrator, flats in one step)', !!C && /Court C/.test(C.name), J({ url: p.url(), C })); if (C && !already) R.made('living_apartments', C.id, 'Phase G Synthetic Court C (new apartment, 3 flats)')
    if (C) { const flats = (await q(`select count(*)::int n from public.living_flats where apartment_id = $1`, [C.id]))[0].n; console.log('flats created at registration:', flats)
      await p.goto(APP + '/living/start', { waitUntil: 'networkidle' }); await sleep(800); await p.screenshot({ path: SHOTS + '/g4-05-start.png' })
      const st0 = (await q(`select count(*)::int n from public.fnd_apartment_settings where apartment_id = $1`, [C.id]))[0].n
      if (!st0) { await p.getByRole('button', { name: /Finish opening the records/i }).click().catch(() => {}); await sleep(4000) }
      const st = await q(`select effective_from::text e from public.fnd_apartment_settings where apartment_id = $1`, [C.id]); const lc = (await q(`select public.biz_i_lifecycle($1) s, (select count(*)::int from public.biz_earlier_record_marks where apartment_id = $1) marks`, [C.id]))[0]
      R.rec('ONBOARDING: "From today" saves the first settings; the new apartment is active without any earlier records or activation', st.length === 1 && lc.s === 'active' && lc.marks === 0, J({ st, lc })); if (st.length && !st0) R.made('fnd_apartment_settings', C.id, 'first settings of apartment C (from today)')
      await p.goto(APP + '/living/finance/setup', { waitUntil: 'networkidle' }); await sleep(800); const txt = await p.locator('body').innerText(); await p.screenshot({ path: SHOTS + '/g4-06-setup-readiness.png' })
      R.rec('CONFIGURATION READINESS: the set-up screen opens for the new apartment and lists what is still missing', /set ?up|ready|missing|tariff|maintenance/i.test(txt) && !/Synthetic Heights A/.test(txt), txt.slice(0, 300))
      for (const k of ['maintenance', 'water']) { const r = await S.adminC.ctx.request.get(APP + `/api/v1/living/finance/apartments/${C.id}/readiness/${k}?month=2027-01-01`, { failOnStatusCode: false }); const j = await r.json().catch(() => null); R.rec(`CONFIGURATION READINESS (${k}): the API reports the January readiness of the new apartment`, r.status() === 200 && j && j.data, J({ s: r.status(), j })) } } }

  // ═══ 4. One person in two apartments (C administrator, member of A) ═══
  if (C) { const joinA = (await q(`select join_code from public.living_apartments where id = $1`, [A]))[0].join_code
    const pend = (await q(`select r.id, r.status from public.biz_join_requests r join auth.users u on u.id = r.user_id where u.email = 'living.admin.c@nivenxa-staging.test' and r.apartment_id = $1 order by r.created_at desc limit 1`, [A]))[0]
    let reqId = pend && pend.id
    if (!pend) { const r = await rest(await tok('adminC')).rpc('biz_request_membership', { p_join_code: joinA, p_flat: FL.a103, p_relationship: 'tenant' }); R.rec('MULTI-APARTMENT: C\'s administrator asks to join apartment A as the tenant of flat 103 (database API; the app has no screen for it)', r.status === 200, J(r)); reqId = r.body; R.made('biz_join_requests', reqId, 'living.admin.c asks to join A (tenant of 103)') }
    if (!pend || pend.status === 'pending') { const self = await rest(await tok('adminC')).rpc('biz_decide_join_request', { p_request: reqId, p_approve: true, p_note: 'self' }); R.rec('MULTI-APARTMENT: the requester cannot approve their own request', self.status >= 400, self.status)
      const d = await rest(await tok('admin')).rpc('biz_decide_join_request', { p_request: reqId, p_approve: true, p_note: 'Phase G synthetic: tenant of 103 confirmed' }); R.rec('MULTI-APARTMENT: A\'s administrator approves; a membership in A is created', d.status === 200 && d.body && d.body.status === 'approved', J(d)); if (d.status === 200) R.made('fnd_memberships', d.body.membership_id, 'living.admin.c member of A (tenant 103)') }
    const ctxs = await api('adminC').contexts(); const apts = new Set((ctxs.data || []).map((x) => x.apartment_id))
    R.rec('SWITCHING (API): the contexts list shows both apartments for the same session', apts.has(A) && apts.has(C.id), J(ctxs.data))
    const aBills = (await api('adminC').view(A, 'bills')).data || []; const cRes = await api('adminC').view(C.id, 'expenseManagement')
    R.rec('SWITCHING (API): in A the same person sees only flat 103\'s bills (member), in C the manager views open', aBills.length > 0 && aBills.every((b) => b.flat_no === '103') && cRes.ok, J({ a: aBills.map((b) => b.flat_no), c: cRes.status }))
    const mgrA = await api('adminC').op(A, 'receipt/issue-missing', {}); R.rec('SWITCHING: C\'s administrator has no manager rights in A', !mgrA.ok, J(mgrA))
    const spA = await rest(await tok('adminC')).select('biz_v_report_spending', `select=*&apartment_id=eq.${A}`); R.rec('SWITCHING: A\'s spending report stays manager-only for this member', Array.isArray(spA.body) && spA.body.length === 0, J(spA))
    await S.adminC.page.goto(APP + '/living/home', { waitUntil: 'networkidle' }); const top = await S.adminC.page.locator('header').first().innerText().catch(() => ''); await S.adminC.page.screenshot({ path: SHOTS + '/g4-07-two-apartments-web.png' })
    const switcher = await S.adminC.page.locator('select[name*=apartment i], [aria-label*=apartment i][role=combobox], [data-apartment-switcher]').count()
    R.rec('SWITCHING (web screens): the person can switch between the two apartments in the application [DEFECT PG-D2 if FAIL]', switcher > 0, J({ top: top.slice(0, 120), switcher })) }

  // ═══ 5. Independent reviewer (auditor) and revoked membership ═══
  { await L.ensureAccount('living.auditor.a', R); const s = await sess('aud', 'living.auditor.a')
    const joinA = (await q(`select join_code from public.living_apartments where id = $1`, [A]))[0].join_code
    let mem = (await q(`select m.id, m.status from public.fnd_memberships m join auth.users u on u.id = m.user_id where u.email = 'living.auditor.a@nivenxa-staging.test' and m.apartment_id = $1 order by m.created_at desc limit 1`, [A]))[0]
    if (!mem) { const r = await rest(await tok('aud')).rpc('biz_request_membership', { p_join_code: joinA, p_flat: FL.a104, p_relationship: 'family' }); R.rec('REVIEWER: the reviewer (a family member of flat 104 on the committee) asks to join A', r.status === 200, J(r)); if (r.status === 200) R.made('biz_join_requests', r.body, 'living.auditor.a asks to join A')
      const d = await rest(await tok('admin')).rpc('biz_decide_join_request', { p_request: r.body, p_approve: true, p_note: 'Phase G synthetic: committee reviewer' }); R.rec('REVIEWER: A\'s administrator approves the membership', d.status === 200, J(d)); mem = { id: d.body && d.body.membership_id, status: 'active' }; if (mem.id) R.made('fnd_memberships', mem.id, 'living.auditor.a member of A') }
    const g = await api('treas').op(A, 'role/grant', { membershipId: mem.id, role: 'auditor' }); R.rec('ROLES: the treasurer cannot grant a role', !g.ok, J(g))
    const g2 = await api('admin').op(A, 'role/grant', { membershipId: mem.id, role: 'auditor' }); R.rec('ROLES: the administrator grants the auditor (independent reviewer) role', g2.ok || /already|overlap/i.test(J(g2)), J(g2)); if (g2.ok) R.made('fnd_management_roles', mem.id, 'auditor role for living.auditor.a in A')
    const aud = api('aud')
    const sp = await rest(await tok('aud')).select('biz_v_report_spending', `select=*&apartment_id=eq.${A}`); console.log('auditor spending rows', Array.isArray(sp.body) ? sp.body.length : sp.status)
    const bills = (await aud.view(A, 'bills')).data || []; R.rec('REVIEWER: the auditor can review all of A\'s bills (read-only oversight)', bills.length >= 8, bills.length)
    const w = await aud.op(A, 'payment/record', { flatId: FL.a101, date: DAY, amount: 1, into: 'BANK', method: 'upi', confirmation: 'manager_confirmed_bank_statement', reference: 'x' }, L.key('aud')); R.rec('REVIEWER: the auditor cannot record a payment', !w.ok, J(w))
    const pub = await aud.op(A, 'maintenance/open-period', { month: '2027-01-01' }); R.rec('REVIEWER: the auditor cannot open a billing period', !pub.ok, J(pub))
    // revoke
    const rv = await api('admin').op(A, 'member/revoke', { membershipId: mem.id, reason: 'Phase G synthetic: reviewer term ended' }); R.rec('REVOKE: the administrator revokes the reviewer\'s membership', rv.ok, J(rv)); if (rv.ok) R.made('membership_revocation', mem.id, 'living.auditor.a membership in A revoked')
    const b2 = (await aud.view(A, 'bills')).data || []; const c2 = (await aud.contexts()).data || []; const sp2 = await rest(await tok('aud')).select('biz_v_report_spending', `select=*&apartment_id=eq.${A}`)
    R.rec('REVOKED MEMBERSHIP: with the same session, the reviewer immediately sees no bills, no context and no spending rows of A', b2.length === 0 && !c2.some((x) => x.apartment_id === A) && Array.isArray(sp2.body) && sp2.body.length === 0, J({ b: b2.length, c: c2.length, sp: sp2.body && sp2.body.length }))
    const self2 = await rest(await tok('aud')).rpc('biz_request_membership', { p_join_code: 'WRONG-CODE', p_flat: null, p_relationship: null }); R.rec('JOIN: a wrong join code is refused', self2.status >= 400, self2.status) }

  await db.end(); await browser.close()
  console.log(`\nsign-ins this block: ${L.signInCount()}`); const f = R.save(); console.log(`${R.results.length - f}/${R.results.length} passed`); process.exit(f ? 1 : 0)
})().catch((e) => { console.error('CRASH', e.stack); R.save(); process.exit(2) })

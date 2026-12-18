// Repository copy (CR-10, 18 Dec 2026) of tools/phaseg/g2-auth.cjs from the report folder; the report-folder original is kept until this copy is verified.
// Phase G block G2: genuine authentication in a real browser (staging Supabase Auth, synthetic accounts). Writes nothing financial.
const L = require('./lib.cjs')
const { APP, A, COOKIE, recorder, signInBrowser, launch, accessToken, rest, adm, sleep } = L
const R = recorder('g2-auth')
const SHOTS = L.EV + '/screens'; require('fs').mkdirSync(SHOTS, { recursive: true })
const isSess = (c) => (c.name === COOKIE || c.name.startsWith(COOKIE + '.')) && /^(sb-[a-z]+-auth-token)(\.\d+)?$/.test(c.name)
const isLogin = (u) => /auth=login|\/living\/login/.test(u)
// expire the access token held in the browser cookie (expires_at in the past): the documented trigger for a refresh with the refresh token
async function expireCookie(ctx) {
  const cs = (await ctx.cookies(APP)).filter((c) => c.name === COOKIE || c.name.startsWith(COOKIE + '.')).sort((a, b) => a.name.localeCompare(b.name))
  const raw = cs.map((c) => c.value).join('')
  const s = JSON.parse(Buffer.from(decodeURIComponent(raw).replace(/^base64-/, ''), 'base64url').toString('utf8'))
  const before = s.refresh_token
  s.expires_at = Math.floor(Date.now() / 1000) - 120
  await ctx.clearCookies({ name: new RegExp('^' + COOKIE) })
  await ctx.addCookies([{ name: COOKIE, value: 'base64-' + Buffer.from(JSON.stringify(s), 'utf8').toString('base64url'), url: APP, httpOnly: false, sameSite: 'Lax' }])
  return { before, session: s }
}
const sessionOf = async (ctx) => { const cs = (await ctx.cookies(APP)).filter((c) => c.name === COOKIE || c.name.startsWith(COOKIE + '.')).sort((a, b) => a.name.localeCompare(b.name)); if (!cs.length) return null; return JSON.parse(Buffer.from(decodeURIComponent(cs.map((c) => c.value).join('')).replace(/^base64-/, ''), 'base64url').toString('utf8')) }

;(async () => {
  const browser = await launch()
  // 1. anonymous
  { const ctx = await browser.newContext(); const p = await ctx.newPage(); await p.goto(APP + '/living/home', { waitUntil: 'domcontentloaded' }); await p.waitForTimeout(800)
    R.rec('ANONYMOUS: the protected home page sends the visitor to sign in', isLogin(p.url()), p.url())
    const r = await ctx.request.get(APP + '/api/v1/living/finance/contexts'); R.rec('ANONYMOUS: the finance API refuses without a session (401)', r.status() === 401, r.status())
    const anon = await rest(null).select('biz_v_report_spending', 'select=*&limit=1'); R.rec('ANONYMOUS: PostgREST refuses the spending report to the anon role', anon.status === 401 || anon.status === 403 || (anon.body && anon.body.code === '42501'), JSON.stringify(anon).slice(0, 200))
    await ctx.close() }

  // 2a. the sign-in FORM in the browser (defect PG-D1 evidence): Supabase staging issues an 8-digit code; the form has 6 boxes
  { const f = await L.signInFormAttempt(browser, 'living.admin.a', { R })
    R.rec('NO EMAIL SENT: the one request that would email a code was answered locally (1 intercepted)', f.intercepted === 1, f.intercepted)
    R.rec('SIGN-IN FORM (browser, genuine Supabase verify): completes a sign-in with the code Supabase issues [DEFECT PG-D1 if FAIL]', f.hasSession && !isLogin(f.url), { codeLength: f.codeLength, boxes: f.boxes, verifyStatus: f.verifyStatus, alert: f.alert, url: f.url })
    await f.page.screenshot({ path: SHOTS + '/g2-00-form-code-refused.png' }); await f.ctx.close() }
  await sleep(3000)
  // 2b. genuine Supabase verify (token-hash exchange, the app cookie library), session placed in the real browser
  const ad = await signInBrowser(browser, 'living.admin.a', { R })
  R.rec('GENUINE SESSION in the browser: Supabase verify issues the session; the protected home page opens signed in', ad.hasSession && !isLogin(ad.url) && /\/living\//.test(ad.url), { url: ad.url, has: ad.hasSession })
  await ad.page.goto(APP + '/living/home', { waitUntil: 'networkidle' }); const homeText = await ad.page.locator('body').innerText()
  R.rec('SIGNED-IN CONTEXT: the top bar shows apartment A and the administrator role', /Synthetic Heights A/.test(homeText) && /Administrator|Admin/i.test(homeText), homeText.slice(0, 300))
  await ad.page.screenshot({ path: SHOTS + '/g2-01-admin-a-home.png' })

  // 3. refresh after expiry (browser reload)
  { const { before } = await expireCookie(ad.ctx); await ad.page.goto(APP + '/living/home', { waitUntil: 'networkidle' }); const s = await sessionOf(ad.ctx)
    R.rec('EXPIRED ACCESS TOKEN: the page reload refreshes the session (new refresh token, future expiry) and stays signed in', !isLogin(ad.page.url()) && s && s.refresh_token !== before && s.expires_at > Date.now() / 1000, { url: ad.page.url(), refreshed: s && s.refresh_token !== before }) }
  // 4. two tabs at once with an expired session
  { await expireCookie(ad.ctx); const p2 = await ad.ctx.newPage(); await Promise.all([ad.page.goto(APP + '/living/home', { waitUntil: 'domcontentloaded' }), p2.goto(APP + '/living/finance/payments', { waitUntil: 'domcontentloaded' })]); await sleep(1500)
    R.rec('TWO TABS: both pages stay signed in when the expired session is refreshed concurrently', !isLogin(ad.page.url()) && !isLogin(p2.url()), [ad.page.url(), p2.url()]); await p2.close()
    await ad.page.goto(APP + '/living/home', { waitUntil: 'domcontentloaded' }); R.rec('TWO TABS: the session still works afterwards', !isLogin(ad.page.url()), ad.page.url()) }
  // 5. forged token
  { const t = await accessToken(ad.ctx); const [h, pl, sig] = t.split('.'); const p = JSON.parse(Buffer.from(pl, 'base64url').toString()); p.sub = '74fb9114-a987-4c29-b310-ba2be4ab900f'
    const forged = [h, Buffer.from(JSON.stringify(p)).toString('base64url'), sig].join('.')
    const r = await fetch(APP + '/api/v1/living/finance/contexts', { headers: { authorization: 'Bearer ' + forged } }); R.rec('FORGED TOKEN (changed subject, original signature): the API answers 401', r.status === 401, r.status)
    const pr = await rest(forged).select('biz_v_my_contexts'); R.rec('FORGED TOKEN: PostgREST refuses it', pr.status === 401, pr.status)
    const good = await fetch(APP + '/api/v1/living/finance/contexts', { headers: { authorization: 'Bearer ' + t } }); R.rec('GENUINE ACCESS TOKEN as a Bearer header: the API accepts it (control)', good.status === 200, good.status) }
  // 6. CSRF: a cookie write without a same-site origin is refused
  { const r = await ad.ctx.request.fetch(APP + `/api/v1/living/finance/apartments/${A}/ops/receipt/issue-missing`, { method: 'POST', headers: { 'content-type': 'application/json' }, data: '{}', failOnStatusCode: false })
    R.rec('CSRF: a cookie-authenticated write with no Origin and no Sec-Fetch-Site is refused', r.status() === 403 || r.status() === 401, r.status())
    const r2 = await ad.ctx.request.fetch(APP + `/api/v1/living/finance/apartments/${A}/ops/receipt/issue-missing`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, data: '{}', failOnStatusCode: false })
    R.rec('CSRF: a cookie-authenticated write from another origin is refused', r2.status() === 403 || r2.status() === 401, r2.status()) }
  // 7. logout through the account menu, then the old session cannot come back
  { const old = await sessionOf(ad.ctx); const oldCookies = (await ad.ctx.cookies(APP)).filter(isSess)
    await ad.page.goto(APP + '/living/home', { waitUntil: 'networkidle' }); await ad.page.locator('summary[aria-label]').last().click(); await ad.page.getByRole('button', { name: /sign out/i }).click(); await sleep(2500)
    const after = (await ad.ctx.cookies(APP)).filter((c) => isSess(c) && c.value)
    R.rec('LOGOUT (account menu): the session cookie is cleared and the visitor leaves the signed-in pages', after.length === 0, { url: ad.page.url(), left: after.length })
    const ctx2 = await browser.newContext(); await ctx2.addCookies(oldCookies.map((c) => ({ name: c.name, value: c.value, url: APP }))); const p = await ctx2.newPage(); await p.goto(APP + '/living/home', { waitUntil: 'domcontentloaded' }); await sleep(800)
    // the access token may still be within its lifetime; the server checks it with Supabase (getUser), which refuses a signed-out session
    R.rec('LOGOUT: the earlier session cookie replayed in a fresh browser no longer opens Living', isLogin(p.url()), p.url())
    const { error: rerr } = await createAnon().auth.refreshSession({ refresh_token: old.refresh_token }); R.rec('LOGOUT: the old refresh token is refused by Supabase', !!rerr, rerr ? '' : 'refresh succeeded'); await ctx2.close(); await ad.ctx.close() }

  await sleep(4000)
  // 8. revoked session: an administrator signs the user out globally; the browser's session cannot be refreshed
  { const o2 = await signInBrowser(browser, 'living.owner.a2', { R }); R.rec('GENUINE SIGN-IN (resident, flat 102)', o2.hasSession && !isLogin(o2.url), o2.url)
    const t = await accessToken(o2.ctx); const { error } = await adm.auth.admin.signOut(t, 'global'); await expireCookie(o2.ctx); await o2.page.goto(APP + '/living/home', { waitUntil: 'domcontentloaded' }); await sleep(800)
    R.rec('REVOKED SESSION: after a global sign-out the browser is sent to sign in on its next page', !error && isLogin(o2.page.url()), { e: error && error.message, url: o2.page.url() }); await o2.ctx.close() }

  await sleep(4000)
  // 9. outsider (signed in, no Living membership)
  { const ch = await signInBrowser(browser, 'chess.adult', { R }); await ch.page.goto(APP + '/living/home', { waitUntil: 'networkidle' }); await sleep(600); const txt = await ch.page.locator('body').innerText()
    R.rec('OUTSIDER: a signed-in account with no Living membership sees no apartment data (sent to sign up or join)', !/Synthetic Heights A|Synthetic Court B/.test(txt) && /signup|join|start|login/.test(ch.page.url() + txt.toLowerCase()), { url: ch.page.url(), t: txt.slice(0, 200) })
    await ch.page.screenshot({ path: SHOTS + '/g2-02-outsider.png' })
    const api = L.api(ch.ctx); const c = await api.contexts(); R.rec('OUTSIDER: the contexts API lists no apartment', c.status === 200 && Array.isArray(c.data) && c.data.length === 0, c)
    const v = await api.view(A, 'bills'); R.rec('OUTSIDER: apartment A\'s bills view returns nothing or is refused', (v.status === 200 && Array.isArray(v.data) && v.data.length === 0) || v.status === 403, { s: v.status, n: v.data && v.data.length })
    const w = await api.op(A, 'receipt/issue-missing', {}); R.rec('OUTSIDER: a manager write on A is refused', !w.ok && (w.status === 403 || w.status === 401), w)
    await ch.ctx.close() }

  await sleep(4000)
  // 10. resident of A on manager pages
  { const o1 = await signInBrowser(browser, 'living.owner.a1', { R }); R.rec('GENUINE SIGN-IN (resident, flat 101)', o1.hasSession && !isLogin(o1.url), o1.url)
    for (const p of ['/living/finance/opening', '/living/finance/payments', '/living/finance/governance', '/living/finance/audit', '/living/finance/bank']) {
      await o1.page.goto(APP + p, { waitUntil: 'networkidle' }); await sleep(400); const txt = await o1.page.locator('body').innerText()
      R.rec(`RESIDENT on a manager page ${p}: no manager controls or other flats' records`, !/Record (a )?payment|Activate the apartment|Grant a role|Sign off|Flat 102|flat 103/i.test(txt), txt.slice(0, 300)) }
    await o1.page.screenshot({ path: SHOTS + '/g2-03-resident-manager-page.png' }); await o1.ctx.close() }

  await browser.close()
  console.log(`\nsign-ins this block: ${L.signInCount()}`)
  const f = R.save(); console.log(`${R.results.length - f}/${R.results.length} passed`); process.exit(f ? 1 : 0)
})().catch((e) => { console.error('CRASH', e.message); R.save(); process.exit(2) })
function createAnon() { return require(L.REPO + 'node_modules/@supabase/supabase-js').createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } }) }

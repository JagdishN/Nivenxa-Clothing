// Repository copy (CR-10, 18 Dec 2026) of tools/pgd1/pgd1-verify.cjs from the report folder; the report-folder original is kept until this copy is verified.
// PG-D1 verification on HOSTED STAGING, after the owner sets Email OTP length to 6 (staging dashboard). Synthetic living.*@nivenxa-staging.test accounts only.
//   PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose write -- node pgd1-verify.cjs [--length-only]
// No email is ever sent: the form's own "send code" request is answered locally, and the code comes from the Auth admin link generator (which sends
// nothing); the browser then performs Supabase's genuine verify step through the real Living form. Codes, tokens and cookies are never printed or written.
// --length-only: reports the length of the code staging issues today (one admin link generation, nothing else).
const L = require('../phaseg/lib.cjs')
const { APP, A, B } = L
const env = process.env
const R = L.recorder('pgd1-verify')
const { rec } = R
const { createClient } = require(L.REPO + 'node_modules/@supabase/supabase-js')
const pub = () => createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
const code = async (h) => { const { data, error } = await L.adm.auth.admin.generateLink({ type: 'magiclink', email: h + L.DOMAIN }); if (error) throw new Error('generateLink failed'); return data.properties.email_otp }

;(async () => {
  if (process.argv.includes('--length-only')) { const c = await code('living.owner.a1'); console.log('staging issues email codes of length ' + c.length); return }
  const browser = await L.launch()
  try {
    // 1. continuity: the synthetic accounts exist with the ids recorded before the setting change (b16 export)
    const ids0 = JSON.parse(process.env.PGD1_IDS || '{}')
    const list = (await L.adm.auth.admin.listUsers({ page: 1, perPage: 200 })).data.users
    const now = Object.fromEntries(list.filter((u) => u.email && u.email.endsWith(L.DOMAIN)).map((u) => [u.email, u.id]))
    rec('CONTINUITY: every synthetic account keeps its user id after the setting change', Object.keys(ids0).length > 0 && Object.entries(ids0).every(([e, id]) => now[e] === id), Object.entries(ids0).filter(([e, id]) => now[e] !== id))

    // 2. the code length now matches both applications (6)
    const c0 = await code('living.owner.a1')
    rec('LENGTH: staging now issues 6-digit email codes (both applications type exactly 6)', c0.length === 6, c0.length)

    // 3. genuine sign-in through the real form, for three roles
    for (const h of ['living.admin.a', 'living.treasurer.a', 'living.owner.a1']) {
      const s = await L.signInFormAttempt(browser, h, { R })
      rec(`SIGN-IN (${h}): the real Living form accepts the 6-digit code and the browser holds a session`, s.boxes === 6 && s.codeLength === 6 && s.verifyStatus === 200 && s.hasSession, { boxes: s.boxes, len: s.codeLength, verify: s.verifyStatus, alert: s.alert })
      if (h === 'living.owner.a1' && s.hasSession) {
        // 4. session refresh: the app's proxy refreshes the session; a fresh token is accepted by the database
        const tok1 = await L.accessToken(s.ctx)
        const cookies = await s.ctx.cookies(APP)
        const raw = cookies.filter((x) => x.name === L.COOKIE || x.name.startsWith(L.COOKIE + '.')) /* v2, 19 Dec: exact name or its numbered chunks; v1 also joined the separate -code-verifier cookie */.sort((a, b) => a.name.localeCompare(b.name)).map((x) => x.value).join('')
        const sess = JSON.parse(Buffer.from(decodeURIComponent(raw).replace(/^base64-/, ''), 'base64url').toString('utf8'))
        const cl = pub(); const { data: rf, error: rfe } = await cl.auth.refreshSession({ refresh_token: sess.refresh_token })
        rec('REFRESH: the session\'s refresh token yields a new access token', !rfe && rf.session && rf.session.access_token && rf.session.access_token !== tok1, rfe && rfe.message)
        const own = await L.rest(rf.session.access_token).select('living_v_flat_contacts', 'select=flat_id')
        rec('REFRESH: the refreshed session reads the resident\'s own flat only', own.status === 200 && Array.isArray(own.body) && own.body.length === 1, own.status)
        // 5. sign-out ends the session: the refresh token is revoked
        await cl.auth.setSession({ access_token: rf.session.access_token, refresh_token: rf.session.refresh_token })
        await cl.auth.signOut({ scope: 'global' })
        const { error: after } = await pub().auth.refreshSession({ refresh_token: rf.session.refresh_token })
        rec('SIGN-OUT: after signing out, the session can no longer be refreshed', !!after, after && after.message)
        const r = await s.page.goto(APP + '/living/home', { waitUntil: 'load', timeout: 120000 }).catch(() => null)
        await s.page.waitForTimeout(2000)
        rec('SIGN-OUT: the browser no longer reaches the resident\'s pages (sent to sign-in)', /auth=|\/living\/?$|sign/i.test(s.page.url()) || !(await L.accessToken(s.ctx)), s.page.url())
      }
      await s.ctx.close()
    }

    // 6. invalid and superseded codes are refused (no email sent)
    const ctx = await browser.newContext(); const page = await ctx.newPage()
    await ctx.route('**/auth/v1/otp**', (route) => route.request().method() === 'POST' ? route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }) : route.continue())
    await page.goto(APP + '/living?auth=login', { waitUntil: 'domcontentloaded', timeout: 120000 })
    await page.locator('#living-otp-email').fill('living.owner.a2' + L.DOMAIN); await page.locator('#living-otp-email').press('Enter')
    await page.locator('#living-otp-label').waitFor({ timeout: 30000 })
    const old = await code('living.owner.a2'); await code('living.owner.a2') // a newer code replaces the first
    const bad = String((Number(old) + 1) % 1e6).padStart(6, '0')
    for (const [label, val] of [['an invalid code', bad], ['a superseded (no longer valid) code', old]]) {
      const v = page.waitForResponse((r) => /\/auth\/v1\/verify/.test(r.url()), { timeout: 30000 }).catch(() => null)
      await page.locator('input[autocomplete="one-time-code"]').first().click(); await page.keyboard.press('Control+A'); await page.keyboard.type(val, { delay: 20 })
      const vr = await v; await page.waitForTimeout(1500)
      const all = await ctx.cookies(APP)
      const has = all.some((c) => (c.name === L.COOKIE || c.name.startsWith(L.COOKIE + '.')) && c.value) // v3: v1/v2 also counted the separate -code-verifier cookie
      rec(`REFUSED: ${label} gives no session`, vr && vr.status() >= 400 && !has, { verify: vr && vr.status(), sessionCookie: has, cookieNames: all.map((c) => c.name) })
    }
    await ctx.close()

    // 8. revoked membership: living.auditor.a (revoked in A) signs in but sees nothing of A
    const rv = await L.signInBrowser(browser, 'living.auditor.a', { R }); const tk = await L.accessToken(rv.ctx)
    const m = await L.rest(tk).select('biz_expenses', `select=id&apartment_id=eq.${A}`)
    const f = await L.rest(tk).select('living_v_flat_contacts', 'select=flat_id')
    rec('REVOKED: a revoked member reads no expense and no flat of the apartment', (Array.isArray(m.body) ? m.body.length : 0) === 0 && (Array.isArray(f.body) ? f.body.length : 0) === 0, { m: m.status, f: f.status })
    await rv.ctx.close()
    // 7. (v3: moved last) rate limit: it deliberately exhausts Supabase's verification limit, so nothing that signs in may run after it
    //    (no email is sent: only wrong codes are tried against a code that exists)
    const cl = pub(); let limited = null
    for (let i = 0; i < 40 && !limited; i++) { const { error } = await cl.auth.verifyOtp({ email: 'living.owner.a2' + L.DOMAIN, token: String(100000 + i), type: 'email' }); if (error && (error.status === 429 || /rate|too many/i.test(error.message))) limited = i + 1 }
    rec('RATE LIMIT: repeated wrong codes are throttled by Supabase Auth', !!limited, limited)

  } catch (e) { rec('UNEXPECTED ERROR', false, e.stack) } finally {
    await browser.close(); R.save(); console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`)
  }
})()

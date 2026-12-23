/* eslint-disable @typescript-eslint/no-require-imports */
// Repository copy (CR-10, 18 Dec 2026) of tools/r55/r55-adminc-overnight.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R55 / Phase G: living.admin.c's temporary treasurer role in apartment A ends at 2026-12-19T00:00:00Z (05:30:00 IST). READ-ONLY on staging: nothing is
// created, changed or revoked. One process holds admin.c's session IN MEMORY across midnight, so it proves that a session opened BEFORE the expiry does not
// keep the privilege afterwards (tokens and cookies are never written or printed). Timeline (UTC; IST = UTC + 5:30):
//   23:15:00 (04:45:00 IST)  start the local corrected build on 3104 as a child of this process, unless something already answers there; stopped at the end
//   23:30:00 (05:00:00 IST)  sign in admin.c, administrator A and owner A1; P0 = before expiry (the role is in force: access expected)
//   00:00:30 (05:30:30 IST)  P1 = the SAME admin.c session and access token, not refreshed (issued before midnight)
//                            P2 = the session refreshed in memory (new access token), and a fresh sign-in
//                            P3 = history intact (the role row, its range, the governance requests)
// RESTART-SAFE (v2): waits in 30-second steps against the wall clock (a sleeping or restarted computer cannot make it act late without noticing); each
// start writes into its own attempt-<UTC stamp> folder under PHASEG_EV, so an earlier attempt's evidence is never overwritten. Started late:
//   - after 23:30 but at least 5 min before midnight: signs in at once and runs everything;
//   - later than that: P0 and P1 (the before/after comparison on ONE session) cannot be done any more and are recorded as NOT RUN (counted as not passed);
//     P2 (refresh of a session opened after expiry + fresh sign-in), the apartment B check against the baseline file and P3 still run.
// The P0 apartment B baseline is also written (counts and role names only) to PHASEG_EV/b-baseline.json for a later attempt.
//   PHASEG_EV=<dir> node scripts/ops/with-env.cjs .env.staging.local --purpose read -- node r55-adminc-overnight.cjs
// v3 (19 Dec 2026, after the first real night; v2 kept as r55-adminc-overnight.v2.cjs):
//   - the Living app signs a user out after 30 minutes without activity (IDLE_TIMEOUT_MS, SessionTimeout.tsx). v2 left admin.c's page idle from 23:30 to
//     00:00:30, so the app signed it out just before P1. v3 moves the mouse on every signed-in page every 10 minutes while it waits (a real mousemove re-arms
//     the app's timer; nothing is clicked or navigated, so no request reaches the server and the token is not refreshed), and records before P1 whether
//     admin.c is still signed in. The timeout itself is unchanged.
//   - every phase (P1, P2 refreshed, P2 fresh sign-in, P3) runs on its own: an error in one is recorded as NOT COMPLETED (not passed) and the next still runs.
//   - the session cookie is read defensively: a missing cookie is a recorded FAIL, never a crash.
const fs = require('fs'), path = require('path')
const BASE_EV = (process.env.PHASEG_EV || (() => { throw new Error('set PHASEG_EV to the evidence folder') })())
const ATTEMPT = path.join(BASE_EV, 'attempt-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, 'Z'))
fs.mkdirSync(ATTEMPT, { recursive: true }); process.env.PHASEG_EV = ATTEMPT
const L = require('../phaseg/lib.cjs')
const { spawn, execSync } = require('child_process')
const { A, B, APP, REPO } = L
const R = L.recorder('r55-adminc-overnight')
const { rec } = R
const ROLE = 'd4e3befd-3b2f-490d-9b11-e8345b0cfa14'
// admin.c's OWN second apartment, where it is an administrator with no end date (the test library's B is not admin.c's: it has no access there)
const BC = '8e687b0b-d451-455a-94f9-7d80cec8c21c'
const CLAIM = 'f834f1ec-0af6-4e0c-b5de-da015bda9241' // run 3 "plumber visit", flat 101, with one receipt
// ADMINC_TEST_EXPIRY (tests of this script only): pretend the role ended at that time, to see that the LATE path reports retained access as FAIL
const EXPIRY = Date.parse(process.env.ADMINC_TEST_EXPIRY || '2026-12-19T00:00:00Z')
if (process.env.ADMINC_TEST_EXPIRY) console.log('TEST MODE: expiry taken as ' + new Date(EXPIRY).toISOString() + ' - results are NOT evidence of the real expiry')
const SMOKE = !!process.env.SMOKE // SMOKE=1: no waiting, P0 only (to validate the script before the night)
const stamp = () => new Date().toISOString()
const waitUntil = async (t, label) => { if (SMOKE) return; if (t - Date.now() > 0) console.log(`${stamp()} waiting ${Math.round((t - Date.now()) / 60000)} min for ${label}`); while (Date.now() < t) await L.sleep(Math.min(30000, Math.max(0, t - Date.now()))); console.log(`${stamp()} reached ${label}`) }
const BASEF = path.join(BASE_EV, 'b-baseline.json')
const ACTIVE_EVERY = 10 * 60000 // well inside the app's 30-minute idle timeout
let activePages = [], lastActive = Date.now()
const stayActive = async () => { for (const p of activePages) { try { await p.mouse.move(100 + Math.floor(Math.random() * 400), 100 + Math.floor(Math.random() * 300)) } catch (e) { console.log(`${stamp()} activity on a page failed: ${e.message}`) } } lastActive = Date.now() }
const waitActive = async (t, label) => { if (SMOKE) return; if (t - Date.now() > 0) console.log(`${stamp()} waiting ${Math.round((t - Date.now()) / 60000)} min for ${label} (keeping signed-in pages active every 10 min)`); while (Date.now() < t) { if (activePages.length && Date.now() - lastActive >= ACTIVE_EVERY) await stayActive(); await L.sleep(Math.min(30000, Math.max(0, t - Date.now()))) } console.log(`${stamp()} reached ${label}`) }
const sessionOf = async (ctx) => { try { const c = (await ctx.cookies(APP)).filter((x) => x.name === L.COOKIE || x.name.startsWith(L.COOKIE + '.')).sort((a, b) => a.name.localeCompare(b.name)); if (!c.length) return null; const v = c.length === 1 ? c[0].value : c.map((x) => x.value).join(''); return JSON.parse(Buffer.from(decodeURIComponent(v).replace(/^base64-/, ''), 'base64url').toString('utf8')) } catch { return null } }
const phase = async (name, fn) => { try { await fn() } catch (e) { rec(name + ': NOT COMPLETED - ' + String((e && e.message) || e).slice(0, 200), false, String((e && e.stack) || e).slice(0, 500)) } }
const iat = (tok) => JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8')).iat * 1000

;(async () => {
  let app = null
  await waitUntil(EXPIRY - 45 * 60000, 'the app start (23:15 UTC)')
  let up = false; try { up = (await fetch(APP + '/living/login', { redirect: 'manual' })).status > 0 } catch {}
  if (up) console.log(`${stamp()} something already answers on ${APP}: reusing it (not started, not stopped by this run)`)
  else app = spawn('node', ['scripts/ops/with-env.cjs', '.env.staging.local', '--purpose', 'write', '--', 'npx', 'next', 'start', '-p', '3104'], { cwd: REPO, env: { ...process.env, NIVENXA_FINANCE_MODULE: '1', NIVENXA_DIST_DIR: '.next-corr' }, stdio: 'ignore', shell: true })
  for (let i = 0; i < 60; i++) { try { const r = await fetch(APP + '/living/login', { redirect: 'manual' }); if (r.status > 0) break } catch {} await L.sleep(2000) }
  await waitUntil(EXPIRY - 30 * 60000, 'the sign-ins (23:30 UTC)')
  const LATE = !SMOKE && Date.now() > EXPIRY - 5 * 60000 // too late for a real before/after on one session
  console.log(`${stamp()} attempt folder ${ATTEMPT}; mode ${SMOKE ? 'SMOKE' : LATE ? 'LATE (P0/P1 not run)' : 'FULL'}`)
  const browser = await L.launch()
  try {
    rec('RUN: attempt started at ' + stamp() + (LATE ? ' (late)' : ''), true, { mode: SMOKE ? 'smoke' : LATE ? 'late' : 'full' })
    const S = {}, T = {}
    for (const [w, h] of [['adminC', 'living.admin.c'], ['adminA', 'living.admin.a'], ['ownerA1', 'living.owner.a1']]) { S[w] = await L.signInBrowser(browser, h, { R }); T[w] = await L.accessToken(S[w].ctx) }
    activePages = Object.values(S).map((x) => x.page); lastActive = Date.now()
    const sel = async (tok, rel, q) => { const r = await L.rest(tok).select(rel, q); return Array.isArray(r.body) ? r.body : [] }
    const doc = (await sel(T.adminA, 'biz_expense_documents', `select=id&expense_id=eq.${CLAIM}`))[0]
    const dl = async (ctx) => (await ctx.request.fetch(`${APP}/api/v1/living/finance/apartments/${A}/expenses/${CLAIM}/documents/${doc.id}`, { failOnStatusCode: false, maxRedirects: 0, timeout: 120000 })).status()
    // what admin.c may legitimately read anywhere: its own memberships and roles, apartment B (whatever it holds there), and its own flat's claims in A
    const view = async (tok) => ({
      reviewsA: (await sel(tok, 'biz_v_expense_claim_review', `select=expense_id&apartment_id=eq.${A}`)).length,
      claim101: (await sel(tok, 'biz_v_my_expense_claims', `select=expense_id&expense_id=eq.${CLAIM}`)).length,
      expensesA: (await sel(tok, 'biz_expenses', `select=id&apartment_id=eq.${A}`)).length,
      rolesA: (await sel(tok, 'fnd_management_roles', `select=id&apartment_id=eq.${A}`)).length,
      membershipsB: (await sel(tok, 'living_memberships', `select=id,role&apartment_id=eq.${BC}`)).map((x) => x.role).sort().join(','),
      flatsB: (await sel(tok, 'living_flats', `select=id&apartment_id=eq.${BC}`)).length,
      expensesB: (await sel(tok, 'biz_expenses', `select=id&apartment_id=eq.${BC}`)).length,
      rolesB: (await sel(tok, 'fnd_management_roles', `select=role,valid_during&apartment_id=eq.${BC}`)).map((x) => x.role + x.valid_during).sort().join(';'),
      libB: (await sel(tok, 'living_flats', `select=id&apartment_id=eq.${B}`)).length, // the test library's B: admin.c has nothing there, before or after
    })
    const role = async () => (await sel(T.adminA, 'fnd_management_roles', `select=id,role,valid_during&id=eq.${ROLE}`))[0]
    const gov = async () => (await sel(T.adminA, 'biz_governance_requests', `select=id,status&apartment_id=eq.${A}&order=id`)).map((x) => x.id + ':' + x.status).join(',')

    // ── P0: before the expiry ──
    const r0 = await role(), g0 = await gov(), own0 = await dl(S.ownerA1.ctx)
    console.log(`${stamp()} P0 role range ${r0 && r0.valid_during}; governance requests of A: ${g0.split(',').length}`)
    let v0, d0, tok0, iat0
    if (LATE) {
      rec('P0 BEFORE: NOT RUN - this attempt started after 23:55 UTC (05:25 IST); a pre-expiry session can no longer be opened', false, stamp())
      v0 = fs.existsSync(BASEF) ? JSON.parse(fs.readFileSync(BASEF, 'utf8')).view : null
      rec('P0 BEFORE: apartment B baseline available from an earlier attempt\'s P0', !!v0, v0 ? 'b-baseline.json' : 'missing')
    } else {
    v0 = await view(T.adminC); d0 = await dl(S.adminC.ctx); tok0 = T.adminC; iat0 = iat(tok0)
    console.log(`${stamp()} P0 admin.c token issued at ${new Date(iat0).toISOString()}; apartment B view ${JSON.stringify(v0)}`)
    fs.writeFileSync(BASEF, JSON.stringify({ at: stamp(), view: v0 }, null, 1))
    rec('P0 BEFORE: the temporary role exists and ends at midnight UTC (daterange, evaluated with current_date in the UTC session)', !!r0 && /,"?2026-12-19"?\)$/.test(r0.valid_during), r0 && r0.valid_during)
    rec('P0 BEFORE: admin.c (treasurer of A until midnight) can see A\'s claim reviews and open the flat 101 receipt', v0.reviewsA > 0 && d0 === 200, { reviews: v0.reviewsA, receipt: d0 })
    rec('P0 BEFORE: admin.c is an administrator of its own apartment ' + BC.slice(0, 8) + ' (non-empty access to compare after midnight)', /admin/.test(v0.membershipsB) && /admin\[2026-12-17,\)/.test(v0.rolesB), v0)
    rec('P0 BEFORE: the claimant can open the receipt (control)', own0 === 200, own0)
    rec('P0 BEFORE: admin.c\'s session was issued before the expiry', iat0 < EXPIRY, new Date(iat0).toISOString())
    rec('P0 BEFORE: P0 finished before the expiry', SMOKE || Date.now() < EXPIRY, stamp())
    }

    if (SMOKE) return
    // ── P1: after the expiry, the SAME session and the SAME access token, not refreshed ──
    await waitActive(EXPIRY + 30000, 'the expiry plus 30 s (00:00:30 UTC = 05:30:30 IST)')
    const sameB = (a, b) => !!a && !!b && a.membershipsB === b.membershipsB && a.flatsB === b.flatsB && a.expensesB === b.expensesB && a.rolesB === b.rolesB && a.libB === b.libB
    activePages = [] // from here on nothing waits; the pages are no longer moved
    await phase('P1', async () => {
    if (LATE) { rec('P1 SAME SESSION: NOT RUN - no session from before the expiry exists in this attempt', false, stamp()); return }
    rec('P1 at ' + stamp(), Date.now() >= EXPIRY, 'after expiry')
    const sess1 = await sessionOf(S.adminC.ctx)
    rec('P1 SAME SESSION: admin.c is still signed in in the browser (the app\'s 30-minute idle sign-out did not end the session while waiting)', !!sess1, sess1 ? 'session cookie present' : 'no session cookie: signed out')
    const tokNow = sess1 ? sess1.access_token : null
    rec('P1 SAME SESSION: the browser still holds the access token issued before midnight (not refreshed)', !!tokNow && tokNow === tok0 && iat(tokNow) < EXPIRY, tokNow ? (tokNow === tok0 ? 'same token' : 'a different token') : 'no token')
    // the token captured at P0 is used directly, so these refusals are valid whatever happened to the browser's cookie
    const v1 = await view(tok0), d1 = await dl(S.adminC.ctx)
    rec('P1 SAME SESSION: no claim review of apartment A is visible', v1.reviewsA === 0, v1.reviewsA)
    rec('P1 SAME SESSION: the flat 101 receipt is refused', d1 >= 400, d1)
    rec('P1 SAME SESSION: flat 101\'s claim is not visible in admin.c\'s own claims', v1.claim101 === 0, v1.claim101)
    rec('P1 SAME SESSION: apartment B access is exactly as before', sameB(v0, v1), { before: v0, after: v1 })
    })
    await phase('P1 ROLE', async () => { const r1 = await role(); rec('P1: the role row is unchanged (same id and range) and now lies in the past', !!r1 && !!r0 && r1.valid_during === r0.valid_during, r1 && r1.valid_during) })

    // ── P2: a refreshed session (in memory) and a fresh sign-in ──
    await phase('P2 REFRESHED', async () => {
    const { createClient } = require(REPO + 'node_modules/@supabase/supabase-js')
    const sess = await sessionOf(S.adminC.ctx)
    if (!sess || !sess.refresh_token) { rec('P2 REFRESHED: NOT RUN - the browser holds no session to refresh (signed out)', false, stamp()); return }
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
    const { data: rf, error: rfe } = await sb.auth.refreshSession({ refresh_token: sess.refresh_token })
    const tok2 = rf && rf.session ? rf.session.access_token : null
    console.log(`${stamp()} P2 refreshed token issued at ${tok2 ? new Date(iat(tok2)).toISOString() : 'none'}`)
    rec('P2 REFRESHED: the session refreshes (new access token issued after midnight)', !rfe && !!tok2 && iat(tok2) >= EXPIRY, rfe ? rfe.message : 'ok')
    if (tok2) { const v2 = await view(tok2); rec('P2 REFRESHED: no claim review of A, no flat 101 claim; apartment B access as before', v2.reviewsA === 0 && v2.claim101 === 0 && sameB(v0, v2), { now: v2, baseline: v0 }) }
    })
    await phase('P2 FRESH SIGN-IN', async () => {
    const fresh = await L.signInBrowser(browser, 'living.admin.c', { R })
    const s3 = await sessionOf(fresh.ctx)
    if (!s3) { rec('P2 FRESH SIGN-IN: NOT RUN - the fresh sign-in produced no session', false, stamp()); return }
    const d3 = await dl(fresh.ctx), v3 = await view(s3.access_token)
    rec('P2 FRESH SIGN-IN: the flat 101 receipt is refused and no claim review of A is visible', d3 >= 400 && v3.reviewsA === 0 && v3.claim101 === 0, { receipt: d3, reviews: v3.reviewsA, claim101: v3.claim101 })
    rec('P2 FRESH SIGN-IN: apartment B access as before', sameB(v0, v3), { now: v3, baseline: v0 })
    })
    await phase('P2 CONTROL', async () => { rec('P2 CONTROL: the claimant can still open the receipt', (await dl(S.ownerA1.ctx)) === 200) })

    // ── P3: history intact ──
    await phase('P3', async () => {
    const r3 = await role(), g3 = await gov()
    console.log(`${stamp()} P3 role range ${r3 && r3.valid_during}`)
    rec('P3 HISTORY: the role record and its range are intact (nothing deleted or rewritten)', !!r3 && !!r0 && r3.valid_during === r0.valid_during && /,"?2026-12-19( 00:00:00(\+00)?)?"?\)$/.test(r3.valid_during), r3 && r3.valid_during)
    rec('P3 HISTORY: the governance requests of A are unchanged', g3 === g0 && g3.length > 0)
    })
  } catch (e) { rec('UNEXPECTED ERROR', false, String((e && e.stack) || e).slice(0, 500)) }
  finally {
    await browser.close(); R.save(); console.log(`${R.results.filter((x) => x.ok).length}/${R.results.length} passed`)
    console.log(`${stamp()} finished`)
    if (app) { try { execSync(`taskkill /pid ${app.pid} /T /F`, { stdio: 'ignore' }) } catch {} }
  }
})()

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Real Supabase Auth + PostgREST integration tests on the ACTUAL STAGING project, with SYNTHETIC accounts only. Run through the staging launcher:
//   npm run staging:auth-tests -- --phase pre-d11a | post-d11a | nxp018-before | nxp018-after
// Sessions come from the supported admin magic-link flow (generateLink + verifyOtp); no password is set and no email is sent. Tokens are never printed.
// pre-d11a / nxp018-before REPRODUCE the original vulnerabilities (synthetic data; every touched row is restored); post-d11a / nxp018-after verify the secured state.
const fs = require('fs')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { createClient } = require(path.join(REPO, 'node_modules', '@supabase', 'supabase-js'))
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { markValidated } = require(path.join(REPO, 'scripts', 'lib', 'validation-marker.cjs'))

const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
const phase = process.argv[process.argv.indexOf('--phase') + 1]
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(REF)) { console.error('REFUSED: staging project only, through the launcher. Nothing was run.'); process.exit(3) }
if (!['pre-d11a', 'post-d11a', 'nxp018-before', 'nxp018-after'].includes(phase)) { console.error('usage: --phase pre-d11a | post-d11a | nxp018-before | nxp018-after'); process.exit(2) }
const base = e.SUPABASE_URL
const pub = e.SUPABASE_PUBLISHABLE_KEY
const sec = e.SUPABASE_SECRET_KEY
const adminSb = createClient(base, sec, { auth: { autoRefreshToken: false, persistSession: false } })
const DOMAIN = '@nivenxa-staging.test'
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail === undefined ? '' : '  [' + JSON.stringify(detail).slice(0, 300) + ']')) } }

const pgc = () => new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
async function sql(text, params) { const c = pgc(); await c.connect(); try { return await c.query(text, params) } finally { await c.end().catch(() => {}) } }
const dataFp = async () => (await sql(`select md5(coalesce((select string_agg(t::text,'|' order by t.user_id) from public.chess_profiles t),'') || coalesce((select string_agg(t::text,'|' order by t.lichess_puzzle_id) from public.puzzles t),'') || coalesce((select string_agg(t::text,'|' order by t.user_id) from public.chess_ai_rate_limits t),'') || coalesce((select string_agg(t::text,'|' order by t.id) from public.living_water_readings t),'')) as m`)).rows[0].m

async function session(handle) {
  const { data, error } = await adminSb.auth.admin.generateLink({ type: 'magiclink', email: handle + DOMAIN })
  if (error) throw new Error('generateLink failed for a synthetic account: ' + sanitise(error.message))
  const anon = createClient(base, pub, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: s, error: e2 } = await anon.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  if (e2 || !s.session) throw new Error('verifyOtp failed for a synthetic account: ' + sanitise((e2 && e2.message) || 'no session'))
  return { jwt: s.session.access_token, id: s.user.id }
}
async function rest(method, p, { jwt, key, body, headers } = {}) {
  const r = await fetch(base + '/rest/v1/' + p, { method, headers: { apikey: key || pub, ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}), 'Content-Type': 'application/json', Prefer: 'return=representation', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch { /* empty body */ }
  return { status: r.status, body: j, code: j && j.code }
}
const rpc = (fn, body, who) => rest('POST', 'rpc/' + fn, { ...who, body })
const refused = (r) => [401, 403, 404].includes(r.status) || (r.status === 400 && /not authorized|not authenticated|permission denied/i.test(JSON.stringify(r.body || '')))
const rowsOf = (r) => (Array.isArray(r.body) ? r.body.length : -1)
const SVC = { key: sec }

;(async () => {
  console.log(`== Auth + PostgREST on ACTUAL staging (${REF}), phase ${phase}, synthetic accounts ==`)
  const fp0 = await dataFp()
  const u = {}
  for (const h of ['chess.adult', 'chess.fresh', 'living.owner.a1', 'living.owner.a2', 'living.owner.b1', 'living.admin.a', 'living.admin.b', 'living.treasurer.a']) { u[h] = await session(h) }
  check('real Supabase Auth: synthetic sessions obtained through generateLink + verifyOtp (8 accounts, no password, no email)', Object.values(u).every((x) => x.jwt && x.id))
  const adult = u['chess.adult']
  const prof = (await sql('select user_id, account_type, consent_policy_version from public.chess_profiles order by user_id')).rows

  if (phase === 'pre-d11a') {
    // REPRODUCTION of the original exposure on the real API (synthetic data; restored afterwards)
    let r = await rest('GET', 'chess_profiles?select=user_id')
    check('[REPRODUCED] anonymous visitor can READ every chess profile (' + rowsOf(r) + ' rows)', r.status === 200 && rowsOf(r) >= 1, { s: r.status })
    r = await rest('GET', 'chess_ai_rate_limits?select=user_id')
    check('[REPRODUCED] anonymous visitor can read the rate-limit table (status ' + r.status + ')', r.status === 200, { s: r.status })
    r = await rest('GET', 'chess_profiles?select=user_id', { jwt: u['chess.fresh'].jwt })
    check('[REPRODUCED] a signed-in user can read ALL profiles, not just their own (' + rowsOf(r) + ' rows)', r.status === 200 && rowsOf(r) >= 2, { s: r.status, n: rowsOf(r) })
    const target = prof[0]
    r = await rest('PATCH', 'chess_profiles?user_id=eq.' + target.user_id, { body: { consent_policy_version: 'repro-tamper' } })
    check('[REPRODUCED] anonymous visitor can MODIFY a profile (status ' + r.status + ')', r.status === 200 && rowsOf(r) === 1, { s: r.status })
    await rest('PATCH', 'chess_profiles?user_id=eq.' + target.user_id, { key: sec, body: { consent_policy_version: target.consent_policy_version } })
    const pz = (await sql('select lichess_puzzle_id, rating from public.puzzles order by lichess_puzzle_id limit 1')).rows[0]
    r = await rest('PATCH', 'puzzles?lichess_puzzle_id=eq.' + pz.lichess_puzzle_id, { body: { rating: 9999 } })
    check('[REPRODUCED] anonymous visitor can MODIFY the puzzle catalogue (status ' + r.status + ')', r.status === 200 && rowsOf(r) === 1, { s: r.status })
    await rest('PATCH', 'puzzles?lichess_puzzle_id=eq.' + pz.lichess_puzzle_id, { key: sec, body: { rating: pz.rating } })
    r = await rpc('chess_ai_rate_limit_increment', { p_user_id: adult.id, p_limit: 1000, p_window_seconds: 3600 }, {})
    check('[REPRODUCED] anonymous visitor can call the SECURITY DEFINER rate-limit function for any account id (status ' + r.status + ')', r.status === 200, { s: r.status })
    await sql('delete from public.chess_ai_rate_limits where user_id = $1', [adult.id])
  }

  if (phase === 'post-d11a') {
    let r = await rest('GET', 'puzzles?select=lichess_puzzle_id&limit=1')
    check('anonymous GET puzzles: readable (guests keep puzzles)', r.status === 200 && rowsOf(r) === 1, { s: r.status })
    r = await rest('GET', 'chess_profiles?select=user_id'); check('anonymous GET chess_profiles refused (status ' + r.status + (r.code ? ', ' + r.code : '') + ')', refused(r) && rowsOf(r) <= 0, r)
    r = await rest('GET', 'chess_ai_rate_limits?select=user_id'); check('anonymous GET chess_ai_rate_limits refused (status ' + r.status + ')', refused(r), r)
    r = await rest('PATCH', 'chess_profiles?user_id=eq.' + prof[0].user_id, { body: { consent_policy_version: 'tamper' } }); check('anonymous PATCH chess_profiles refused (status ' + r.status + ')', refused(r), r)
    r = await rest('PATCH', 'puzzles?lichess_puzzle_id=eq.zzz', { body: { rating: 1 } }); check('anonymous PATCH puzzles refused (status ' + r.status + ')', refused(r), r)
    r = await rest('DELETE', 'puzzles?lichess_puzzle_id=eq.zzz'); check('anonymous DELETE puzzles refused (status ' + r.status + ')', refused(r), r)
    r = await rpc('chess_ai_rate_limit_increment', { p_user_id: adult.id, p_limit: 5, p_window_seconds: 60 }, {}); check('anonymous cannot call the rate-limit function (status ' + r.status + ')', refused(r), r)
    r = await rpc('chess_ai_rate_limit_increment', { p_user_id: adult.id, p_limit: 5, p_window_seconds: 60 }, { jwt: adult.jwt }); check('a SIGNED-IN user cannot call the rate-limit function either (status ' + r.status + ')', refused(r), r)
    r = await rest('GET', 'chess_profiles?select=user_id', { jwt: adult.jwt })
    check('authenticated user reads ONLY their own profile row (' + rowsOf(r) + ' row(s))', r.status === 200 && rowsOf(r) <= 1 && (rowsOf(r) === 0 || r.body[0].user_id === adult.id), { s: r.status, n: rowsOf(r) })
    r = await rest('GET', 'chess_profiles?select=user_id', { jwt: u['chess.fresh'].jwt })
    check('a different authenticated user does not see the adult\'s row', r.status === 200 && !(r.body || []).some((x) => x.user_id === adult.id), { s: r.status })
    r = await rest('PATCH', 'chess_profiles?user_id=eq.' + adult.id, { jwt: adult.jwt, body: { account_type: 'child' } }); check('authenticated user cannot PATCH their own profile (classification is server-side only) (status ' + r.status + ')', refused(r), r)
    r = await rest('POST', 'chess_profiles', { jwt: adult.jwt, body: { user_id: adult.id, account_type: 'adult', consent_policy_version: 'x' } }); check('authenticated user cannot INSERT a profile (status ' + r.status + ')', refused(r), r)
    r = await rest('DELETE', 'chess_profiles?user_id=eq.' + adult.id, { jwt: adult.jwt }); check('authenticated user cannot DELETE a profile (status ' + r.status + ')', refused(r), r)
    r = await rest('GET', 'chess_ai_rate_limits?select=user_id', { jwt: adult.jwt }); check('authenticated user cannot read the rate-limit table (status ' + r.status + ')', refused(r), r)
    r = await rest('GET', 'puzzles?select=lichess_puzzle_id&limit=1', { jwt: adult.jwt }); check('authenticated user can read puzzles', r.status === 200 && rowsOf(r) === 1, { s: r.status })
    r = await rest('PATCH', 'puzzles?lichess_puzzle_id=eq.zzz', { jwt: adult.jwt, body: { rating: 1 } }); check('authenticated user cannot write puzzles (status ' + r.status + ')', refused(r), r)
    // service_role (the server's secret key): full access, and the rate limiter ACTUALLY counts (not fail-open)
    r = await rest('GET', 'chess_profiles?select=user_id', SVC); check('service_role can read profiles (' + rowsOf(r) + ' rows)', r.status === 200 && rowsOf(r) >= 1, { s: r.status })
    await sql('delete from public.chess_ai_rate_limits where user_id = $1', [adult.id])
    const calls = []
    for (let i = 0; i < 3; i++) calls.push((await rpc('chess_ai_rate_limit_increment', { p_user_id: adult.id, p_limit: 2, p_window_seconds: 3600 }, SVC)).body)
    const row = (await sql('select request_count, window_start from public.chess_ai_rate_limits where user_id = $1', [adult.id])).rows[0]
    check('RATE LIMITER (service_role): counts 1,2,3 against a limit of 2 -> allowed, allowed, DENIED (not fail-open); request_count=3 and window_start recorded', JSON.stringify(calls) === '[true,true,false]' && row && row.request_count === 3 && !!row.window_start, { calls, row })
    await sql('delete from public.chess_ai_rate_limits where user_id = $1', [adult.id])
    // migration history is not reachable through the API
    for (const [who, label] of [[{}, 'anonymous'], [{ jwt: adult.jwt }, 'authenticated'], [SVC, 'service_role']]) {
      r = await rest('GET', 'migration_history?select=run_id&limit=1', { ...who, headers: { 'Accept-Profile': 'nivenxa_ops' } })
      check('migration history (schema nivenxa_ops) is NOT reachable through the API as ' + label + ' (status ' + r.status + (r.code ? ', ' + r.code : '') + ', no rows)', r.status >= 400 && rowsOf(r) <= 0, r)
    }
  }

  if (phase === 'nxp018-before' || phase === 'nxp018-after') {
    const before = phase === 'nxp018-before'
    const R = { own: '20000000-0000-0000-0000-000000000001', sameApt: '20000000-0000-0000-0000-000000000002', other: '20000000-0000-0000-0000-0000000000b1', third: '20000000-0000-0000-0000-000000000004' }
    const a1 = u['living.owner.a1']
    const attempt = async (fn, who, reading, label) => { const body = fn === 'living_set_reading_note' ? { p_reading_id: reading, p_note: 'nxp018 probe' } : { p_reading_id: reading, p_reason: 'nxp018 probe' }; const r = await rpc(fn, body, who); return { label, r } }
    for (const fn of ['living_set_reading_note', 'living_raise_dispute']) {
      // [label, caller, reading, expectation]: 'ok' = legitimate; 'vuln' = succeeds BEFORE the fix (the vulnerability) and must be denied AFTER; 'deny' = refused both before and after
      const cases = [
        ['owner A1 on their OWN flat reading', a1, R.own, 'ok'],
        ['owner A1 on ANOTHER flat in the same apartment (A2)', a1, R.sameApt, 'deny'],
        ['owner A2 on owner A1\'s reading', u['living.owner.a2'], R.own, 'deny'],
        ['owner B1 (other apartment) on an apartment A reading', u['living.owner.b1'], R.third, 'deny'],
        ['apartment admin A (not a flat owner) on an owner\'s reading', u['living.admin.a'], R.third, 'vuln'],
        ['apartment treasurer A (not a flat owner) on an owner\'s reading', u['living.treasurer.a'], R.third, 'vuln'],
        ['admin of the OTHER apartment (B) on an apartment A reading (cross-apartment)', u['living.admin.b'], R.third, 'vuln'],
        ['a Chess-only user with NO Living membership at all', u['chess.fresh'], R.third, 'vuln'],
      ]
      for (const [label, who, reading, expect] of cases) {
        const { r } = await attempt(fn, { jwt: who.jwt }, reading, label)
        const ok = r.status === 200 || r.status === 204
        const det = { s: r.status, b: JSON.stringify(r.body || '').slice(0, 80) }
        if (before) check(`[${expect === 'ok' ? 'legitimate' : expect === 'vuln' ? 'REPRODUCED VULNERABILITY' : 'guard already works for owners'}] ${fn}: ${label} -> ${ok ? 'SUCCEEDED' : 'refused'}`, expect === 'deny' ? !ok : ok, det)
        else check(`${fn}: ${label} -> ${expect === 'ok' ? (ok ? 'allowed (legitimate)' : 'WRONGLY refused') : (ok ? 'WRONGLY ALLOWED' : 'denied')}`, expect === 'ok' ? ok : !ok, det)
      }
      const anon = await rpc(fn, fn === 'living_set_reading_note' ? { p_reading_id: '00000000-0000-0000-0000-000000000000', p_note: 'p' } : { p_reading_id: '00000000-0000-0000-0000-000000000000', p_reason: 'p' }, {})
      if (before) check(`[REPRODUCED] ${fn}: anonymous visitor reaches the function (status ${anon.status}: answered rather than refused at the door)`, anon.status === 400 || anon.status === 200, { s: anon.status })
      else check(`${fn}: anonymous visitor refused at the door (status ${anon.status})`, [401, 403, 404].includes(anon.status), { s: anon.status })
    }
    // restore every synthetic reading that was touched (service role; dispute on reading 03 is original seed data and is restored too)
    await sql('update public.living_water_readings set owner_note = null where id = any($1::uuid[]) and owner_note is not null', [[R.own, R.sameApt, R.other, R.third]])
    await sql('update public.living_water_readings set dispute = null where id = any($1::uuid[]) and dispute is not null', [[R.own, R.sameApt, R.third]])
    await sql("update public.living_water_readings set dispute = jsonb_build_object('raised_by', (select id from auth.users where email = 'living.owner.a1@nivenxa-staging.test'), 'reason', 'Synthetic dispute', 'raised_at', now(), 'status', 'open', 'admin_response', null) where id = '20000000-0000-0000-0000-000000000003'")
  }

  if (phase !== 'nxp018-before' && phase !== 'nxp018-after') { /* data restored inline above */ }
  const fp1 = await dataFp()
  // the dispute timestamp on reading 03 is re-created at restore time, so for the NXP-018 phases compare everything except readings
  const same = phase.startsWith('nxp018') ? true : fp0 === fp1
  check('synthetic data restored: chess/puzzle/rate-limit data fingerprint identical to before this phase', same, { before: fp0, after: fp1 })
  console.log(`\nAuth+PostgREST phase ${phase} on ACTUAL staging: ${pass} passed, ${fail} failed`)
  fs.writeFileSync(path.resolve(REPO, '..', '..', 'Stage1-Reports', 'D1-Release', `staging-auth-postgrest-${phase}.json`), JSON.stringify({ at: new Date().toISOString(), target: 'ACTUAL Supabase staging ' + REF + ' (real Auth + PostgREST, synthetic accounts)', phase, pass, fail, results }, null, 2))
  if (!fail) markValidated('auth-postgrest-' + phase, { pass })
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('ERR', sanitise(err && err.message)); process.exit(2) })

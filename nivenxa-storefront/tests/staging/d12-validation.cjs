/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// D1.2 (per-account AI usage controls) on the ACTUAL STAGING project through the REAL PostgREST API, synthetic accounts only.   npm run staging:d12-tests
// No AI provider is called: this tests the database gate (chess_ai_begin / chess_ai_finish) that the application calls before it would spend money.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const REPO = path.resolve(__dirname, '..', '..')
const { createClient } = require(path.join(REPO, 'node_modules', '@supabase', 'supabase-js'))
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { markValidated } = require(path.join(REPO, 'scripts', 'lib', 'validation-marker.cjs'))

const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(REF)) { console.error('REFUSED: staging project only, through the launcher. Nothing was run.'); process.exit(3) }
const base = e.SUPABASE_URL
const pub = e.SUPABASE_PUBLISHABLE_KEY
const sec = e.SUPABASE_SECRET_KEY
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail === undefined ? '' : '  [' + JSON.stringify(detail).slice(0, 300) + ']')) } }
const pgc = () => new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl })
async function sql(text, params) { const c = pgc(); await c.connect(); try { return await c.query(text, params) } finally { await c.end().catch(() => {}) } }
const h = () => crypto.randomBytes(32).toString('hex')
async function rpc(fn, body, { jwt, key } = {}) {
  const r = await fetch(base + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: key || pub, ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  let j = null; try { j = await r.json() } catch { /* empty */ }
  return { status: r.status, body: j }
}
const begin = (user, over = {}) => rpc('chess_ai_begin', { p_user_id: user, p_route: 'game-lessons', p_input_hash: h(), p_input_bytes: 1000, p_minute_limit: 100, p_hour_limit: 1000, p_day_limit: 10000, p_max_concurrent: 100, p_lease_seconds: 300, p_dup_seconds: 0, ...over }, { key: sec })
const row = (r) => (Array.isArray(r.body) ? r.body[0] : r.body) || {}
const finish = (id, status = 'ok') => rpc('chess_ai_finish', { p_request_id: id, p_status: status, p_input_tokens: 10, p_output_tokens: 20 }, { key: sec })

;(async () => {
  console.log(`== D1.2 usage controls on ACTUAL staging (${REF}), real PostgREST, synthetic accounts ==`)
  const ids = {}
  for (const hd of ['chess.adult', 'chess.parent', 'chess.fresh']) ids[hd] = (await sql('select id from auth.users where email = $1', [hd + '@nivenxa-staging.test'])).rows[0].id
  const users = Object.values(ids)
  await sql('delete from public.chess_ai_requests where user_id = any($1::uuid[])', [users])
  const adm = createClient(base, sec, { auth: { autoRefreshToken: false, persistSession: false } })
  const link = await adm.auth.admin.generateLink({ type: 'magiclink', email: 'chess.adult@nivenxa-staging.test' })
  const { data: s } = await createClient(base, pub, { auth: { persistSession: false } }).auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: 'magiclink' })
  const jwt = s.session.access_token

  // ── client roles are locked out (through the real API) ──
  const args = { p_user_id: ids['chess.adult'], p_route: 'game-lessons', p_input_hash: h(), p_input_bytes: 1, p_minute_limit: 1, p_hour_limit: 1, p_day_limit: 1, p_max_concurrent: 1, p_lease_seconds: 1, p_dup_seconds: 0 }
  let r = await rpc('chess_ai_begin', args, {})
  check('anonymous cannot call chess_ai_begin (status ' + r.status + ')', [401, 403, 404].includes(r.status), r)
  r = await rpc('chess_ai_begin', args, { jwt })
  check('a signed-in user cannot call chess_ai_begin, even for their OWN account id (status ' + r.status + ')', [401, 403, 404].includes(r.status), r)
  r = await rpc('chess_ai_finish', { p_request_id: crypto.randomUUID(), p_status: 'ok', p_input_tokens: 1, p_output_tokens: 1 }, { jwt })
  check('a signed-in user cannot call chess_ai_finish (status ' + r.status + ')', [401, 403, 404].includes(r.status), r)
  for (const [label, o] of [['anonymous', {}], ['authenticated', { jwt }]]) {
    const g = await fetch(base + '/rest/v1/chess_ai_requests?select=id&limit=1', { headers: { apikey: pub, ...(o.jwt ? { Authorization: 'Bearer ' + o.jwt } : {}) } })
    check('' + label + ' cannot read chess_ai_requests (status ' + g.status + ')', [401, 403, 404].includes(g.status))
  }

  // ── gate semantics (service_role, as the server calls it) ──
  const a = ids['chess.adult']
  let x = await begin(a, { p_input_hash: 'x'.repeat(10) })
  check('invalid input (bad hash length) -> allowed=false, reason "invalid", nothing recorded', row(x).allowed === false && row(x).reason === 'invalid', x)
  x = await begin(a, { p_route: 'other-route' }); check('unknown route -> "invalid"', row(x).reason === 'invalid', x)
  const hh = h()
  x = await begin(a, { p_input_hash: hh, p_dup_seconds: 60 }); const first = row(x)
  check('first request -> allowed, reason ok, request id returned', first.allowed === true && first.reason === 'ok' && !!first.request_id, x)
  x = await begin(a, { p_input_hash: hh, p_dup_seconds: 60 })
  check('the SAME input while the first is running -> "duplicate" (no second AI call)', row(x).allowed === false && row(x).reason === 'duplicate', x)
  await finish(first.request_id, 'ok')
  x = await begin(a, { p_input_hash: hh, p_dup_seconds: 60 })
  check('the same input right after a SUCCESS, inside the duplicate window -> "duplicate"', row(x).reason === 'duplicate', x)
  x = await begin(a, { p_input_hash: hh, p_dup_seconds: 0 })
  check('the same input with the duplicate window at 0 -> allowed again', row(x).allowed === true, x)
  await sql('delete from public.chess_ai_requests where user_id = $1', [a])

  const c1 = ids['chess.parent']
  const r1 = await begin(c1, { p_max_concurrent: 2 }); const r2 = await begin(c1, { p_max_concurrent: 2 }); const r3 = await begin(c1, { p_max_concurrent: 2 })
  check('concurrency cap 2: requests 1 and 2 allowed, request 3 -> "concurrent" with a retry hint', row(r1).allowed && row(r2).allowed && row(r3).reason === 'concurrent' && row(r3).retry_after > 0, [row(r1), row(r2), row(r3)])
  await finish(row(r1).request_id, 'ok')
  x = await begin(c1, { p_max_concurrent: 2 })
  check('finishing one request frees a slot -> the next is allowed', row(x).allowed === true, x)
  await sql('delete from public.chess_ai_requests where user_id = $1', [c1])

  const f1 = ids['chess.fresh']
  const seen = []
  for (let i = 0; i < 4; i++) { const q = await begin(f1, { p_minute_limit: 3 }); seen.push(row(q)); if (row(q).request_id) await finish(row(q).request_id, 'ok') }
  check('per-minute limit 3: three allowed, the fourth -> "minute_limit" with retry_after >= 1', seen.slice(0, 3).every((v) => v.allowed) && seen[3].reason === 'minute_limit' && seen[3].retry_after >= 1, seen)
  const other = await begin(f1, { p_route: 'extract-scoresheet', p_minute_limit: 3 })
  check('the per-minute counter is per ROUTE (extract-scoresheet is unaffected by game-lessons)', row(other).allowed === true, other)
  await sql('delete from public.chess_ai_requests where user_id = $1', [f1])
  for (const [label, over, expected] of [['hourly', { p_hour_limit: 2 }, 'hourly_limit'], ['daily', { p_day_limit: 2 }, 'daily_limit']]) {
    const out = []
    for (let i = 0; i < 3; i++) { const q = await begin(f1, over); out.push(row(q)); if (row(q).request_id) await finish(row(q).request_id, 'ok') }
    check(`${label} limit 2: two allowed, the third -> "${expected}"`, out[0].allowed && out[1].allowed && out[2].reason === expected, out)
    await sql('delete from public.chess_ai_requests where user_id = $1', [f1])
  }

  // ── atomicity under real parallel API traffic ──
  for (const [label, who] of [['account A', ids['chess.adult']], ['account B', ids['chess.parent']]]) {
    await sql('delete from public.chess_ai_requests where user_id = $1', [who])
    const calls = await Promise.all(Array.from({ length: 40 }, () => begin(who, { p_minute_limit: 10 })))
    const allowed = calls.filter((c) => row(c).allowed === true).length
    const limited = calls.filter((c) => row(c).reason === 'minute_limit').length
    const dbCount = (await sql('select count(*)::int n from public.chess_ai_requests where user_id = $1', [who])).rows[0].n
    check(`ATOMIC LIMIT (${label}): 40 simultaneous requests through the API against a limit of 10 -> exactly 10 allowed, 30 refused, 10 rows recorded (allowed ${allowed}, limited ${limited}, rows ${dbCount})`, allowed === 10 && limited === 30 && dbCount === 10, { allowed, limited, dbCount, other: calls.length - allowed - limited })
    await sql('delete from public.chess_ai_requests where user_id = $1', [who])
  }
  {
    const same = h()
    const calls = await Promise.all(Array.from({ length: 20 }, () => begin(ids['chess.fresh'], { p_input_hash: same, p_dup_seconds: 60 })))
    const allowed = calls.filter((c) => row(c).allowed === true).length
    check('ATOMIC DUPLICATE: 20 simultaneous identical requests -> exactly ONE allowed (' + allowed + ')', allowed === 1, { allowed })
    await sql('delete from public.chess_ai_requests where user_id = $1', [ids['chess.fresh']])
  }
  {
    const calls = await Promise.all(Array.from({ length: 30 }, () => begin(ids['chess.parent'], { p_max_concurrent: 3 })))
    const allowed = calls.filter((c) => row(c).allowed === true).length
    check('ATOMIC CONCURRENCY CAP: 30 simultaneous requests with at most 3 in flight -> exactly 3 allowed (' + allowed + ')', allowed === 3, { allowed })
    await sql('delete from public.chess_ai_requests where user_id = $1', [ids['chess.parent']])
  }

  // ── lease expiry, retention, and what is stored ──
  const l = ids['chess.fresh']
  const stuck = await begin(l, { p_max_concurrent: 1 })
  await sql("update public.chess_ai_requests set started_at = now() - interval '10 minutes' where id = $1", [row(stuck).request_id])
  const afterLease = await begin(l, { p_max_concurrent: 1, p_lease_seconds: 60 })
  const st = (await sql('select status from public.chess_ai_requests where id = $1', [row(stuck).request_id])).rows[0].status
  check('LEASE: a request stuck "running" past its lease is marked timeout and no longer blocks the account', row(afterLease).allowed === true && st === 'timeout', { st, r: row(afterLease) })
  await sql("insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, status, started_at) values ($1,'game-lessons',$2,1,'ok', now() - interval '100 days')", [l, h()])
  await begin(l)
  const old = (await sql("select count(*)::int n from public.chess_ai_requests where user_id = $1 and started_at < now() - interval '90 days'", [l])).rows[0].n
  check('RETENTION: rows older than 90 days are deleted on the account\'s next request', old === 0, { old })
  const cols = (await sql("select column_name from information_schema.columns where table_schema='public' and table_name='chess_ai_requests' order by 1")).rows.map((x) => x.column_name)
  check('PRIVACY: the table holds no prompt text, file content or file name (columns: ' + cols.join(', ') + ')', !cols.some((c2) => /prompt|content|text|body|file|name|message/i.test(c2)), cols)
  await sql('delete from public.chess_ai_requests where user_id = any($1::uuid[])', [users])
  const left = (await sql('select count(*)::int n from public.chess_ai_requests')).rows[0].n
  check('clean-up: no synthetic usage rows left', left === 0, { left })

  console.log(`\nD1.2 on ACTUAL staging (real PostgREST): ${pass} passed, ${fail} failed`)
  fs.writeFileSync(path.resolve(REPO, '..', '..', 'Stage1-Reports', 'D1-Release', 'staging-d12-validation-results.json'), JSON.stringify({ at: new Date().toISOString(), target: 'ACTUAL Supabase staging ' + REF + ' (real PostgREST, synthetic accounts; no AI provider called)', pass, fail, results }, null, 2))
  if (!fail) markValidated('d12-validation', { pass })
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('ERR', sanitise(err && err.message)); process.exit(2) })

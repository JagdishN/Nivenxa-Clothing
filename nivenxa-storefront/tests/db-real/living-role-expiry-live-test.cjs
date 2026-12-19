/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CS-02 (19 Dec 2026): a REAL crossing of an apartment's local midnight (package 7m), with the sessions a signed-in person can hold. Nothing is simulated about time: the test
// picks the real IANA time zone whose next local midnight is nearest (3 to 80 minutes ahead), gives a disposable apartment that zone through a regional template, has its
// administrator end a member's secretary role on the local "tomorrow" through biz_remove_role (the real function), and waits for that midnight.
// Sessions are PostgREST's request claims (sub, role, iat, exp, session_id), set exactly as PostgREST sets them for a signed-in caller:
//   original token  = claims issued before the end, with an expiry an hour AFTER the role's end, used again after it;
//   refreshed       = new claims (new iat and exp) for the same session after the end;
//   fresh sign-in   = a new session after the end.
// The database decides on every request from the role rows and now(); the token carries no role. Real Supabase tokens (GoTrue) are not available locally: what this proves is
// the database's decision for any claims; that GoTrue issues no role-bearing claim is a property of the Living JWTs (they carry only sub/role/session), verified on staging by admin.c.
// LOCAL ONLY; NOT Supabase. Takes up to 80 minutes.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-role-expiry-live-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { createDb, MIGRATIONS, readMigration, run } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail), at: new Date().toISOString() }); if (!ok) fails++; console.log(new Date().toISOString().slice(11, 19) + ' ' + (ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const J = JSON.stringify
const SUP = path.join(__dirname, '..', '..', 'supabase')
const readRepo = (f) => fs.readFileSync(path.join(SUP, f), 'utf8').replace(/\r/g, '')
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const PRE = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql',
  'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql', 'proposed/20261208100000_living_recovery_atomic_publication.sql', 'proposed/20261209100000_living_legacy_privilege_hardening.sql']
const ADM = 'c5021000-0000-4000-8000-000000000001', SEC = 'c5021000-0000-4000-8000-000000000002', RES = 'c5021000-0000-4000-8000-000000000003'
const S = async (sql, p = []) => (await c.query(sql, p)).rows
const W = async (u, call, p = []) => run(c, u, async () => (await c.query(`select ${call} as r`, p)).rows[0].r, true)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const untilMs = async (t) => { while (Date.now() < t) await sleep(Math.min(15000, Math.max(50, t - Date.now()))) }
// one request as PostgREST makes it for these claims; read-only, rolled back
async function asClaims(claims, fn) {
  await c.query('begin')
  try {
    await c.query('set local role authenticated')
    await c.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [J(claims), claims.sub])
    return await fn()
  } finally { await c.query('rollback') }
}
const probe = (claims, apt) => asClaims(claims, async () => (await c.query(`select public.fnd_has_role($1, array['secretary']) secretary, public.fnd_is_manager($1) manager, public.fnd_is_member($1) member,
  (select count(*)::int from public.biz_v_apartment_setup where apartment_id = $1) setup_rows, (select coalesce(management_roles, '{}') from public.biz_v_my_contexts where apartment_id = $1) ctx_roles`, [apt])).rows[0])
const sec = (d) => Math.floor(d / 1000)

;(async () => {
  c = await createDb(BASE, 'nivenxa_role_expiry_live')
  try {
    await c.query('grant select, insert, update, delete on storage.objects to anon, authenticated')
    for (const f of PRE) await c.query(readRepo(f))
    for (const m of MIGRATIONS) await c.query(readMigration(m))
    for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
    rec('the whole release stack including 7m is installed', (await S(`select count(*)::int n from information_schema.columns where table_name = 'fnd_management_roles' and column_name = 'valid_period'`))[0].n === 1)
    // the real zone with the nearest local midnight 3 to 80 minutes ahead (geographic names only)
    const z = (await S(`select name, to_char(m at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') m_utc, extract(epoch from m)::bigint * 1000 m_ms, local_tomorrow::text d from (
        select name, ((now() at time zone name)::date + 1) local_tomorrow, (((now() at time zone name)::date + 1)::timestamp at time zone name) m from pg_timezone_names
         where name ~ '^(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)/' ) x
       where m - now() between interval '3 minutes' and interval '80 minutes' order by m, name limit 1`))[0]
    if (!z) throw new Error('no time zone has a local midnight 3 to 80 minutes ahead (cannot happen: every hour has one)')
    console.log(`zone ${z.name}: local midnight of ${z.d} = ${z.m_utc} UTC`)
    for (const [id, e] of [[ADM, 'adm'], [SEC, 'sec'], [RES, 'res']]) await c.query('insert into auth.users (id, email) values ($1,$2)', [id, e + '@example.invalid'])
    await c.query(`insert into public.fnd_regional_templates values ('LIVE-T', 'IN', 'INR', $1, 4, 1, 'en', 'en-IN', 'sq_ft', 'litre', array['upi'])`, [z.name])
    const apt = (await W(ADM, `public.biz_create_apartment('Live Crossing','x','x','LIVE-T','2026-01-01')`)).apartment_id
    const mS = (await S(`insert into public.fnd_memberships (user_id, apartment_id, valid_during) values ($1,$2,daterange('2026-01-01', null, '[)')) returning id`, [SEC, apt]))[0].id
    await S(`insert into public.fnd_memberships (user_id, apartment_id, valid_during) values ($1,$2,daterange('2026-01-01', null, '[)'))`, [RES, apt])
    await W(ADM, `public.biz_grant_role($1,'secretary')`, [mS])
    const pv = await W(ADM, `public.biz_preview_role_end($1,'secretary',$2::date)`, [mS, z.d])
    rec(`PREVIEW: the end shown before setting it is local midnight in ${z.name}`, new Date(pv.ends_at).getTime() === Number(z.m_ms) && pv.timezone === z.name, J(pv))
    await W(ADM, `public.biz_remove_role($1,'secretary',$2::date)`, [mS, z.d])
    const row = (await S(`select extract(epoch from upper(valid_period))::bigint * 1000 e, ends_timezone from public.fnd_management_roles where membership_id = $1 and role = 'secretary'`, [mS]))[0]
    rec('the end is stored as that exact instant, with its zone', Number(row.e) === Number(z.m_ms) && row.ends_timezone === z.name, J(row))
    const B = Number(z.m_ms)
    const t0 = Date.now()
    const original = { sub: SEC, role: 'authenticated', aud: 'authenticated', iat: sec(t0), exp: sec(B) + 3600, session_id: 'session-1' }
    const b1 = await probe(original, apt)
    rec('BEFORE the end (original token): secretary, manager screens readable, the role in the screens\' context', b1.secretary && b1.manager && b1.setup_rows === 1 && J(b1.ctx_roles) === '["secretary"]', J(b1))
    await untilMs(B - 30000)
    const b2 = await probe(original, apt)
    rec('30 SECONDS BEFORE the local midnight: still allowed', b2.secretary && b2.setup_rows === 1 && Date.now() < B, J({ b2, msBefore: B - Date.now() }))
    // the refusals below mean something only if the same session was allowed a minute earlier
    const held = b1.secretary && b1.manager && b2.secretary && b2.manager
    if (!held) throw new Error('the role was not in force before its end: the checks after it would prove nothing')
    await untilMs(B + 30000)
    const a1 = await probe(original, apt)
    rec('V2 ORIGINAL TOKEN, 30 seconds after: refused (its own expiry is an hour later; the database decided from the role)', !a1.secretary && !a1.manager && a1.setup_rows === 0 && J(a1.ctx_roles) === '[]' && a1.member, J(a1))
    const refreshed = { ...original, iat: sec(Date.now()), exp: sec(Date.now()) + 3600 }
    const a2 = await probe(refreshed, apt)
    rec('V3 REFRESHED SESSION after the end: refused', !a2.secretary && !a2.manager && a2.setup_rows === 0, J(a2))
    const fresh = { ...original, iat: sec(Date.now()), exp: sec(Date.now()) + 3600, session_id: 'session-2' }
    const a3 = await probe(fresh, apt)
    rec('V4 FRESH SIGN-IN after the end: still a member (resident access unchanged), no management access', a3.member && !a3.secretary && !a3.manager && a3.setup_rows === 0, J(a3))
    const r0 = await probe({ ...fresh, sub: RES }, apt)
    rec('CONTROL: a resident without a role was never a manager and is still a member', r0.member && !r0.manager)
    const details = await run(c, ADM, async () => (await c.query(`select held_now, to_char(ends_at at time zone display_timezone, 'YYYY-MM-DD HH24:MI') l, display_timezone from public.biz_v_member_roles where membership_id = $1`, [mS])).rows[0], false)
    rec('ROLE DETAILS after the end: not held, ended at 00:00 local on that date, in that zone', details.held_now === false && details.l === z.d + ' 00:00' && details.display_timezone === z.name, J(details))
  } catch (e) { rec('the test ran to the end', false, e.stack || e.message) } finally { await c.end() }
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ test: 'living-role-expiry-live', at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  process.exit(fails ? 1 : 0)
})()

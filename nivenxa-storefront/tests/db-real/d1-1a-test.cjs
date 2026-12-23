/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// D1.1A regression and negative-control tests on REAL PostgreSQL (local, throwaway databases cloned from the production-identical baseline).
//   1. node scripts/staging/build-baseline-local.cjs --state production --out <any.json>      (builds database nivenxa_baseline_production)
//   2. NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/d1-1a-test.cjs [results.json]
// Synthetic data only. Local PostgreSQL only (refuses anything else). NOT Supabase: no Auth, no PostgREST, no real API keys.
// The migration is run as a NON-superuser role that owns the three tables and the function, like the Supabase `postgres` role would,
// so the SECURITY DEFINER owner's RLS bypass is genuinely exercised.
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')

const repo = path.resolve(__dirname, '..', '..')
const read = (...p) => fs.readFileSync(path.join(repo, ...p), 'utf8')
const MIG = read('supabase', 'migrations', '20261203100000_d1_security_containment.sql')
const REC = read('supabase', 'recovery', 'd1-forward-recovery.sql')
const VER = read('supabase', 'recovery', 'd1-1a-post-deploy-verification.sql')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = 'nivenxa_baseline_production'
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'd1-1a-test-results.json')
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const U = { adult: '11111111-1111-1111-1111-111111111111', child: '22222222-2222-2222-2222-222222222222', other: '33333333-3333-3333-3333-333333333333', fresh: '44444444-4444-4444-4444-444444444444' }

async function superClient(db) { const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c }

// One throwaway database per scenario, cloned from the production-identical baseline (so every scenario starts from the live structure).
async function fresh(name) {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name} template ${TEMPLATE} encoding 'UTF8'`)
  await admin.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'd1_owner') then create role d1_owner nologin; end if; end $$`); await admin.end()
  const c = await superClient(name)
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@d1test.invalid`])
  await c.query(`insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ($1, 'adult', '2026-10-01 10:00:00+00', '2026-10-22-terms'), ($2, 'child', '2026-10-02 10:00:00+00', '2026-10-22-terms')`, [U.adult, U.child])
  await c.query(`insert into public.chess_ai_rate_limits (user_id, window_start, request_count) values ($1, now(), 3)`, [U.adult])
  for (const id of ['p-one', 'p-two', 'p-three']) await c.query(`insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes) values ($1, '8/8/8/8/8/8/8/8 w - - 0 1', 'e2e4 e7e5', 1500, array['mateIn1','short'])`, [id])
  // Same ownership model as Supabase: a non-superuser role owns the tables and the function.
  await c.query(`grant create, usage on schema public to d1_owner; grant usage on schema auth to d1_owner; grant execute on function auth.uid() to d1_owner;
    alter table public.chess_profiles owner to d1_owner; alter table public.chess_ai_rate_limits owner to d1_owner; alter table public.puzzles owner to d1_owner;
    alter function public.chess_ai_rate_limit_increment(uuid, int, int) owner to d1_owner;`)
  return c
}
// Runs SQL as the owner role. Returns {ok, error, ms}; a failed transaction is rolled back so the connection stays usable.
async function asOwner(c, sql) {
  const t0 = Date.now(); await c.query('set role d1_owner')
  try { await c.query(sql); return { ok: true, ms: Date.now() - t0 } } catch (e) { await c.query('rollback').catch(() => {}); return { ok: false, error: e, ms: Date.now() - t0 } } finally { await c.query('reset role') }
}
// One statement as a given API role inside a transaction that is always rolled back (nothing persists).
async function as1(c, role, uid, sql, params) {
  await c.query('begin')
  try {
    await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || ''])
    const r = await c.query(sql, params); return { ok: true, rows: r.rows, rowCount: r.rowCount }
  } catch (e) { return { ok: false, error: e } } finally { await c.query('rollback') }
}
const denied = (r) => !r.ok && r.error.code === '42501'
const fingerprint = async (c) => (await c.query(`select
  (select count(*)::int from public.chess_profiles) pn, (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_profiles t) pm,
  (select count(*)::int from public.chess_ai_rate_limits) ln, (select md5(coalesce(string_agg(t::text, '|' order by t.user_id), '')) from public.chess_ai_rate_limits t) lm,
  (select count(*)::int from public.puzzles) zn, (select md5(coalesce(string_agg(t::text, '|' order by t.lichess_puzzle_id), '')) from public.puzzles t) zm`)).rows[0]
const verdict = async (c) => { const rows = (await c.query(VER)).rows; return { overall: rows[0].status, failing: rows.filter((r) => r.status === 'FAIL' && r.seq !== 0).map((r) => r.seq), rows } }
// run SQL in a rolled-back transaction as superuser (to simulate drift / breakage without leaving anything behind)
async function inRolledBackTx(c, mutationSql, fn) { await c.query('begin'); try { if (mutationSql) await c.query(mutationSql); return await fn() } finally { await c.query('rollback') } }

;(async () => {
  const ver = (await (async () => { const a = new Client({ connectionString: BASE }); await a.connect(); const r = await a.query(`select current_setting('server_version') v, (select count(*)::int from pg_database where datname = '${TEMPLATE}') t`); await a.end(); return r.rows[0] })())
  if (!ver.t) { console.error(`Baseline database ${TEMPLATE} not found. Build it first (see the header of this file).`); process.exit(2) }
  console.log(`PostgreSQL ${ver.v}; ${results.length} results so far`)

  // ───────── 1. The exposure, reproduced on the unmigrated production-identical baseline
  const before = await fresh('d11a_before')
  const fpBefore = await fingerprint(before)
  let r = await as1(before, 'anon', '', `update public.chess_profiles set account_type = 'adult'`); rec('BEFORE: anon can rewrite every chess_profiles classification (rows changed: 2)', r.ok && r.rowCount === 2, JSON.stringify(r.ok ? r.rowCount : r.error.message))
  r = await as1(before, 'anon', '', `select count(*)::int n from public.chess_profiles`); rec('BEFORE: anon can read chess_profiles', r.ok && r.rows[0].n === 2)
  r = await as1(before, 'anon', '', `delete from public.chess_ai_rate_limits`); rec('BEFORE: anon can delete rate-limit records', r.ok && r.rowCount === 1)
  r = await as1(before, 'authenticated', U.other, `select public.chess_ai_rate_limit_increment('${U.adult}', 1, 1) ok`); rec('BEFORE: any signed-in user can call the rate-limit function for another account', r.ok)
  r = await as1(before, 'anon', '', `insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes) values ('x', 'f', 'm', 1, '{}')`); rec('BEFORE: anon can add puzzles', r.ok)
  rec('BEFORE: the rate-limit function has NO search_path setting (the live state)', (await before.query(`select proconfig is null as n from pg_proc where proname = 'chess_ai_rate_limit_increment'`)).rows[0].n)

  // ───────── 2. Apply D1.1A as a non-superuser owner
  const ap = await asOwner(before, MIG)
  rec(`D1.1A applies cleanly as the table owner (${ap.ms} ms)`, ap.ok, ap.error && ap.error.message)
  const fpAfter = await fingerprint(before)
  rec('data preserved: counts and md5 fingerprints of all three tables unchanged (UTC)', JSON.stringify(fpBefore) === JSON.stringify(fpAfter), JSON.stringify([fpBefore, fpAfter]))
  const ap2 = await asOwner(before, MIG); rec(`D1.1A is idempotent: a second run succeeds (${ap2.ms} ms) and changes no data`, ap2.ok && JSON.stringify(await fingerprint(before)) === JSON.stringify(fpBefore), ap2.error && ap2.error.message)
  rec('migration duration is milliseconds, not seconds', ap.ms < 2000 && ap2.ms < 2000, `${ap.ms} / ${ap2.ms}`)

  // ───────── 3. After: role matrix
  r = await as1(before, 'anon', '', `select * from public.chess_profiles`); rec('AFTER anon: cannot read chess_profiles', denied(r), JSON.stringify(r.error && r.error.code))
  for (const [label, sql] of [['update', `update public.chess_profiles set account_type = 'adult'`], ['insert', `insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('${U.fresh}', 'adult', 'x')`], ['delete', `delete from public.chess_profiles`], ['truncate', `truncate public.chess_profiles`]]) {
    r = await as1(before, 'anon', '', sql); rec(`AFTER anon: cannot ${label} chess_profiles`, denied(r), JSON.stringify(r.error && r.error.code))
  }
  for (const [label, sql] of [['read', `select * from public.chess_ai_rate_limits`], ['update', `update public.chess_ai_rate_limits set request_count = 0`], ['delete', `delete from public.chess_ai_rate_limits`], ['insert', `insert into public.chess_ai_rate_limits (user_id) values ('${U.other}')`]]) {
    for (const role of ['anon', 'authenticated']) { r = await as1(before, role, U.other, sql); rec(`AFTER ${role}: cannot ${label} chess_ai_rate_limits`, denied(r), JSON.stringify(r.error && r.error.code)) }
  }
  r = await as1(before, 'anon', '', `select public.chess_ai_rate_limit_increment('${U.adult}', 1, 1)`); rec('AFTER anon: cannot call the rate-limit function', denied(r), JSON.stringify(r.error && r.error.code))
  r = await as1(before, 'authenticated', U.other, `select public.chess_ai_rate_limit_increment('${U.adult}', 1, 1)`); rec('AFTER authenticated: cannot call the rate-limit function (cannot consume another account\'s limit)', denied(r), JSON.stringify(r.error && r.error.code))
  r = await as1(before, 'authenticated', U.adult, `select user_id from public.chess_profiles`); rec('AFTER authenticated: a signed-in user reads ONLY their own chess profile (1 row, own id)', r.ok && r.rows.length === 1 && r.rows[0].user_id === U.adult, JSON.stringify(r.ok ? r.rows.length : r.error.message))
  r = await as1(before, 'authenticated', U.fresh, `select user_id from public.chess_profiles`); rec('AFTER authenticated: a user with no profile sees no rows (not other people\'s)', r.ok && r.rows.length === 0)
  for (const [label, sql] of [['update own', `update public.chess_profiles set account_type = 'child' where user_id = '${U.adult}'`], ['insert own', `insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('${U.fresh}', 'adult', 'x')`], ['delete own', `delete from public.chess_profiles where user_id = '${U.adult}'`]]) {
    r = await as1(before, 'authenticated', label.includes('insert') ? U.fresh : U.adult, sql); rec(`AFTER authenticated: cannot ${label} chess profile`, denied(r), JSON.stringify(r.error && r.error.code))
  }
  for (const role of ['anon', 'authenticated']) {
    r = await as1(before, role, U.other, `select count(*)::int n from public.puzzles where themes @> array['mateIn1'] order by 1`); rec(`AFTER ${role}: can still read puzzles (3 rows)`, r.ok && r.rows[0].n === 3, JSON.stringify(r.ok ? r.rows : r.error.message))
    for (const [label, sql] of [['insert', `insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes) values ('x', 'f', 'm', 1, '{}')`], ['update', `update public.puzzles set rating = 1`], ['delete', `delete from public.puzzles`], ['truncate', `truncate public.puzzles`]]) {
      r = await as1(before, role, U.other, sql); rec(`AFTER ${role}: cannot ${label} puzzles`, denied(r), JSON.stringify(r.error && r.error.code))
    }
  }
  // service_role (the application server): everything the deployed code does still works
  r = await as1(before, 'service_role', '', `select consent_policy_version from public.chess_profiles where user_id = '${U.adult}'`); rec('AFTER service_role: hasChessConsent read works', r.ok && r.rows[0].consent_policy_version === '2026-10-22-terms')
  r = await as1(before, 'service_role', '', `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ('${U.fresh}', 'adult', now(), 'v') on conflict (user_id) do update set account_type = excluded.account_type, consent_at = excluded.consent_at, consent_policy_version = excluded.consent_policy_version`); rec('AFTER service_role: recordChessConsent upsert (new account) works', r.ok && r.rowCount === 1, r.error && r.error.message)
  r = await as1(before, 'service_role', '', `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ('${U.adult}', 'adult', now(), 'v') on conflict (user_id) do update set account_type = excluded.account_type, consent_at = excluded.consent_at, consent_policy_version = excluded.consent_policy_version`); rec('AFTER service_role: recordChessConsent upsert (existing account) works', r.ok && r.rowCount === 1, r.error && r.error.message)
  r = await as1(before, 'service_role', '', `insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes) values ('p-one', 'f2', 'm2', 9, '{}') on conflict (lichess_puzzle_id) do update set rating = excluded.rating`); rec('AFTER service_role: puzzle import upsert works', r.ok && r.rowCount === 1, r.error && r.error.message)
  r = await as1(before, 'service_role', '', `delete from public.puzzles where lichess_puzzle_id = 'p-three'`); rec('AFTER service_role: can delete puzzles (server maintenance)', r.ok && r.rowCount === 1)
  await before.query('begin'); await before.query('set local role service_role')
  const fnOk = (await before.query(`select public.chess_ai_rate_limit_increment('${U.adult}', 99, 3600) ok`)).rows[0].ok
  const fnN = (await before.query(`select request_count n from public.chess_ai_rate_limits where user_id = '${U.adult}'`)).rows[0].n; await before.query('rollback')
  rec('AFTER service_role: the rate-limit function works and updates the (RLS-protected) table via its owner (3 -> 4)', fnOk === true && fnN === 4, JSON.stringify([fnOk, fnN]))
  const cfg = (await before.query(`select proconfig = array['search_path=""'] as empty_path, prosecdef s, pg_get_userbyid(proowner) o from pg_proc where proname = 'chess_ai_rate_limit_increment'`)).rows[0]
  rec('AFTER: function is SECURITY DEFINER, search_path is empty, owner unchanged (d1_owner)', cfg.s && cfg.empty_path && cfg.o === 'd1_owner', JSON.stringify(cfg))

  // ───────── 4. Function behaviour is identical to the old body (same call sequence on an unmigrated clone and the migrated one)
  const old = await fresh('d11a_oldfn')
  const seq = async (c) => {
    await c.query('begin'); await c.query('set local role service_role'); const out = []
    try {
      for (let i = 0; i < 5; i++) out.push((await c.query(`select public.chess_ai_rate_limit_increment('${U.other}', 3, 3600) ok`)).rows[0].ok)
      await c.query(`update public.chess_ai_rate_limits set window_start = now() - interval '2 hours' where user_id = '${U.other}'`)
      const reset = (await c.query(`select public.chess_ai_rate_limit_increment('${U.other}', 3, 3600) ok`)).rows[0].ok
      const n = (await c.query(`select request_count from public.chess_ai_rate_limits where user_id = '${U.other}'`)).rows[0].request_count
      return { out, windowReset: [reset, n] }
    } catch (e) { return { error: e.message } } finally { await c.query('rollback') }
  }
  const seqOld = await seq(old); await asOwner(old, MIG); const seqNew = await seq(old)
  const seqAfter = await seq(before)
  rec('function behaviour identical before and after: limit sequence (3 allowed, then refused) and window reset', JSON.stringify(seqOld) === JSON.stringify(seqNew) && JSON.stringify(seqNew.out.slice(0, 5)) === '[true,true,true,false,false]' && seqNew.windowReset[0] === true && seqNew.windowReset[1] === 1, JSON.stringify([seqOld, seqNew, seqAfter]))
  await old.end()

  // ───────── 5. D1-R01 negative controls: service_role keeps SELECT but loses ONE required write privilege -> the migration MUST abort and change nothing
  const neg = await fresh('d11a_neg')
  await neg.query(`revoke insert, update, delete on table public.puzzles from service_role`)
  const listed = (await neg.query(`select has_table_privilege('service_role', 'public.puzzles', 'SELECT,INSERT,UPDATE,DELETE') listed, has_table_privilege('service_role', 'public.puzzles', 'INSERT') ins`)).rows[0]
  rec('R01 root cause demonstrated: with ONLY SELECT left, a comma-separated list still returns TRUE (the old positive assertion would have passed)', listed.listed === true && listed.ins === false, JSON.stringify(listed))
  await neg.query(`grant insert, update, delete on table public.puzzles to service_role`)
  for (const table of ['chess_profiles', 'chess_ai_rate_limits', 'puzzles']) {
    for (const priv of ['INSERT', 'UPDATE', 'DELETE', 'SELECT']) {
      await neg.query(`revoke ${priv} on table public.${table} from service_role`)
      const res = await asOwner(neg, MIG)
      const state = (await neg.query(`select (select relrowsecurity from pg_class where oid = 'public.${table}'::regclass) rls, has_table_privilege('anon', 'public.chess_profiles', 'UPDATE') anon_upd`)).rows[0]
      rec(`R01 negative control: service_role loses ${priv} on ${table} (others kept) -> migration aborts with a precise message and rolls back everything`, !res.ok && new RegExp(`service_role lost ${priv} on public.${table}`).test(res.error.message) && state.rls === false && state.anon_upd === true, res.error ? res.error.message : 'migration did not fail')
      await neg.query(`grant ${priv} on table public.${table} to service_role`)
    }
  }
  const okAgain = await asOwner(neg, MIG); rec('after restoring the privileges the same database accepts the migration', okAgain.ok, okAgain.error && okAgain.error.message)
  await neg.end()

  // ───────── 6. Other preconditions and the lock timeout
  const pre = await fresh('d11a_pre')
  await pre.query(`create role d1_other nologin`).catch(() => {}); await pre.query(`alter function public.chess_ai_rate_limit_increment(uuid, int, int) owner to d1_other`)
  let res = await asOwner(pre, MIG); rec('precondition: function owner differs from table owner -> refuses to run (RLS would break the function)', !res.ok && /different owners/.test(res.error.message), res.error && res.error.message)
  await pre.query(`alter function public.chess_ai_rate_limit_increment(uuid, int, int) owner to d1_owner; drop function public.chess_ai_rate_limit_increment(uuid, int, int)`)
  res = await asOwner(pre, MIG); rec('precondition: missing function -> refuses to run', !res.ok && /does not exist/.test(res.error.message), res.error && res.error.message)
  await pre.end()
  const lk = await fresh('d11a_lock'); const holder = await superClient('d11a_lock')
  await holder.query('begin'); await holder.query('lock table public.puzzles in access share mode')
  const t0 = Date.now(); res = await asOwner(lk, MIG); const waited = Date.now() - t0
  rec(`lock timeout: a long-running session holding a lock makes the migration give up after ~5 s (${waited} ms) and change nothing`, !res.ok && res.error.code === '55P03' && waited >= 4500 && waited < 9000 && (await lk.query(`select relrowsecurity r from pg_class where oid = 'public.puzzles'::regclass`)).rows[0].r === false, res.error && res.error.message)
  await holder.query('rollback'); await holder.end(); await lk.end()

  // ───────── 7. D1-R07: the verification SQL, on the contained database and under deliberate faults
  let v = await verdict(before); rec('VERIFICATION on the contained database: overall PASS, no FAIL rows', v.overall === 'PASS' && v.failing.length === 0, JSON.stringify(v.rows.filter((x) => x.status === 'FAIL')))
  rec('VERIFICATION reports the 3 table rows, 3 service_role rows, policy rows and function rows (21 checks present)', v.rows.length >= 20, String(v.rows.length))
  const exposed = await fresh('d11a_exposed'); v = await verdict(exposed); rec('VERIFICATION on the UNcontained (exposed) database: overall FAIL, not a misleading pass', v.overall === 'FAIL' && v.failing.length >= 5, JSON.stringify(v.failing))
  const faults = [
    ['an authenticated UPDATE grant on chess_profiles', `grant update on public.chess_profiles to authenticated`, 41], ['an anon SELECT grant on chess_profiles', `grant select on public.chess_profiles to anon`, 40],
    ['RLS disabled on puzzles', `alter table public.puzzles disable row level security`, 20], ['anon EXECUTE on the rate-limit function', `grant execute on function public.chess_ai_rate_limit_increment(uuid,int,int) to anon`, 60],
    ['PUBLIC EXECUTE on the rate-limit function', `grant execute on function public.chess_ai_rate_limit_increment(uuid,int,int) to public`, 60], ['service_role loses DELETE on chess_ai_rate_limits (keeps SELECT)', `revoke delete on public.chess_ai_rate_limits from service_role`, 52],
    ['service_role loses INSERT on puzzles (keeps SELECT)', `revoke insert on public.puzzles from service_role`, 53], ['service_role loses UPDATE on chess_profiles', `revoke update on public.chess_profiles from service_role`, 51],
    ['search_path widened to public', `alter function public.chess_ai_rate_limit_increment(uuid,int,int) set search_path = public`, 61], ['the puzzles read policy dropped', `drop policy puzzles_public_read on public.puzzles`, 32],
    ['an extra permissive policy on chess_profiles for anon', `create policy leak on public.chess_profiles for select to anon using (true)`, 30], ['function owner changed', `create role d1_other2 nologin; alter function public.chess_ai_rate_limit_increment(uuid,int,int) owner to d1_other2`, 62],
    ['guests lose SELECT on puzzles', `revoke select on public.puzzles from anon`, 42], ['the rate-limit function dropped', `drop function public.chess_ai_rate_limit_increment(uuid,int,int)`, 10], ['a policy added to chess_ai_rate_limits', `create policy leak2 on public.chess_ai_rate_limits for select to authenticated using (true)`, 31],
  ]
  for (const [label, sql, seqExpected] of faults) {
    const got = await inRolledBackTx(before, sql, async () => verdict(before).catch((e) => ({ error: e.message })))
    rec(`VERIFICATION detects: ${label} -> FAIL on check ${seqExpected}`, got.overall === 'FAIL' && got.failing.includes(seqExpected), JSON.stringify(got.error || got.failing))
  }
  await before.query(`set timezone = 'Asia/Kolkata'`); v = await verdict(before); rec('VERIFICATION flags a non-UTC session (fingerprints would not be comparable)', v.overall === 'FAIL' && v.failing.includes(70)); await before.query(`set timezone = 'UTC'`)
  const missingTbl = await inRolledBackTx(before, `drop table public.puzzles cascade`, async () => verdict(before).then((x) => x, (e) => ({ error: e.message })))
  rec('VERIFICATION with a required table missing does not pass (FAIL or an error, never PASS)', missingTbl.error || missingTbl.overall === 'FAIL', JSON.stringify(missingTbl.overall))

  // ───────── 8. D1-R06: forward recovery enforces the same invariants and never reopens the exposure
  const fpRec = await fingerprint(before)
  res = await asOwner(before, REC); rec('RECOVERY on a healthy contained database: succeeds, idempotent', res.ok, res.error && res.error.message)
  rec('RECOVERY changes no row', JSON.stringify(await fingerprint(before)) === JSON.stringify(fpRec))
  const repair = [
    ['service_role lost privileges (SELECT kept)', `revoke insert, update, delete on public.puzzles from service_role; revoke delete on public.chess_profiles from service_role; revoke update on public.chess_ai_rate_limits from service_role`],
    ['rate-limit function EXECUTE lost for service_role', `revoke execute on function public.chess_ai_rate_limit_increment(uuid,int,int) from service_role`],
    ['guests lost puzzle reading', `drop policy puzzles_public_read on public.puzzles; revoke select on public.puzzles from anon, authenticated`],
    ['signed-in users lost own-profile reading', `drop policy chess_profiles_select_own on public.chess_profiles; revoke select on public.chess_profiles from authenticated`],
    ['a client role was handed write access (recovery must REMOVE it, not keep it)', `grant all on public.chess_profiles to authenticated; grant all on public.chess_ai_rate_limits to anon; grant insert on public.puzzles to anon; grant execute on function public.chess_ai_rate_limit_increment(uuid,int,int) to anon, authenticated`],
    ['a stray open policy was added', `create policy leak on public.chess_profiles for all to anon using (true)`],
  ]
  for (const [label, sql] of repair) {
    const out = await inRolledBackTx(before, sql, async () => { await before.query('reset role'); await before.query('set role d1_owner'); let e = null; await before.query('savepoint rec'); try { await before.query(REC.replace(/^begin;|commit;\s*$/gim, '')) } catch (x) { e = x.message; await before.query('rollback to savepoint rec') } await before.query('reset role'); return { e, v: e ? null : await verdict(before) } })
    rec(`RECOVERY repairs: ${label} -> verification PASS afterwards`, !out.e && out.v.overall === 'PASS', out.e || JSON.stringify(out.v && out.v.failing))
  }
  const widened = await inRolledBackTx(before, `grant all on public.chess_profiles to anon, authenticated; grant all on public.chess_ai_rate_limits to anon, authenticated; grant insert, update, delete, truncate on public.puzzles to anon, authenticated`, async () => {
    await before.query('set role d1_owner'); let e = null
    await before.query('savepoint rec')
    try { await before.query(REC.replace(/^begin;|commit;\s*$/gim, '')) } catch (x) { e = x.message; await before.query('rollback to savepoint rec') }
    await before.query('reset role')
    const st = (await before.query(`select has_table_privilege('anon', 'public.chess_profiles', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') a1, has_table_privilege('authenticated', 'public.chess_profiles', 'INSERT,UPDATE,DELETE,TRUNCATE') a2, has_table_privilege('anon', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE') a3, has_table_privilege('authenticated', 'public.chess_ai_rate_limits', 'SELECT,INSERT,UPDATE,DELETE') a4, has_table_privilege('anon', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE') a5, has_table_privilege('authenticated', 'public.puzzles', 'INSERT,UPDATE,DELETE,TRUNCATE') a6`)).rows[0]
    return { e, st }
  })
  rec('RECOVERY removes widened client grants (it revokes them; it never keeps or restores them)', !widened.e && Object.values(widened.st).every((x) => x === false), widened.e || JSON.stringify(widened.st))
  // recovery on the ORIGINAL exposed state must abort (the function still lacks the empty search_path) and change nothing
  res = await asOwner(exposed, REC); const exState = (await exposed.query(`select (select relrowsecurity from pg_class where oid = 'public.chess_profiles'::regclass) rls, has_table_privilege('anon', 'public.chess_profiles', 'UPDATE') upd`)).rows[0]
  rec('RECOVERY run on the original exposed state aborts instead of half-fixing (invariants not met) and changes nothing', !res.ok && /search_path/.test(res.error.message) && exState.rls === false && exState.upd === true, res.error && res.error.message)
  await before.end(); await exposed.end()

  // ───────── 9. Real-parallelism sanity: many simultaneous callers of the function under RLS
  const par = await fresh('d11a_par'); await asOwner(par, MIG)
  const conns = await Promise.all(Array.from({ length: 30 }, () => superClient('d11a_par')))
  for (const c of conns) await c.query('set role service_role')
  const outs = await Promise.all(conns.map((c) => c.query(`select public.chess_ai_rate_limit_increment('${U.other}', 10, 3600) ok`).then((x) => x.rows[0].ok, () => null)))
  const allowed = outs.filter((x) => x === true).length
  rec(`30 simultaneous service_role calls against a limit of 10: exactly 10 allowed (${allowed})`, allowed === 10 && outs.every((x) => x !== null), JSON.stringify(outs))
  await Promise.all(conns.map((c) => c.end())); await par.end()

  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), postgres: ver.v, note: 'Local real PostgreSQL, synthetic data, production-identical baseline. Not Supabase Auth/PostgREST.', total: results.length, failures: fails, results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed, ${fails} failed`)
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2) })

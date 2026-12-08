/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// REAL PostgreSQL concurrency tests for the D1 database functions (many simultaneous connections, no emulation).
//
//   NIVENXA_TEST_DATABASE_URL=postgres://... npm run test:db:real
//
// Safe targets only (checked before anything runs):
//   * a local PostgreSQL (host localhost / 127.0.0.1 / ::1): the tests build a throwaway Supabase-like baseline there; or
//   * the STAGING Supabase project: its migrations (D1) must already be applied; the tests insert and delete synthetic
//     users and usage rows only.
// It REFUSES to run against the production project (see scripts/lib/target-guard.cjs) or against anything it cannot classify.
// Nothing here is a Supabase API, Auth or PostgREST test: it exercises the database functions and triggers under real parallelism.
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')

const repo = path.resolve(__dirname, '..', '..')
let URL_ = process.env.NIVENXA_TEST_DATABASE_URL
// Through the staging launcher (npm run test:db:real:staging) the URL is built from the staging SUPABASE_* settings; the password never appears on a command line.
if (!URL_ && process.env.SUPABASE_host && process.env.SUPABASE_DB_PASSWORD) URL_ = `postgres://${encodeURIComponent(process.env.SUPABASE_user || 'postgres')}:${encodeURIComponent(process.env.SUPABASE_DB_PASSWORD)}@${process.env.SUPABASE_host}:${process.env.SUPABASE_port || 5432}/${process.env.SUPABASE_database || 'postgres'}`
const IS_LOCAL = (() => { try { return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(URL_).hostname) } catch { return false } })()
const results = []
let failures = 0
const rec = (name, ok, detail) => { results.push({ name, ok, detail: detail || '' }); if (!ok) failures++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + detail)) }
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'db-real-concurrency-results.json')

async function connect(role) {
  const c = new Client({ connectionString: URL_, ...(IS_LOCAL ? {} : { ssl: { rejectUnauthorized: false } }) })
  await c.connect()
  if (role) await c.query(`set role ${role}`)
  return c
}
// Runs `n` statements on `n` separate connections at the same instant.
async function parallel(n, makeSql, role = 'service_role') {
  const clients = await Promise.all(Array.from({ length: n }, () => connect(role)))
  try {
    return await Promise.all(clients.map((c, i) => { const q = makeSql(i); return c.query(q.text ?? q, q.values).then((r) => ({ rows: r.rows }), (e) => ({ error: e })) }))
  } finally {
    await Promise.all(clients.map((c) => c.end().catch(() => {})))
  }
}

const U = (n) => `99999999-0000-0000-0000-${String(n).padStart(12, '0')}`
const H = (n) => String(n).padStart(2, '0').repeat(32)

async function bootstrapLocal(admin) {
  await admin.query(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    grant anon, authenticated, service_role to current_user;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key, email text);
    create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema public, auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`)
  // "live-like" baseline for the three tables the containment migration changes
  await admin.query(`
    create table if not exists public.chess_profiles (user_id uuid primary key references auth.users (id) on delete cascade, account_type text not null check (account_type in ('adult','child')), consent_at timestamptz not null default now(), consent_policy_version text not null);
    create table if not exists public.chess_ai_rate_limits (user_id uuid primary key references auth.users (id) on delete cascade, window_start timestamptz not null default now(), request_count int not null default 0);
    create or replace function public.chess_ai_rate_limit_increment(p_user_id uuid, p_limit int, p_window_seconds int) returns boolean as $$
    declare v_count int; begin
      insert into chess_ai_rate_limits (user_id, window_start, request_count) values (p_user_id, now(), 1)
      on conflict (user_id) do update set
        window_start = case when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then now() else chess_ai_rate_limits.window_start end,
        request_count = case when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then 1 else chess_ai_rate_limits.request_count + 1 end
      returning request_count into v_count;
      return v_count <= p_limit; end; $$ language plpgsql security definer;
    create table if not exists public.puzzles (id uuid primary key default gen_random_uuid(), lichess_puzzle_id text not null unique, fen text not null, moves text not null, rating int not null, themes text[] not null default '{}', popularity int not null default 0, created_at timestamptz not null default now());`)
  // D1.1A, then the D1.1B draft (classification protection), then the D1.2 usage controls.
  await admin.query(fs.readFileSync(path.join(repo, 'supabase', 'migrations', '20261203100000_d1_security_containment.sql'), 'utf8'))
  await admin.query(fs.readFileSync(path.join(repo, 'supabase', 'proposed', '20261203105000_d1_1b_classification_protection.sql'), 'utf8'))
  await admin.query(fs.readFileSync(path.join(repo, 'supabase', 'migrations', '20261203110000_chess_ai_usage_controls.sql'), 'utf8'))
}

;(async () => {
  const target = assertTestDatabaseTarget(URL_)
  console.log(`target: ${target.kind} (${target.label})`)
  const admin = await connect()
  const ver = (await admin.query('select current_setting(\'server_version\') v, current_setting(\'max_connections\')::int mc')).rows[0]
  console.log(`server_version ${ver.v}, max_connections ${ver.mc}`)
  const hasBaseline = (await admin.query(`select to_regclass('public.chess_profiles') is not null as ok`)).rows[0].ok
  if (target.kind === 'local' && !hasBaseline) await bootstrapLocal(admin)
  const ready = (await admin.query(`select to_regclass('public.chess_ai_requests') is not null a, to_regclass('public.chess_profile_classification_log') is not null b`)).rows[0]
  if (!ready.a || !ready.b) { console.error('The D1 migrations are not applied on this target. Apply them first (staging) or use a fresh local database.'); process.exit(2) }

  // synthetic users (cleaned up at the end)
  const users = Array.from({ length: 12 }, (_, i) => U(i + 1))
  for (const u of users) await admin.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [u, `${u}@concurrency.invalid`])
  const cleanup = async () => {
    await admin.query(`delete from public.chess_ai_requests where user_id = any($1::uuid[])`, [users]).catch(() => {})
    await admin.query(`delete from public.chess_ai_rate_limits where user_id = any($1::uuid[])`, [users]).catch(() => {})
    await admin.query(`delete from public.chess_profiles where user_id = any($1::uuid[])`, [users]).catch(() => {})
    await admin.query(`alter table public.chess_profile_classification_log disable trigger chess_classification_log_append_only`).catch(() => {})
    await admin.query(`delete from public.chess_profile_classification_log where user_id = any($1::uuid[])`, [users]).catch(() => {})
    await admin.query(`alter table public.chess_profile_classification_log enable trigger chess_classification_log_append_only`).catch(() => {})
    await admin.query(`delete from auth.users where id = any($1::uuid[])`, [users]).catch(() => {})
  }
  await cleanup(); for (const u of users) await admin.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [u, `${u}@concurrency.invalid`])

  const begin = (uid, route, hash, minute, hour, day, conc) => ({ text: 'select * from public.chess_ai_begin($1,$2,$3,1000,$4,$5,$6,$7,120,20)', values: [uid, route, hash, minute, hour, day, conc] })

  // 1. hourly limit under 40 simultaneous connections, one account
  let r = await parallel(40, (i) => begin(users[0], 'game-lessons', H(i + 1), 1000, 10, 1000, 1000))
  let allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
  let errors = r.filter((x) => x.error).length
  rec('REAL: 40 parallel requests, hourly limit 10: exactly 10 are allowed (no overshoot)', allowed === 10 && errors === 0, `allowed=${allowed} errors=${errors}`)
  const stored = (await admin.query(`select count(*)::int n from public.chess_ai_requests where user_id = $1`, [users[0]])).rows[0].n
  rec('REAL: ...and exactly 10 usage rows were recorded', stored === 10, `rows=${stored}`)

  // 2. concurrency limit (in-flight) with 30 simultaneous connections
  r = await parallel(30, (i) => begin(users[1], 'extract-scoresheet', H(i + 1), 1000, 1000, 1000, 3))
  allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
  rec('REAL: 30 parallel requests, in-flight limit 3: exactly 3 are allowed', allowed === 3, `allowed=${allowed}`)

  // 3. identical input in parallel: one wins
  r = await parallel(25, () => begin(users[2], 'game-lessons', H(99), 1000, 1000, 1000, 1000))
  allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
  rec('REAL: 25 identical requests in parallel: exactly 1 is allowed (duplicate guard)', allowed === 1, `allowed=${allowed}`)

  // 4. per-minute limit
  r = await parallel(30, (i) => begin(users[3], 'game-lessons', H(i + 1), 5, 1000, 1000, 1000))
  allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
  rec('REAL: 30 parallel requests, per-minute limit 5: exactly 5 are allowed', allowed === 5, `allowed=${allowed}`)

  // 5. daily limit
  r = await parallel(30, (i) => begin(users[4], 'game-lessons', H(i + 1), 1000, 1000, 7, 1000))
  allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
  rec('REAL: 30 parallel requests, daily limit 7: exactly 7 are allowed', allowed === 7, `allowed=${allowed}`)

  // 6. independent accounts do not block each other: 6 accounts x 8 parallel, limit 3 each
  const many = users.slice(5, 11)
  r = await parallel(48, (i) => begin(many[i % 6], 'game-lessons', H(i + 1), 1000, 3, 1000, 1000))
  const perUser = many.map((u, k) => r.filter((x, i) => i % 6 === k && x.rows && x.rows[0].allowed).length)
  rec('REAL: 6 accounts x 8 parallel requests, limit 3 each: every account gets exactly 3', perUser.every((n) => n === 3), JSON.stringify(perUser))

  // 7. the existing explain-move limiter under real parallelism
  r = await parallel(50, () => ({ text: 'select public.chess_ai_rate_limit_increment($1, 20, 3600) as ok', values: [users[11]] }))
  const okCount = r.filter((x) => x.rows && x.rows[0].ok === true).length
  rec('REAL: existing limiter, 50 parallel calls with limit 20: exactly 20 pass', okCount === 20 && r.every((x) => !x.error), `ok=${okCount}`)

  // 8. classification protection under parallel writers
  await admin.query(`insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ($1, 'adult', 'v1')`, [users[0]])
  r = await parallel(30, (i) => ({ text: `insert into public.chess_profiles (account_type, consent_at, consent_policy_version, user_id) values ($1, now(), 'v' || $3::text, $2) on conflict (user_id) do update set account_type = excluded.account_type, consent_at = excluded.consent_at, consent_policy_version = excluded.consent_policy_version`, values: [i % 2 === 0 ? 'adult' : 'child', users[0], i] }))
  const flips = r.filter((x, i) => i % 2 === 1)
  const renewals = r.filter((x, i) => i % 2 === 0)
  rec('REAL: 15 parallel upserts that try to flip adult -> child are ALL refused', flips.every((x) => x.error && x.error.code === '42501'), JSON.stringify(flips.map((x) => x.error && x.error.code).slice(0, 3)))
  rec('REAL: 15 parallel same-classification renewals all succeed', renewals.every((x) => !x.error), JSON.stringify(renewals.filter((x) => x.error).map((x) => x.error.message).slice(0, 1)))
  const cls = (await admin.query(`select account_type from public.chess_profiles where user_id = $1`, [users[0]])).rows[0].account_type
  rec('REAL: the stored classification is still the original after the storm', cls === 'adult', cls)

  // 9. first-consent race: 20 parallel first inserts for one new account
  r = await parallel(20, (i) => ({ text: `insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ($1, $2, 'v1')`, values: [users[1], i % 2 === 0 ? 'adult' : 'child'] }))
  const wins = r.filter((x) => !x.error).length
  const dups = r.filter((x) => x.error && x.error.code === '23505').length
  rec('REAL: 20 parallel first-consent inserts: exactly one wins, the rest get a unique violation', wins === 1 && dups === 19, `wins=${wins} dups=${dups}`)

  // 10. administrative correction under parallelism: the row lock serialises it
  r = await parallel(8, (i) => ({ text: `select public.chess_admin_correct_classification($1, 'child', $2, 'concurrency-test-admin', true)`, values: [users[0], 'parallel correction attempt number ' + i] }), null)
  const okc = r.filter((x) => !x.error).length
  const logRows = (await admin.query(`select count(*)::int n from public.chess_profile_classification_log where user_id = $1`, [users[0]])).rows[0].n
  const cls2 = (await admin.query(`select account_type, consent_policy_version from public.chess_profiles where user_id = $1`, [users[0]])).rows[0]
  rec('REAL: 8 parallel corrections of the same account: exactly one succeeds and exactly one audit row exists', okc === 1 && logRows === 1, `ok=${okc} audit_rows=${logRows}`)
  rec('REAL: ...the account ends as the corrected classification with consent invalidated', cls2.account_type === 'child' && cls2.consent_policy_version === 'reconsent-required', JSON.stringify(cls2))
  const asApp = await parallel(4, () => ({ text: `select public.chess_admin_correct_classification($1, 'adult', 'attempt by the application role', 'app-role-test', true)`, values: [users[0]] }), 'service_role')
  rec('REAL: the application role (service_role) cannot run the correction function, even in parallel', asApp.every((x) => x.error && x.error.code === '42501'))

  // 11. proposed guest limiter (D1-e draft, only if present on the target)
  const guestFn = (await admin.query(`select to_regprocedure('public.chess_ai_guest_begin(text,text,integer,integer,integer,integer)') is not null ok`)).rows[0].ok
  if (guestFn) {
    await admin.query(`delete from public.chess_ai_guest_usage`) // counters from an earlier run would otherwise already be at the cap (synthetic counters only; hashed keys)
    r = await parallel(50, (i) => ({ text: `select * from public.chess_ai_guest_begin($1, $2, 1000, 1000, 1000, 20)`, values: [H(i + 1), H(77)] }))
    allowed = r.filter((x) => x.rows && x.rows[0].allowed).length
    rec('REAL: guest limiter draft: 50 parallel requests, global cap 20: exactly 20 allowed', allowed === 20, `allowed=${allowed}`)
    await admin.query(`delete from public.chess_ai_guest_usage`)
  } else console.log('(guest limiter draft not installed on this target: skipped, not counted)')

  await cleanup()
  await admin.end()
  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), server_version: ver.v, target: target.kind, total: results.length, failures, results }, null, 1))
  console.log(`\n${results.length - failures}/${results.length} passed, ${failures} failed (server ${ver.v}, target ${target.kind})`)
  process.exitCode = failures ? 1 : 0
})().catch((e) => { console.error('HARNESS ERROR', require('../../scripts/lib/conn-diagnostics.cjs').sanitise(e && e.message ? e.message : e)); process.exit(2) })

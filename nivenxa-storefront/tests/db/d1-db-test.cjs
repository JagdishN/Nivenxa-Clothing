/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Local database tests for the D1 migrations. Run: npm run test:db   (optional: node tests/db/d1-db-test.cjs <results.json>)
// Uses PGlite (Postgres compiled to WebAssembly) in memory with SYNTHETIC data only: NO network, NO production database, NO credentials.
// It first rebuilds the privilege state that was READ from the live database on 3 Dec 2026, shows the exposure is reproduced,
// applies the migrations, then checks every role.
// LIMITS (do not read a pass as more than this): PGlite is a single-connection engine (PostgreSQL 19 beta line; production is 17.6)
// with no Supabase Auth, no PostgREST and no real roles/JWT plumbing. These tests prove privilege, RLS, trigger and function LOGIC.
// They do NOT validate real multi-connection concurrency, Supabase Auth integration, PostgREST behaviour or anything about production.
const fs = require('fs')
const path = require('path')
const { PGlite } = require('@electric-sql/pglite')

const repo = path.resolve(__dirname, '..', '..')
const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'd1-db-test-results.json')
const mig = (f) => fs.readFileSync(path.join(repo, 'supabase', 'migrations', f), 'utf8')
// D1.1A (containment) then the D1.1B draft (classification protection, supabase/proposed): this suite covers both together.
const CONTAIN_1A = mig('20261203100000_d1_security_containment.sql')
const CONTAIN_1B = fs.readFileSync(path.join(repo, 'supabase', 'proposed', '20261203105000_d1_1b_classification_protection.sql'), 'utf8')
const CONTAIN = CONTAIN_1A + String.fromCharCode(10) + CONTAIN_1B
const USAGE = mig('20261203110000_chess_ai_usage_controls.sql')
const REVERT = fs.readFileSync(path.join(repo, 'supabase', 'recovery', 'd1-emergency-revert.sql'), 'utf8')
const RECOVER = fs.readFileSync(path.join(repo, 'supabase', 'recovery', 'd1-forward-recovery.sql'), 'utf8')

const results = []
let failures = 0
function record(name, ok, detail) {
  results.push({ name, ok, detail: detail || '' })
  if (!ok) failures++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? '  -> ' + detail : ''))
}

const U_A = '11111111-1111-1111-1111-111111111111' // adult account
const U_B = '22222222-2222-2222-2222-222222222222' // child account
const U_C = '33333333-3333-3333-3333-333333333333' // account with no profile yet
const NIL = '00000000-0000-0000-0000-000000000000'
const U_C2 = '44444444-4444-4444-4444-444444444444' // account used for the compatibility upserts

async function main() {
  const db = new PGlite()

  // ── Supabase-like roles, auth schema and DEFAULT PRIVILEGES (as read from the live database) ──
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `)

  // ── Baseline = LIVE STATE: tables/function exist, RLS OFF, open grants (the security statements of the old migrations never ran) ──
  await db.exec(`
    create table public.chess_profiles (user_id uuid primary key references auth.users (id) on delete cascade, account_type text not null check (account_type in ('adult','child')), consent_at timestamptz not null default now(), consent_policy_version text not null);
    create table public.chess_ai_rate_limits (user_id uuid primary key references auth.users (id) on delete cascade, window_start timestamptz not null default now(), request_count int not null default 0);
    create or replace function public.chess_ai_rate_limit_increment(p_user_id uuid, p_limit int, p_window_seconds int) returns boolean as $$
    declare v_count int; begin
      insert into chess_ai_rate_limits (user_id, window_start, request_count) values (p_user_id, now(), 1)
      on conflict (user_id) do update set
        window_start = case when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then now() else chess_ai_rate_limits.window_start end,
        request_count = case when now() - chess_ai_rate_limits.window_start > (p_window_seconds || ' seconds')::interval then 1 else chess_ai_rate_limits.request_count + 1 end
      returning request_count into v_count;
      return v_count <= p_limit; end; $$ language plpgsql security definer;
    create table public.puzzles (id uuid primary key default gen_random_uuid(), lichess_puzzle_id text not null unique, fen text not null, moves text not null, rating int not null, themes text[] not null default '{}', popularity int not null default 0, created_at timestamptz not null default now());
    insert into auth.users (id, email) values ('${U_A}','a@test.invalid'), ('${U_B}','b@test.invalid'), ('${U_C}','c@test.invalid'), ('${U_C2}','c2@test.invalid');
    insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('${U_A}','adult','2026-10-22-terms'), ('${U_B}','child','2026-10-22-terms');
    insert into public.chess_ai_rate_limits (user_id, request_count) values ('${U_A}', 28);
    insert into public.puzzles (lichess_puzzle_id, fen, moves, rating, themes) values ('p1','f1','e2e4 e7e5',1000,'{mateIn1}'), ('p2','f2','d2d4 d7d5',1200,'{fork}'), ('p3','f3','g1f3 g8f6',1400,'{pin}');
  `)

  // helper: run SQL as a role / user. Returns {rows} or {error:{code,message}}
  async function as(role, uid, sql) {
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid || ''}', false); select set_config('request.jwt.claim.role', '${role}', false); set role ${role};`)
    try {
      const r = await db.query(sql)
      return { rows: r.rows, affected: r.affectedRows }
    } catch (e) {
      return { error: { code: e.code, message: String(e.message).slice(0, 140) } }
    } finally {
      await db.exec('reset role;')
    }
  }
  const denied = (r) => !!r.error && (r.error.code === '42501' || /permission denied|row-level security|cannot be changed/i.test(r.error.message))
  const snapshot = async () => (await db.query(`select (select md5(string_agg(t::text, '|' order by user_id)) from public.chess_profiles t) p, (select md5(string_agg(t::text, '|' order by user_id)) from public.chess_ai_rate_limits t) r, (select md5(string_agg(t::text, '|' order by lichess_puzzle_id)) from public.puzzles t) z`)).rows[0]

  // ── 0. Reproduce the exposure on the live-state baseline ──
  const before = await snapshot()
  let r = await as('anon', null, 'select user_id, account_type from public.chess_profiles')
  record('BASELINE reproduces live exposure: anon can read chess_profiles', !r.error && r.rows.length === 2)
  r = await as('anon', null, `update public.chess_profiles set account_type = 'adult' where user_id = '${NIL}'`)
  record('BASELINE reproduces live exposure: anon can UPDATE chess_profiles (0-row probe)', !r.error)
  r = await as('anon', null, `select public.chess_ai_rate_limit_increment('${NIL}', 5, 60)`)
  record('BASELINE reproduces live exposure: anon can execute the rate-limit function', !!r.error ? r.error.code === '23503' : true, r.error ? 'reached function body (FK error ' + r.error.code + ')' : '')
  r = await as('anon', null, `delete from public.puzzles where lichess_puzzle_id = 'nope'`)
  record('BASELINE reproduces live exposure: anon can DELETE puzzles (0-row probe)', !r.error)

  // ── 1. Apply the containment migration ──
  try { await db.exec(CONTAIN); record('containment migration applies cleanly (incl. its own assertions)', true) } catch (e) { record('containment migration applies cleanly (incl. its own assertions)', false, e.message) ; throw e }
  const after = await snapshot()
  record('data preservation: profiles, rate-limit rows and puzzles are byte-identical before/after (md5 of every row)', before.p === after.p && before.r === after.r && before.z === after.z)
  try { await db.exec(CONTAIN); record('containment migration is idempotent (second run succeeds)', true) } catch (e) { record('containment migration is idempotent (second run succeeds)', false, e.message) }

  // 1. anon cannot read private profiles
  r = await as('anon', null, 'select * from public.chess_profiles'); record('V1 anon cannot read chess_profiles', denied(r), JSON.stringify(r.error || r.rows))
  // 2. authenticated cannot read another user's profile
  r = await as('authenticated', U_A, 'select user_id from public.chess_profiles')
  record('V2 user A sees ONLY their own profile row', !r.error && r.rows.length === 1 && r.rows[0].user_id === U_A, JSON.stringify(r))
  r = await as('authenticated', U_A, `select * from public.chess_profiles where user_id = '${U_B}'`)
  record('V2 user A cannot read user B (child) profile', !r.error && r.rows.length === 0)
  r = await as('authenticated', null, 'select * from public.chess_profiles')
  record('V2 authenticated role with no subject sees no rows', !r.error && r.rows.length === 0)
  // 3. cannot modify classification
  for (const [who, role, uid] of [['anon', 'anon', null], ['authenticated owner', 'authenticated', U_A]]) {
    r = await as(role, uid, `update public.chess_profiles set account_type = 'child' where user_id = '${U_A}'`)
    record(`V3 ${who} cannot change account_type`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `update public.chess_profiles set consent_policy_version = 'x' where user_id = '${U_A}'`)
    record(`V4 ${who} cannot modify a consent record`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `delete from public.chess_profiles where user_id = '${U_A}'`)
    record(`V4 ${who} cannot delete a consent record`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('${U_C}', 'adult', 'v')`)
    record(`V3 ${who} cannot create a profile row directly`, denied(r), JSON.stringify(r.error || r))
  }
  // DB trigger even blocks the server role from changing classification (defence in depth), while consent renewal still works
  r = await as('service_role', null, `update public.chess_profiles set account_type = 'adult' where user_id = '${U_B}'`)
  record('V3 even service_role cannot change account_type (trigger)', denied(r), JSON.stringify(r.error || r))
  r = await as('service_role', null, `update public.chess_profiles set user_id = '${U_C}' where user_id = '${U_B}'`)
  record('V3 even service_role cannot re-point a profile to another user (trigger)', denied(r), JSON.stringify(r.error || r))
  // 5. truncate
  for (const [role, uid] of [['anon', null], ['authenticated', U_A]]) {
    for (const t of ['chess_profiles', 'chess_ai_rate_limits', 'puzzles']) {
      r = await as(role, uid, `truncate public.${t}`)
      record(`V5 ${role} cannot TRUNCATE ${t}`, denied(r), JSON.stringify(r.error || r))
    }
  }
  // 6. rate-limit table
  for (const [role, uid] of [['anon', null], ['authenticated', U_A]]) {
    r = await as(role, uid, 'select * from public.chess_ai_rate_limits'); record(`V6 ${role} cannot read AI usage records`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `update public.chess_ai_rate_limits set request_count = 0 where user_id = '${U_A}'`); record(`V6 ${role} cannot reset AI usage records`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `delete from public.chess_ai_rate_limits`); record(`V6 ${role} cannot delete AI usage records`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `insert into public.chess_ai_rate_limits (user_id) values ('${U_B}')`); record(`V6 ${role} cannot insert AI usage records`, denied(r), JSON.stringify(r.error || r))
    // 7. function
    r = await as(role, uid, `select public.chess_ai_rate_limit_increment('${U_A}', 60, 3600)`); record(`V7 ${role} cannot execute the rate-limit function`, denied(r), JSON.stringify(r.error || r))
  }
  r = await as('service_role', null, `select public.chess_ai_rate_limit_increment('${U_A}', 60, 3600) as ok`)
  record('V7/V11 service_role CAN execute the rate-limit function (server path works)', !r.error && r.rows[0].ok === true, JSON.stringify(r.error || r.rows))
  r = await as('service_role', null, `select public.chess_ai_rate_limit_increment('${U_A}', 5, 3600) as ok`)
  record('V11 limiter still enforces its limit for the server (count over limit -> false)', !r.error && r.rows[0].ok === false, JSON.stringify(r.error || r.rows))
  // 8. puzzles readable by guests and users
  for (const [role, uid] of [['anon', null], ['authenticated', U_A]]) {
    r = await as(role, uid, 'select lichess_puzzle_id from public.puzzles order by 1'); record(`V8 ${role} can read all puzzles`, !r.error && r.rows.length === 3, JSON.stringify(r.error || r.rows.length))
    r = await as(role, uid, `select count(*)::int n from public.puzzles where 'fork' = any(themes)`); record(`V8 ${role} can filter puzzles by theme`, !r.error && r.rows[0].n === 1)
  }
  // 9. puzzle writes blocked for clients, allowed for the server
  for (const [role, uid] of [['anon', null], ['authenticated', U_A]]) {
    r = await as(role, uid, `insert into public.puzzles (lichess_puzzle_id, fen, moves, rating) values ('x','f','m',1)`); record(`V9 ${role} cannot create puzzles`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `update public.puzzles set rating = 1`); record(`V9 ${role} cannot modify puzzles`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `delete from public.puzzles`); record(`V9 ${role} cannot delete puzzles`, denied(r), JSON.stringify(r.error || r))
  }
  r = await as('service_role', null, `insert into public.puzzles (lichess_puzzle_id, fen, moves, rating) values ('imp1','f','m',1500) on conflict (lichess_puzzle_id) do update set rating = excluded.rating`)
  record('V9 service_role (import script) CAN upsert puzzles', !r.error, JSON.stringify(r.error || ''))
  r = await as('service_role', null, `delete from public.puzzles where lichess_puzzle_id = 'imp1'`); record('V9 service_role cleanup works', !r.error)
  // 10. legitimate profile and consent flows (the server's operations)
  r = await as('service_role', null, `select consent_policy_version from public.chess_profiles where user_id = '${U_A}'`)
  record('V10 server can read a consent row (hasChessConsent)', !r.error && r.rows.length === 1 && r.rows[0].consent_policy_version === '2026-10-22-terms')
  r = await as('service_role', null, `insert into public.chess_profiles (user_id, account_type, consent_at, consent_policy_version) values ('${U_C}', 'adult', now(), '2026-12-03-terms')`)
  record('V10 server can record FIRST consent (insert)', !r.error, JSON.stringify(r.error || ''))
  r = await as('service_role', null, `insert into public.chess_profiles (user_id, account_type, consent_policy_version) values ('${U_C}', 'child', 'v')`)
  record('V10 a second insert for the same account is refused (unique) so the app can re-decide', !!r.error && r.error.code === '23505', JSON.stringify(r.error || ''))
  r = await as('service_role', null, `update public.chess_profiles set consent_at = now(), consent_policy_version = '2026-12-03-terms' where user_id = '${U_A}'`)
  record('V10 server can RENEW consent (update consent fields only)', !r.error && r.affected === 1, JSON.stringify(r.error || r.affected))
  r = await as('authenticated', U_A, `select consent_policy_version from public.chess_profiles`)
  record('V10 the signed-in user can read their own renewed consent', !r.error && r.rows.length === 1 && r.rows[0].consent_policy_version === '2026-12-03-terms')
  await db.exec(`delete from auth.users where id = '${U_C}'`)
  r = await db.query(`select count(*)::int n from public.chess_profiles where user_id = '${U_C}'`)
  record('V10 deleting an account still removes its profile (ON DELETE CASCADE unaffected by the trigger)', r.rows[0].n === 0)

  // ── 1b. Deployed-application compatibility (the exact statement shape the CURRENT app sends) ──
  // The deployed recordChessConsent() does supabase.from('chess_profiles').upsert({user_id, account_type, consent_at, consent_policy_version}),
  // which PostgREST executes as INSERT ... ON CONFLICT (user_id) DO UPDATE SET <all four columns> = EXCLUDED.<...>.
  const UPSERT = (uid, type, ver) => `insert into public.chess_profiles (account_type, consent_at, consent_policy_version, user_id) values ('${type}', now(), '${ver}', '${uid}') on conflict (user_id) do update set account_type = excluded.account_type, consent_at = excluded.consent_at, consent_policy_version = excluded.consent_policy_version`
  r = await as('service_role', null, UPSERT(U_C2, 'adult', 'v-new') )
  record('COMPAT deployed app: first consent via upsert (insert path) works', !r.error, JSON.stringify(r.error || ''))
  r = await as('service_role', null, UPSERT(U_C2, 'adult', 'v-renewed'))
  record('COMPAT deployed app: renewal via upsert with the SAME classification works', !r.error && true, JSON.stringify(r.error || ''))
  r = await as('service_role', null, `select consent_policy_version v from public.chess_profiles where user_id = '${U_C2}'`)
  record('COMPAT deployed app: the renewal was stored', !r.error && r.rows[0].v === 'v-renewed')
  r = await as('service_role', null, UPSERT(U_C2, 'child', 'v-x'))
  record('COMPAT deployed app: an upsert that tries to change the classification is REFUSED (the intended protection)', denied(r), JSON.stringify(r.error || r))
  r = await as('service_role', null, `select account_type from public.chess_profiles where user_id = '${U_C2}'`)
  record('COMPAT the refused upsert left the classification unchanged', r.rows[0].account_type === 'adult')
  r = await as('service_role', null, `select public.chess_ai_rate_limit_increment('${U_A}', 99, 3600) ok`); record('COMPAT deployed app: rate-limit RPC as the server still works', !r.error && r.rows[0].ok === true)
  r = await as('anon', null, `select count(*)::int n from public.puzzles where themes && array['fork','pin']::text[]`); record('COMPAT deployed app: guest puzzle read with PostgREST .overlaps() shape (&&) works', !r.error && r.rows[0].n === 2, JSON.stringify(r.error || r.rows))
  r = await as('anon', null, `select * from public.puzzles where themes @> array['fork']::text[] order by rating asc, id limit 1000 offset 0`); record('COMPAT deployed app: guest puzzle read with .contains() (@>) + order + range works', !r.error && r.rows.length === 1, JSON.stringify(r.error || r.rows.length))

  // ── 1c. Controlled classification correction (D1-a: administrative only, audited, trigger never disabled) ──
  const FIX = (uid, t, reason, admin, inv) => `select public.chess_admin_correct_classification('${uid}', '${t}', '${reason}', '${admin}'${inv === undefined ? '' : ', ' + inv})`
  for (const [role, uid] of [['anon', null], ['authenticated', U_B], ['service_role', null]]) {
    r = await as(role, uid, FIX(U_B, 'adult', 'Parent reported wrong option', 'admin-person'))
    record(`D1-a ${role} cannot execute the correction function`, denied(r), JSON.stringify(r.error || r))
  }
  r = await as('service_role', null, `insert into public.chess_profile_classification_log (user_id, previous_type, new_type, reason, corrected_by, consent_action) values ('${U_B}','child','adult','forged reason text','x-admin','kept')`)
  record('D1-a the server cannot forge an audit row', denied(r), JSON.stringify(r.error || r))
  r = await as('service_role', null, `select count(*)::int n from public.chess_profile_classification_log`); record('D1-a the server can READ the audit log (and nothing else)', !r.error && r.rows[0].n === 0)
  // a forged audit row from an EARLIER transaction does not unlock a later change (txid binding)
  await db.exec(`insert into public.chess_profile_classification_log (user_id, previous_type, new_type, reason, corrected_by, consent_action, txid) values ('${U_B}','child','adult','pre-planted audit row','owner-test','kept', 1)`)
  r = await as('service_role', null, `update public.chess_profiles set account_type = 'adult' where user_id = '${U_B}'`); record('D1-a a pre-planted audit row from another transaction does not unlock the change', denied(r), JSON.stringify(r.error || r))
  await db.exec(`alter table public.chess_profile_classification_log disable trigger chess_classification_log_append_only; delete from public.chess_profile_classification_log; alter table public.chess_profile_classification_log enable trigger chess_classification_log_append_only;`)
  r = await db.query(`select count(*)::int n from pg_trigger where tgrelid='public.chess_profiles'::regclass and tgname='chess_profiles_protect' and tgenabled='O'`)
  record('D1-a protection trigger is enabled before the correction', r.rows[0].n === 1)
  const bBefore = (await db.query(`select user_id, account_type, consent_at, consent_policy_version from public.chess_profiles where user_id='${U_B}'`)).rows[0]
  for (const [args, msg] of [[[U_B, 'adult', 'short', 'admin-person'], 'short reason'], [[U_B, 'adult', 'Parent reported wrong option', 'ab'], 'unnamed admin'], [[U_B, 'teen', 'Parent reported wrong option', 'admin-person'], 'bad type'], [[NIL, 'adult', 'Parent reported wrong option', 'admin-person'], 'unknown account'], [[U_B, 'child', 'Parent reported wrong option', 'admin-person'], 'no-op change']]) {
    let failed = false; try { await db.query(FIX(...args)) } catch { failed = true }
    record(`D1-a correction refused: ${msg}`, failed)
  }
  const logId = (await db.query(FIX(U_B, 'adult', 'Parent selected the wrong option at sign-up', 'owner-test-admin'))).rows[0].chess_admin_correct_classification
  const bAfter = (await db.query(`select user_id, account_type, consent_at, consent_policy_version from public.chess_profiles where user_id='${U_B}'`)).rows[0]
  record('D1-a authorised correction changes the classification', bAfter.account_type === 'adult' && bBefore.account_type === 'child')
  record('D1-a account identity preserved by a correction (same user_id)', bAfter.user_id === bBefore.user_id)
  record('D1-a consent is invalidated by default: version set to reconsent-required, consent_at kept', bAfter.consent_policy_version === 'reconsent-required' && String(bAfter.consent_at) === String(bBefore.consent_at))
  const log = (await db.query(`select * from public.chess_profile_classification_log where id='${logId}'`)).rows[0]
  record('D1-a audit row records account, previous and new classification, reason, administrator, time, session user, prior consent and the consent action',
    log.user_id === U_B && log.previous_type === 'child' && log.new_type === 'adult' && log.reason.length >= 10 && log.corrected_by === 'owner-test-admin' && !!log.corrected_at && !!log.db_session_user
      && String(log.previous_consent_at) === String(bBefore.consent_at) && log.previous_consent_policy_version === bBefore.consent_policy_version && log.consent_action === 'invalidated')
  for (const sql of [`update public.chess_profile_classification_log set reason = 'tampered tampered' where id='${logId}'`, `delete from public.chess_profile_classification_log where id='${logId}'`]) {
    let failed = false; try { await db.query(sql) } catch (e) { failed = /append-only/.test(e.message) }
    record('D1-a audit log is append-only even for the database owner (' + sql.split(' ')[0] + ')', failed)
  }
  r = await as('service_role', null, `update public.chess_profiles set account_type = 'child' where user_id = '${U_B}'`); record('D1-a after a correction the server still cannot change the classification', denied(r))
  r = await as('service_role', null, `select consent_policy_version v from public.chess_profiles where user_id = '${U_B}'`)
  record('D1-a hasChessConsent would now be false for the corrected account (stored version is not the current policy version)', r.rows[0].v !== '2026-12-03-terms')
  r = await as('service_role', null, UPSERT(U_B, 'child', 'v-re'))
  record('D1-a after correction the deployed app cannot re-assert the old classification (re-consent for the OLD type is refused)', denied(r))
  r = await as('service_role', null, UPSERT(U_B, 'adult', 'v-re'))
  record('D1-a after correction the account can re-consent for the corrected classification', !r.error, JSON.stringify(r.error || ''))
  const logId2 = (await db.query(FIX(U_A, 'child', 'Test correction keeping consent', 'owner-test-admin', 'false'))).rows[0].chess_admin_correct_classification
  r = await db.query(`select consent_policy_version v, (select consent_action from public.chess_profile_classification_log where id='${logId2}') a from public.chess_profiles where user_id='${U_A}'`)
  record('D1-a correction with p_invalidate_consent = false keeps the consent version and says so in the audit row', r.rows[0].v === '2026-12-03-terms' && r.rows[0].a === 'kept', JSON.stringify(r.rows))
  r = await db.query(`select count(*)::int n from pg_trigger where tgrelid='public.chess_profiles'::regclass and tgname='chess_profiles_protect' and tgenabled='O'`)
  record('D1-a the protection trigger was never disabled by a correction', r.rows[0].n === 1)
  await db.exec(`delete from auth.users where id = '${U_B}'`)
  r = await db.query(`select count(*)::int n from public.chess_profile_classification_log where user_id = '${U_B}'`)
  record('D1-a audit history survives deletion of the account (no foreign key)', r.rows[0].n >= 1)
  await db.exec(`insert into auth.users (id, email) values ('${U_B}','b@test.invalid')`) // restore for later tests

  // ── 2. Usage-control migration (D1-d) ──
  try { await db.exec(USAGE); record('usage-control migration applies cleanly (incl. its own assertions)', true) } catch (e) { record('usage-control migration applies cleanly', false, e.message); throw e }
  try { await db.exec(USAGE); record('usage-control migration is idempotent', true) } catch (e) { record('usage-control migration is idempotent', false, e.message) }
  const H1 = 'a'.repeat(64), H2 = 'b'.repeat(64), H3 = 'c'.repeat(64), H4 = 'd'.repeat(64), H5 = 'e'.repeat(64)
  const begin = (uid, route, hash, h = 3, d = 5, c = 2, lease = 120, dup = 20, m = 100) =>
    as('service_role', null, `select * from public.chess_ai_begin('${uid}', '${route}', '${hash}', 1000, ${m}, ${h}, ${d}, ${c}, ${lease}, ${dup})`)
  const finish = (id, status) => as('service_role', null, `select public.chess_ai_finish('${id}', '${status}', 100, 50)`)

  for (const [role, uid] of [['anon', null], ['authenticated', U_A]]) {
    r = await as(role, uid, `select * from public.chess_ai_begin('${U_A}','game-lessons','${H1}',1,1,1,1,1,1,1)`); record(`D1-d ${role} cannot execute chess_ai_begin`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `select public.chess_ai_finish('${NIL}','ok',1,1)`); record(`D1-d ${role} cannot execute chess_ai_finish`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `select * from public.chess_ai_requests`); record(`D1-d ${role} cannot read usage records`, denied(r), JSON.stringify(r.error || r))
    r = await as(role, uid, `delete from public.chess_ai_requests`); record(`D1-d ${role} cannot delete usage records`, denied(r), JSON.stringify(r.error || r))
  }
  r = await begin(U_A, 'game-lessons', H1); const id1 = r.rows && r.rows[0] && r.rows[0].request_id
  record('D1-d first request is allowed and gets an id', !r.error && r.rows[0].allowed === true && !!id1, JSON.stringify(r.error || r.rows))
  r = await begin(U_A, 'game-lessons', H1); record('D1-d identical request while running is refused as duplicate', r.rows[0].allowed === false && r.rows[0].reason === 'duplicate', JSON.stringify(r.rows))
  r = await begin(U_A, 'game-lessons', H2); const id2 = r.rows[0].request_id
  record('D1-d second distinct request allowed (concurrency 2)', r.rows[0].allowed === true)
  r = await begin(U_A, 'extract-scoresheet', H3); record('D1-d third in-flight request refused: concurrent limit (shared across routes)', r.rows[0].allowed === false && r.rows[0].reason === 'concurrent', JSON.stringify(r.rows))
  await finish(id1, 'ok'); await finish(id2, 'error')
  r = await begin(U_A, 'game-lessons', H1); record('D1-d identical request right after a SUCCESS is refused (duplicate window)', r.rows[0].reason === 'duplicate', JSON.stringify(r.rows))
  r = await begin(U_A, 'game-lessons', H2); const id3 = r.rows[0].request_id
  record('D1-d identical request after an ERROR is allowed (a failed call may be retried)', r.rows[0].allowed === true, JSON.stringify(r.rows))
  await finish(id3, 'ok')
  r = await begin(U_A, 'game-lessons', H4); record('D1-d hourly limit: 4th game-lessons request in an hour refused (limit 3)', r.rows[0].allowed === false && r.rows[0].reason === 'hourly_limit' && r.rows[0].retry_after > 0, JSON.stringify(r.rows))
  r = await begin(U_A, 'extract-scoresheet', H5); const id5 = r.rows[0].request_id
  record('D1-d limits are PER ROUTE: scoresheet still allowed after lessons limit', r.rows[0].allowed === true, JSON.stringify(r.rows))
  await finish(id5, 'ok')
  r = await begin(U_B, 'extract-scoresheet', 'a1'.repeat(32), 3, 5, 2, 120, 20, 1); r = await begin(U_B, 'extract-scoresheet', 'a2'.repeat(32), 3, 5, 2, 120, 20, 1)
  record('D1-d per-MINUTE limit: the 2nd request inside a minute is refused when the limit is 1', r.rows[0].allowed === false && r.rows[0].reason === 'minute_limit' && r.rows[0].retry_after > 0, JSON.stringify(r.rows))
  await db.exec(`delete from public.chess_ai_requests where user_id = '${U_B}'`)
  r = await begin(U_B, 'game-lessons', H1); record('D1-d limits are PER ACCOUNT: another account is unaffected', r.rows[0].allowed === true, JSON.stringify(r.rows))
  // daily limit: age the hourly rows so only the daily window counts
  await db.exec(`update public.chess_ai_requests set started_at = now() - interval '3 hours' where user_id = '${U_A}'`)
  r = await begin(U_A, 'game-lessons', 'f'.repeat(64), 3, 5); record('D1-d after the hour passes requests are allowed again (hourly window rolls)', r.rows[0].allowed === true, JSON.stringify(r.rows))
  await finish(r.rows[0].request_id, 'ok')
  r = await begin(U_A, 'game-lessons', '1'.repeat(64), 3, 4); record('D1-d daily limit: refused once the daily total is reached (limit 4, 4 already used today)', r.rows[0].allowed === false && r.rows[0].reason === 'daily_limit', JSON.stringify(r.rows))
  // lease expiry: a request that never finished stops blocking
  await db.exec(`delete from public.chess_ai_requests where user_id = '${U_B}'`)
  await begin(U_B, 'game-lessons', '2'.repeat(64)); await begin(U_B, 'game-lessons', '3'.repeat(64))
  r = await begin(U_B, 'extract-scoresheet', '4'.repeat(64)); const blocked = r.rows[0].reason === 'concurrent'
  await db.exec(`update public.chess_ai_requests set started_at = now() - interval '10 minutes' where user_id = '${U_B}' and status = 'running'`)
  r = await begin(U_B, 'extract-scoresheet', '4'.repeat(64)); record('D1-d a dead request (lease expired) stops blocking; it is recorded as timeout', blocked && r.rows[0].allowed === true, JSON.stringify(r.rows))
  const t = (await db.query(`select count(*)::int n from public.chess_ai_requests where user_id = '${U_B}' and status = 'timeout'`)).rows[0].n
  record('D1-d expired leases are marked timeout (kept for usage tracking)', t === 2, 'timeouts=' + t)
  r = await finish(id1, 'ok'); record('D1-d finishing an already-finished request is a no-op', !r.error)
  r = await as('service_role', null, `select status, input_tokens, output_tokens from public.chess_ai_requests where id = '${id3}'`)
  record('D1-d token usage is recorded on finish', r.rows[0].status === 'ok' && r.rows[0].input_tokens === 100 && r.rows[0].output_tokens === 50, JSON.stringify(r.rows))
  r = await begin(U_A, 'bad-route', H1); record('D1-d unknown route is refused as invalid', r.rows && r.rows[0].reason === 'invalid', JSON.stringify(r.error || r.rows))
  await db.exec(`insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, started_at, status) values ('${U_C}', 'game-lessons', '${'9'.repeat(64)}', 1, now() - interval '100 days', 'ok')`).catch(() => {})
  await db.exec(`insert into auth.users (id, email) values ('${U_C}','c@test.invalid') on conflict do nothing; insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, started_at, status) values ('${U_C}', 'game-lessons', '${'9'.repeat(64)}', 1, now() - interval '100 days', 'ok')`)
  await begin(U_C, 'game-lessons', '8'.repeat(64))
  r = await as('service_role', null, `select count(*)::int n from public.chess_ai_requests where user_id = '${U_C}' and started_at < now() - interval '90 days'`)
  record('D1-d retention: rows older than 90 days are deleted on the account\'s next request', r.rows[0].n === 0, JSON.stringify(r.rows))

  // ── 3. Recovery: forward recovery restores legitimate access without reopening; emergency revert is guarded ──
  const snapA = await snapshot()
  try {
    await db.exec(`revoke all on table public.puzzles from anon, authenticated; revoke all on table public.chess_profiles from service_role; revoke execute on function public.chess_ai_rate_limit_increment(uuid,int,int) from service_role; drop policy puzzles_public_read on public.puzzles;`)
    r = await as('anon', null, 'select 1 from public.puzzles limit 1')
    const broken1 = !!r.error
    r = await as('service_role', null, 'select 1 from public.chess_profiles limit 1')
    const broken2 = !!r.error
    record('RECOVERY setup: simulated breakage (guests lose puzzles, server loses profiles access)', broken1 && broken2)
    await db.exec(RECOVER)
    r = await as('anon', null, 'select count(*)::int n from public.puzzles'); record('RECOVERY forward script restores guest puzzle reading', !r.error && r.rows[0].n === 3, JSON.stringify(r.error || r.rows))
    r = await as('service_role', null, 'select count(*)::int n from public.chess_profiles'); record('RECOVERY forward script restores server access', !r.error)
    r = await as('service_role', null, `select public.chess_ai_rate_limit_increment('${U_A}', 99, 3600) ok`); record('RECOVERY forward script restores server EXECUTE on the function', !r.error)
    r = await as('anon', null, 'select 1 from public.chess_profiles limit 1'); record('RECOVERY forward script does NOT reopen chess_profiles to anon', denied(r))
    r = await as('anon', null, `delete from public.puzzles where lichess_puzzle_id = 'nope'`); record('RECOVERY forward script does NOT give anon write access to puzzles', denied(r))
    r = await as('anon', null, `select public.chess_ai_rate_limit_increment('${U_A}', 1, 1)`); record('RECOVERY forward script does NOT give anon the function', denied(r))
    await db.exec(`revoke all on table public.puzzles from authenticated; grant all on table public.puzzles to authenticated;`)
    await db.exec(RECOVER)
    r = await as('authenticated', U_A, `update public.puzzles set rating = rating`); record('RECOVERY forward script REMOVES a client write grant it finds (it re-closes, never keeps open)', denied(r))
    await db.exec(`alter function public.chess_ai_rate_limit_increment(uuid, int, int) set search_path = public`)
    let refused = false
    try { await db.exec(RECOVER) } catch (e) { refused = /empty search_path/.test(e.message); await db.exec('rollback;') }
    record('RECOVERY forward script refuses to finish if the function search_path invariant is broken (self-check)', refused)
    await db.exec(`alter function public.chess_ai_rate_limit_increment(uuid, int, int) set search_path = ''`)
    await db.exec(CONTAIN)
  } catch (e) { record('forward recovery cycle', false, e.message) }

  try {
    let guard = false
    try { await db.exec(REVERT) } catch (e) { guard = /REFUSED/.test(e.message) }
    record('EMERGENCY REVERT refuses to run without the explicit confirmation setting', guard)
    r = await as('anon', null, 'select 1 from public.chess_profiles limit 1'); record('...and the exposure stayed closed after the refused attempt', denied(r))
    await db.exec(`set d1.confirm_reopen = 'I_ACCEPT_PUBLIC_EXPOSURE';`)
    let guard2 = false
    try { await db.exec(REVERT) } catch (e) { guard2 = /REFUSED/.test(e.message) }
    record('EMERGENCY REVERT still refuses when only d1.confirm_reopen is set (no approval or assessment reference)', guard2)
    await db.exec(`set d1.business_approval_ref = 'APPROVAL-TEST-0001'; set d1.security_assessment_ref = 'ASSESS-TEST-0001';`)
    await db.exec(REVERT)
    await db.exec(`reset d1.confirm_reopen; reset d1.business_approval_ref; reset d1.security_assessment_ref;`)
    r = await as('anon', null, 'select 1 from public.chess_profiles limit 1'); record('EMERGENCY REVERT (confirmed) restores the recorded pre-fix state, as documented (anon reads again)', !r.error)
    r = await as('service_role', null, `update public.chess_profiles set account_type = case when account_type = 'adult' then 'child' else 'adult' end where user_id = '${U_A}'`); record('EMERGENCY REVERT leaves the classification trigger in place (even the server role cannot change the classification)', denied(r))
    const snapB = await snapshot()
    record('EMERGENCY REVERT changes no data', snapA.p === snapB.p && snapA.z === snapB.z)
    await db.exec(CONTAIN)
    r = await as('anon', null, 'select 1 from public.chess_profiles limit 1'); record('re-applying the containment migration closes the exposure again', denied(r), JSON.stringify(r.error || r.rows))
  } catch (e) { record('emergency revert cycle', false, e.message) }

  fs.writeFileSync(outPath, JSON.stringify({ ranAt: new Date().toISOString(), engine: (await db.query('select version() v')).rows[0].v, total: results.length, failures, results }, null, 1))
  console.log(`\n${results.length - failures}/${results.length} passed, ${failures} failed`)
  process.exit(failures ? 1 : 0)
}
main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2) })

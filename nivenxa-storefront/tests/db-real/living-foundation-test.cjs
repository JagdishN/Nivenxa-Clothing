/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Financial and identity foundation (supabase/proposed/20261210100000_living_foundation_identity_regional_ledger.sql): executable tests on REAL PostgreSQL, LOCAL ONLY, synthetic data.
// Covers security (RLS, privileges, append-only), identity and membership, regional configuration, the balanced ledger (atomic posting, balance, idempotency, concurrency, locks, reversal, audit),
// the ordinary / capital / prepaid expense examples with statements, legacy backfill, and negative controls. NOT Supabase (no Auth service, no PostgREST).
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-foundation-test.cjs [results.json]
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..')
const MIGFILE = '20261210100000_living_foundation_identity_regional_ledger.sql'
const MIG = fs.readFileSync(path.join(repo, 'supabase', 'proposed', MIGFILE), 'utf8')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = 'nivenxa_baseline_production'
const out = process.argv[2]
const results = []; let fails = 0; const evidence = {}
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { adminA: uid(1), treasA: uid(2), owner1: uid(3), owner2: uid(4), tenant1: uid(5), adminB: uid(6), outsider: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002', FB = 'fb000000-0000-4000-8000-0000000000b1'
const num = (x) => Number(x)

async function sc(db) { const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c }
async function create(name) {
  const a = new Client({ connectionString: BASE }); await a.connect()
  await a.query(`drop database if exists ${name} with (force)`); await a.query(`create database ${name} template ${TEMPLATE} encoding 'UTF8'`); await a.end()
  return sc(name)
}
async function seedLegacy(c) {
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$4,'101'),($2,$4,'102'),($3,$5,'201')`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.adminA, U.treasA, U.owner1, U.owner2, U.adminB, A, F1, F2, B])
}
async function fresh(name, mig = MIG) { const c = await create(name); await seedLegacy(c); if (mig) await c.query(mig); return c }
// run fn as a signed-in user inside one transaction, ALWAYS rolled back
async function as(c, user, fn, role = 'authenticated') {
  await c.query('begin'); await c.query(`set local role ${role}`); if (user) await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user]); await c.query(`select set_config('request.jwt.claim.role', $1, true)`, [role])
  try { return await fn() } finally { await c.query('rollback') }
}
// same, but COMMITTED
async function commitAs(c, user, fn) {
  await c.query('begin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user])
  try { const r = await fn(); await c.query('commit'); return r } catch (e) { await c.query('rollback'); throw e }
}
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
// a failing statement aborts the transaction: tests that expect an error and then read again use this
const errTx = async (c, fn) => {
  let inTx = true
  try { await c.query('savepoint s1') } catch (e) { if (e.code === '25P01') inTx = false; else throw e }
  try { await fn(); if (inTx) await c.query('release savepoint s1'); return null } catch (e) { if (inTx) await c.query('rollback to savepoint s1'); return e }
}
const q = async (c, sql, p) => (await c.query(sql, p)).rows
const one = async (c, sql, p) => (await q(c, sql, p))[0]
// apartment-level statement views are manager-only: read them as the administrator (rolled back)
const vq = (sql, p) => as(cur(), U.adminA, () => q(cur(), sql, p))
const vone = async (sql, p) => (await vq(sql, p))[0]
let curClient = null
const cur = () => curClient
const post = (c, a, key, date, entries, kind = 'adjustment', desc = 'test') => c.query('select public.fnd_post_transaction($1,$2,$3,$4,$5,null,null,$6::jsonb) as r', [a, key, date, kind, desc, JSON.stringify(entries)]).then((x) => x.rows[0].r)
const dr = (account, amount, extra = {}) => ({ account, side: 'debit', amount, ...extra })
const cr = (account, amount, extra = {}) => ({ account, side: 'credit', amount, ...extra })
async function racer(db, user) { const x = await sc(db); await x.query('set role authenticated'); await x.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user]); return x }

;(async () => {
  console.log('== Financial and identity foundation on real PostgreSQL (local) ==')
  const a0 = new Client({ connectionString: BASE }); await a0.connect(); const pgv = (await a0.query('show server_version')).rows[0].server_version; await a0.end()

  // ═════════ I. Migration shape and security ═════════
  let c = await create('fnd_main'); await seedLegacy(c); curClient = c
  const legacyFp = async () => (await one(c, `select md5(coalesce(string_agg(t::text, '|' order by id), '')) m from (select id, user_id, apartment_id, role, flat_id from public.living_memberships) t`)).m
  const flatsFp = async () => (await one(c, `select md5(coalesce(string_agg(t::text, '|' order by id), '')) m from (select id, apartment_id, flat_no, owner_name from public.living_flats) t`)).m
  const lm0 = await legacyFp(), lf0 = await flatsFp(), lines0 = (await one(c, `select md5(coalesce(string_agg(line_items::text, '|' order by id), '')) m from public.living_maintenance_months`)).m
  await c.query(MIG)
  rec('MIGRATION: applies cleanly in one transaction; 19 foundation tables, 5 views', (await one(c, `select count(*)::int n from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\\_%' and relkind = 'r'`)).n === 19 && (await one(c, `select count(*)::int n from pg_class where relnamespace = 'public'::regnamespace and relname like 'fnd\\_v\\_%' and relkind = 'v'`)).n === 5)
  rec('MIGRATION: legacy memberships, flats and the JSON line items are byte-for-byte unchanged (nothing historical is touched)', (await legacyFp()) === lm0 && (await flatsFp()) === lf0 && (await one(c, `select md5(coalesce(string_agg(line_items::text, '|' order by id), '')) m from public.living_maintenance_months`)).m === lines0)
  const again = await errTx(c, () => c.query(MIG)); await c.query('rollback').catch(() => {}); rec('MIGRATION: refuses a second run (precondition), changing nothing', again && /precondition/.test(again.message), again && again.message)
  const sec = await one(c, `select
      (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname like 'fnd\\_%' and relkind='r' and not relrowsecurity) no_rls,
      (select count(*)::int from pg_class c where c.relnamespace='public'::regnamespace and c.relname like 'fnd\\_%' and c.relkind='r' and has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')) anon_priv,
      (select count(*)::int from pg_class c where c.relnamespace='public'::regnamespace and c.relname like 'fnd\\_%' and c.relkind='r' and has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')) auth_write,
      (select count(*)::int from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'fnd\\_%' and p.prosecdef and coalesce(p.proconfig,'{}'::text[]) <> array['search_path=""']) definer_bad,
      (select count(*)::int from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'fnd\\_%' and has_function_privilege('anon', p.oid, 'EXECUTE')) anon_fn`)
  rec('SECURITY: RLS on every table; anon has no table or function privilege; authenticated cannot INSERT/UPDATE/DELETE/TRUNCATE any foundation table; every SECURITY DEFINER function has an empty search_path', sec.no_rls === 0 && sec.anon_priv === 0 && sec.auth_write === 0 && sec.definer_bad === 0 && sec.anon_fn === 0, JSON.stringify(sec))
  const views = await q(c, `select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relname like 'fnd\\_v\\_%' and c.relkind='v' and not coalesce((select option_value = 'true' from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), false)`)
  rec('SECURITY: every view is SECURITY INVOKER (the caller\'s row-level security applies, no view bypasses it)', views.length === 0, JSON.stringify(views))

  // legacy admin backfills; then initialise A
  let r = await as(c, U.owner1, () => err(() => c.query('select public.fnd_backfill_from_legacy($1)', [A]))); rec('BACKFILL: a legacy OWNER cannot run it (42501)', r && r.code === '42501', r && r.code)
  r = await as(c, U.adminB, () => err(() => c.query('select public.fnd_backfill_from_legacy($1)', [A]))); rec('BACKFILL: the admin of ANOTHER apartment cannot run it (42501)', r && r.code === '42501', r && r.code)
  const bf = await commitAs(c, U.adminA, async () => (await one(c, 'select public.fnd_backfill_from_legacy($1) r', [A])).r)
  rec('BACKFILL: 4 legacy memberships become 4 identity memberships, 2 management roles, 2 owner relationships and 2 responsibility rows', bf.memberships === 4 && bf.roles === 2 && bf.relationships === 2 && bf.responsibility === 2, JSON.stringify(bf))
  const bf2 = await commitAs(c, U.adminA, async () => (await one(c, 'select public.fnd_backfill_from_legacy($1) r', [A])).r)
  rec('BACKFILL: idempotent (second run creates nothing); legacy rows still unchanged', bf2.memberships === 0 && bf2.roles === 0 && bf2.relationships === 0 && (await legacyFp()) === lm0, JSON.stringify(bf2))
  await commitAs(c, U.adminB, async () => c.query('select public.fnd_backfill_from_legacy($1)', [B]))

  // ═════════ II. Regional configuration ═════════
  r = await as(c, U.owner1, () => err(() => c.query('select public.fnd_apply_regional_template($1)', [A]))); rec('REGIONAL: a resident cannot apply or change configuration (42501)', r && r.code === '42501', r && r.code)
  await commitAs(c, U.adminA, async () => { await c.query(`select public.fnd_apply_regional_template($1, 'IN', '2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) })
  const s = await one(c, `select * from public.fnd_settings_on($1, '2026-12-01')`, [A])
  rec('REGIONAL: the India template (applied once, data not code) gives INR, Asia/Kolkata, financial year from 1 April, en / en-IN, sq ft, litre and UPI among the payment methods', s.country_code === 'IN' && s.currency_code === 'INR' && s.timezone === 'Asia/Kolkata' && s.fy_start_month === 4 && s.fy_start_day === 1 && s.default_language === 'en' && s.display_locale === 'en-IN' && s.area_unit === 'sq_ft' && s.water_unit === 'litre' && s.payment_methods.includes('upi'), JSON.stringify(s))
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_apply_regional_template($1)`, [A]))); rec('REGIONAL: the template applies to NEW apartments only (a second call is refused, 55000)', r && r.code === '55000', r && r.code)
  const fnSrc = (await one(c, `select string_agg(prosrc, ' ') s from pg_proc where pronamespace='public'::regnamespace and proname like 'fnd\\_%' and proname <> 'fnd_init_apartment'`)).s
  rec('REGIONAL: no currency, country, time zone or payment method is hard-coded in any foundation function (India exists only as template data)', !/INR|Asia\/Kolkata|'IN'|UPI|upi/.test(fnSrc.replace('fnd_apply_regional_template', '')), (fnSrc.match(/INR|Asia\/Kolkata|'IN'|UPI|upi/) || [])[0])
  await commitAs(c, U.adminB, async () => { await c.query(`select public.fnd_set_regional_config($1, '2026-01-01', 'JP', 'JPY', 'Asia/Tokyo', 4, 1, 'ja', 'ja-JP', 'sq_m', 'kilolitre', array['bank_transfer'])`, [B]); await c.query('select public.fnd_init_apartment($1)', [B]) })
  const sB = await one(c, `select * from public.fnd_settings_on($1, '2026-06-01')`, [B]); rec('REGIONAL: another apartment can be configured for another country and currency (JPY, Tokyo, metric)', sB.currency_code === 'JPY' && sB.timezone === 'Asia/Tokyo' && sB.area_unit === 'sq_m')
  r = await as(c, U.adminB, async () => ({ jp: await errTx(c, () => post(c, B, 'jp-1', '2026-06-01', [dr('BANK', '10.50'), cr('MAINT_INCOME', '10.50')])), ok: await post(c, B, 'jp-2', '2026-06-01', [dr('BANK', 1000), cr('MAINT_INCOME', 1000)]) }))
  rec('PRECISION: yen has 0 decimals: 10.50 is refused (22023), 1000 accepted', r.jp && r.jp.code === '22023' && r.ok.replayed === false, JSON.stringify({ code: r.jp && r.jp.code }))
  r = await as(c, U.adminA, async () => ({ inr: await errTx(c, () => post(c, A, 'p-1', '2026-12-02', [dr('BANK', '10.005'), cr('MAINT_INCOME', '10.005')])), okp: await post(c, A, 'p-2', '2026-12-02', [dr('BANK', '10.05'), cr('MAINT_INCOME', '10.05')]) }))
  rec('PRECISION: rupees have 2 decimals: 10.005 is refused (22023), 10.05 accepted', r.inr && r.inr.code === '22023' && r.okp.replayed === false, r.inr && r.inr.code)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_post_transaction($1,'nocfg','2026-03-15','adjustment','x',null,null,$2::jsonb)`, [A, JSON.stringify([dr('BANK', 1), cr('MAINT_INCOME', 1)])])))
  rec('REGIONAL: posting before any configuration is effective (March, config starts 1 April) is refused (55000)', r && r.code === '55000', r && r.code)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_set_regional_config($1, '2026-13-45', 'IN','INR','Mars/Olympus',4,1,'en','en-IN','sq_ft','litre',array['upi'])`, [A]))); rec('REGIONAL: an invalid date is refused', !!r, 'no error')
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_set_regional_config($1, '2027-01-01', 'IN','INR','Mars/Olympus',4,1,'en','en-IN','sq_ft','litre',array['upi'])`, [A]))); rec('REGIONAL: an unknown IANA time zone is refused (22023)', r && r.code === '22023', r && r.code)

  // ═════════ III. Identity ═════════
  r = await as(c, U.owner1, async () => ({ mems: (await q(c, 'select user_id from public.fnd_memberships')).map((x) => x.user_id), roles: (await q(c, 'select 1 from public.fnd_management_roles')).length, inv: (await q(c, 'select 1 from public.fnd_invitations')).length, prof: (await q(c, 'select user_id from public.fnd_user_profiles')).length }))
  rec('RLS (identity): a resident sees only their OWN membership and profile, no management roles or invitations', r.mems.length === 1 && r.mems[0] === U.owner1 && r.prof === 1 && r.inv === 0, JSON.stringify(r))
  r = await as(c, U.adminA, async () => (await q(c, 'select distinct apartment_id from public.fnd_memberships')).map((x) => x.apartment_id))
  rec('RLS (identity): an administrator sees all memberships of THEIR apartment and none of another', r.length === 1 && r[0] === A, JSON.stringify(r))
  r = await as(c, U.outsider, async () => (await q(c, 'select 1 from public.fnd_memberships')).length + (await q(c, 'select 1 from public.fnd_apartment_settings')).length + (await q(c, 'select 1 from public.fnd_ledger_accounts')).length); rec('RLS: a user with no membership sees nothing', r === 0, r)
  r = await as(c, null, () => err(() => c.query('select count(*) from public.fnd_memberships')), 'anon'); rec('RLS: anon is refused outright (42501)', r && r.code === '42501', r && r.code)
  // multiple apartments per user, multiple residents per flat, historical responsibility
  const inv = await commitAs(c, U.adminA, async () => (await one(c, `select public.fnd_invite($1, 'Tenant1@Example.Invalid', $2, 'tenant', null) r`, [A, F1])).r)
  const stored = await one(c, 'select token_hash, email from public.fnd_invitations where id = $1', [inv.invitation_id])
  rec('INVITE: an administrator invites by email; the token is returned once and only its SHA-256 is stored; the email is normalised', stored.token_hash !== inv.token && stored.token_hash === crypto.createHash('sha256').update(inv.token).digest('hex') && stored.email === 'tenant1@example.invalid', JSON.stringify(stored).slice(0, 120))
  r = await as(c, U.owner1, () => err(() => c.query(`select public.fnd_invite($1, 'z@example.invalid', $2, 'tenant', null)`, [A, F1]))); rec('INVITE: a resident cannot invite (42501)', r && r.code === '42501', r && r.code)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_invite($1, 'z@example.invalid', $2, 'tenant', null)`, [A, FB]))); rec('INVITE: a flat of ANOTHER apartment cannot be offered (22023)', r && r.code === '22023', r && r.code)
  r = await as(c, U.owner2, () => err(() => c.query('select public.fnd_accept_invitation($1)', [inv.token]))); rec('INVITE: accepting with the WRONG signed-in email is refused (42501)', r && r.code === '42501', r && r.code)
  r = await as(c, U.tenant1, () => err(() => c.query('select public.fnd_accept_invitation($1)', ['not-the-token']))); rec('INVITE: a wrong token is refused (22023)', r && r.code === '22023', r && r.code)
  const acc = await commitAs(c, U.tenant1, async () => (await one(c, 'select public.fnd_accept_invitation($1) r', [inv.token])).r)
  rec('INVITE: the right email accepts: a membership and a TENANT relationship to flat 101 exist', !!acc.membership_id && (await one(c, `select count(*)::int n from public.fnd_flat_relationships where membership_id = $1 and flat_id = $2 and relationship = 'tenant'`, [acc.membership_id, F1])).n === 1)
  r = await as(c, U.tenant1, () => err(() => c.query('select public.fnd_accept_invitation($1)', [inv.token]))); rec('INVITE: the token is single-use (second acceptance 22023)', r && r.code === '22023', r && r.code)
  r = await as(c, U.tenant1, async () => (await q(c, 'select distinct flat_id from public.fnd_flat_relationships')).map((x) => x.flat_id)); rec('RLS: several authorised residents per flat (owner and tenant of 101); the tenant sees relationships of 101 only', r.length === 1 && r[0] === F1, JSON.stringify(r))
  const inv2 = await commitAs(c, U.adminA, async () => (await one(c, `select public.fnd_invite($1, 'late@example.invalid', null, null, 'auditor', 0) r`, [A])).r)
  await c.query(`update public.fnd_invitations set expires_at = now() - interval '1 minute' where id = $1`, [inv2.invitation_id])
  await c.query(`insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000009', 'late@example.invalid')`)
  r = await as(c, '99999999-0000-4000-8000-000000000009', () => err(() => c.query('select public.fnd_accept_invitation($1)', [inv2.token]))); rec('INVITE: an expired invitation is refused (22023)', r && r.code === '22023', r && r.code)
  const inv3 = await commitAs(c, U.adminA, async () => (await one(c, `select public.fnd_invite($1, 'rev@example.invalid', null, null, 'auditor') r`, [A])).r)
  await commitAs(c, U.adminA, async () => c.query('select public.fnd_revoke_invitation($1)', [inv3.invitation_id]))
  await c.query(`insert into auth.users (id, email) values ('88888888-0000-4000-8000-000000000008', 'rev@example.invalid')`)
  r = await as(c, '88888888-0000-4000-8000-000000000008', () => err(() => c.query('select public.fnd_accept_invitation($1)', [inv3.token]))); rec('INVITE: a revoked invitation can no longer be accepted (22023)', r && r.code === '22023', r && r.code)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_invite($1, 'tenant1@example.invalid', $2, 'tenant', null)`, [A, F1]).then(() => c.query(`select public.fnd_invite($1, 'tenant1@example.invalid', $2, 'tenant', null)`, [A, F1])))); rec('INVITE: two pending invitations for the same email and flat are refused (unique)', r && r.code === '23505', r && r.code)
  // exclusion constraints and tenant isolation
  const mem1 = (await one(c, `select id from public.fnd_memberships where user_id = $1 and apartment_id = $2`, [U.owner1, A])).id
  r = await errTx(c, () => c.query(`insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2)`, [U.owner1, A])); rec('INTEGRITY: a second overlapping membership of the same user in the same apartment is refused by the database (23P01)', r && r.code === '23P01', r && r.code)
  await c.query('begin'); r = await errTx(c, () => c.query(`insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship) values ($1,$2,$3,'family')`, [A, FB, mem1])); await c.query('rollback'); rec('TENANT ISOLATION: a flat of apartment B cannot be linked to a membership of apartment A (composite foreign key, 23503)', r && r.code === '23503', r && r.code)
  await c.query('begin'); r = await errTx(c, () => c.query(`insert into public.fnd_flat_relationships (apartment_id, flat_id, membership_id, relationship) values ($1,$2,$3,'family')`, [B, F1, mem1])); await c.query('rollback'); rec('TENANT ISOLATION: a membership of A cannot be used under apartment B, nor a flat under the wrong apartment (23503)', r && r.code === '23503', r && r.code)
  r = await errTx(c, () => c.query(`insert into public.fnd_flat_responsibility (apartment_id, flat_id, membership_id, basis) values ($1,$2,$3,'owner')`, [A, F1, mem1])); rec('INTEGRITY: only ONE financially responsible party per flat at a time (overlap refused, 23P01)', r && r.code === '23P01', r && r.code)
  const memT = acc.membership_id
  await c.query(`update public.fnd_flat_responsibility set valid_during = daterange(lower(valid_during), current_date + 30, '[)') where flat_id = $1`, [F1])
  r = await errTx(c, () => c.query(`insert into public.fnd_flat_responsibility (apartment_id, flat_id, membership_id, basis, valid_during) values ($1,$2,$3,'tenant', daterange(current_date + 30, null, '[)'))`, [A, F1, memT])); rec('HISTORY: responsibility can change over time without losing the past (owner until a date, tenant from that date: 2 rows for the flat)', !r && (await one(c, 'select count(*)::int n from public.fnd_flat_responsibility where flat_id = $1', [F1])).n === 2, r && r.message)
  const multi = await one(c, `insert into public.fnd_memberships (user_id, apartment_id) values ($1,$2) returning id`, [U.owner1, B])
  rec('IDENTITY: one user can belong to several apartments (owner1 in A and B)', (await one(c, `select count(distinct apartment_id)::int n from public.fnd_memberships where user_id = $1`, [U.owner1])).n === 2 && !!multi.id)
  r = await as(c, U.owner1, async () => (await q(c, 'select distinct apartment_id from public.fnd_memberships where user_id = auth.uid()')).length); rec('RLS: the multi-apartment user sees both of their own memberships', r === 2, r)
  await c.query(`insert into public.fnd_blocks (apartment_id, code, name) values ($1,'T1','Tower 1')`, [A]); const blk = (await one(c, `select id from public.fnd_blocks where code='T1'`)).id
  r = await errTx(c, () => c.query(`insert into public.fnd_flat_details (flat_id, apartment_id, block_id) values ($1,$2,$3)`, [F1, A, blk])); rec('IDENTITY: blocks are optional; a flat may be placed in a block of its own apartment', !r, r && r.message)
  await c.query('begin'); r = await errTx(c, () => c.query(`insert into public.fnd_flat_details (flat_id, apartment_id, block_id) values ($1,$2,$3)`, [FB, B, blk])); await c.query('rollback'); rec('TENANT ISOLATION: a block of apartment A cannot hold a flat of apartment B (23503)', r && r.code === '23503', r && r.code)
  // revocation
  r = await as(c, U.owner2, () => err(() => c.query('select public.fnd_revoke_membership($1, $2)', [mem1, 'x']))); rec('REVOKE: a resident cannot revoke anyone (42501)', r && r.code === '42501', r && r.code)
  const admMem = (await one(c, `select m.id from public.fnd_memberships m join public.fnd_management_roles r on r.membership_id = m.id where m.user_id = $1 and m.apartment_id = $2 and r.role = 'admin'`, [U.adminA, A])).id
  r = await as(c, U.adminA, () => err(() => c.query('select public.fnd_revoke_membership($1, $2)', [admMem, 'oops']))); rec('REVOKE: the LAST administrator cannot be revoked (55000)', r && r.code === '55000', r && r.code)
  const relBefore = (await one(c, 'select count(*)::int n from public.fnd_flat_relationships where membership_id = $1', [mem1])).n
  await commitAs(c, U.adminA, async () => c.query('select public.fnd_revoke_membership($1, $2)', [mem1, 'moved out']))
  r = await as(c, U.owner1, async () => (await q(c, 'select 1 from public.fnd_ledger_accounts where apartment_id = $1', [A])).length + (await q(c, 'select 1 from public.fnd_flat_relationships where apartment_id = $1', [A])).length)
  rec('REVOKE: access ends immediately (the revoked user now sees nothing in apartment A) while their apartment-B membership is unaffected', r === 0 && (await as(c, U.owner1, async () => (await q(c, 'select 1 from public.fnd_ledger_accounts where apartment_id = $1', [B])).length)) > 0, r)
  rec('REVOKE: history is preserved (relationship rows still exist, now closed; membership marked revoked with a reason)', (await one(c, 'select count(*)::int n from public.fnd_flat_relationships where membership_id = $1', [mem1])).n === relBefore && (await one(c, 'select status, revoke_reason from public.fnd_memberships where id = $1', [mem1])).status === 'revoked')
  r = await as(c, U.owner1, async () => err(() => c.query(`select public.fnd_post_transaction($1,'rv','2026-12-03','adjustment','x',null,null,$2::jsonb)`, [A, JSON.stringify([dr('BANK', 1), cr('MAINT_INCOME', 1)])]))); rec('REVOKE: a revoked user can no longer post or read (42501)', r && r.code === '42501', r && r.code)

  // ═════════ IV. Ledger core ═════════
  const ledger = async (fn) => as(c, U.adminA, fn)
  r = await ledger(async () => ({ ok: await post(c, A, 'k-ok', '2026-12-03', [dr('BANK', 100), cr('MAINT_INCOME', 100)]), n: (await one(c, `select count(*)::int n from public.fnd_ledger_entries`)).n }))
  rec('POST: a balanced transaction posts atomically (header + 2 entries)', r.ok.replayed === false && r.n === 2, JSON.stringify(r.ok))
  const bad = [
    ['unbalanced', [dr('BANK', 100), cr('MAINT_INCOME', 99)], '23514'], ['one entry', [dr('BANK', 100)], '22023'], ['zero amount', [dr('BANK', 0), cr('MAINT_INCOME', 0)], '22023'], ['negative amount', [dr('BANK', -5), cr('MAINT_INCOME', -5)], '22023'],
    ['unknown account', [dr('NOPE', 5), cr('MAINT_INCOME', 5)], '22023'], ['unknown fund', [dr('BANK', 5, { fund: 'NOPE' }), cr('MAINT_INCOME', 5)], '22023'], ['bad side', [{ account: 'BANK', side: 'left', amount: 5 }, cr('MAINT_INCOME', 5)], '22023'],
    ['flat of another apartment', [dr('MAINT_RECEIVABLE', 5, { flat: FB }), cr('MAINT_INCOME', 5)], '23503'],
  ]
  for (const [label, entries, code] of bad) {
    r = await ledger(async () => ({ e: await errTx(c, () => post(c, A, 'k-bad-' + label, '2026-12-03', entries)), n: (await one(c, `select (select count(*) from public.fnd_ledger_transactions)::int t, (select count(*) from public.fnd_ledger_entries)::int e`)) }))
    rec(`POST refused: ${label} (${code}); no header or entry is left behind`, r.e && r.e.code === code && r.n.t === 0 && r.n.e === 0, JSON.stringify({ code: r.e && r.e.code, n: r.n }))
  }
  r = await ledger(() => errTx(c, () => post(c, A, 'k-fund', '2026-12-03', [dr('BANK', 100, { fund: 'OPERATING' }), cr('MAINT_INCOME', 50, { fund: 'OPERATING' }), cr('INTERFUND', 50, { fund: 'RESERVE' })])))
  rec('BALANCE PER FUND: a transaction balanced overall but not within each fund is refused (23514)', r && r.code === '23514', r && r.code)
  // database backstop: bypass the function entirely
  const d1 = await errTx(c, async () => { await c.query('begin'); const t = await one(c, `insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) select $1, id, '2026-12-05', 'adjustment', 'INR', 'raw-1', 'x', $2 from public.fnd_period_for($1, '2026-12-05'::date) returning id`, [A, U.adminA]); await c.query(`insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, side, amount) select $1, $2, 1, (select id from public.fnd_ledger_accounts where apartment_id=$2 and code='BANK'), (select id from public.fnd_funds where apartment_id=$2 and code='OPERATING'), 'debit', 10`, [t.id, A]); await c.query('commit') })
  await c.query('rollback').catch(() => {})
  rec('BACKSTOP: bypassing the function, an UNBALANCED (or single-entry) transaction cannot COMMIT: the deferred constraint trigger refuses it (23514)', d1 && d1.code === '23514', d1 && (d1.code + ' ' + d1.message))
  await c.query('rollback').catch(() => {})
  const d2 = await (async () => { try { await c.query('begin'); await c.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) select $1, id, '2026-12-05', 'adjustment', 'INR', 'raw-2', 'x', $2 from public.fnd_period_for($1, '2026-12-05'::date)`, [A, U.adminA]); await c.query('commit'); return null } catch (e) { await c.query('rollback').catch(() => {}); return e } })()
  rec('BACKSTOP: a header with NO entries cannot commit (23514)', d2 && d2.code === '23514', d2 && d2.code)
  const imm = {}
  await commitAs(c, U.adminA, async () => post(c, A, 'k-imm', '2026-12-04', [dr('BANK', 50), cr('MAINT_INCOME', 50)]))
  for (const [k, sql] of [['update entry', `update public.fnd_ledger_entries set amount = 1`], ['delete entry', `delete from public.fnd_ledger_entries`], ['update txn', `update public.fnd_ledger_transactions set description = 'x'`], ['delete txn', `delete from public.fnd_ledger_transactions`], ['truncate entries', `truncate public.fnd_ledger_entries`], ['update audit', `update public.fnd_audit_events set action = 'x'`], ['delete audit', `delete from public.fnd_audit_events`], ['update settings', `update public.fnd_apartment_settings set currency_code = 'USD'`], ['delete settings', `delete from public.fnd_apartment_settings`]]) { const e = await errTx(c, () => c.query(sql)); imm[k] = e && e.code }
  rec('IMMUTABLE: UPDATE, DELETE and TRUNCATE on entries, transactions, audit events and regional settings are refused even for the table owner/superuser (55000)', Object.values(imm).every((x) => x === '55000'), JSON.stringify(imm))
  r = await as(c, U.adminA, async () => ({ i: await errTx(c, () => c.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) values ($1, gen_random_uuid(), '2026-12-05','adjustment','INR','x','x',$2)`, [A, U.adminA])), u: await errTx(c, () => c.query(`update public.fnd_ledger_entries set amount = 1`)) }))
  rec('PRIVILEGES: even an administrator cannot INSERT or UPDATE ledger tables directly (permission denied 42501): only posting functions write', r.i && r.i.code === '42501' && r.u && r.u.code === '42501', JSON.stringify({ i: r.i && r.i.code, u: r.u && r.u.code }))
  // idempotency
  r = await ledger(async () => { const a1 = await post(c, A, 'idem-1', '2026-12-06', [dr('BANK', 70), cr('MAINT_INCOME', 70)]); const a2 = await post(c, A, 'idem-1', '2026-12-06', [dr('BANK', 70), cr('MAINT_INCOME', 70)]); const a3 = await errTx(c, () => post(c, A, 'idem-1', '2026-12-06', [dr('BANK', 71), cr('MAINT_INCOME', 71)])); return { a1, a2, a3: a3 && a3.code, n: (await one(c, `select count(*)::int n from public.fnd_ledger_transactions where idempotency_key = 'idem-1'`)).n } })
  rec('IDEMPOTENT: the same key and request returns the original result (replayed), one transaction; the same key with a DIFFERENT request is refused (23505)', r.a1.replayed === false && r.a2.replayed === true && r.a2.txn_id === r.a1.txn_id && r.a3 === '23505' && r.n === 1, JSON.stringify(r))
  const race = []
  for (let i = 0; i < 4; i++) {
    const xs = await Promise.all([1, 2, 3, 4, 5].map(() => racer('fnd_main', U.adminA)))
    const res = await Promise.all(xs.map((x) => x.query(`select public.fnd_post_transaction($1,$2,'2026-12-07','adjustment','race',null,null,$3::jsonb) r`, [A, 'race-' + i, JSON.stringify([dr('BANK', 11), cr('MAINT_INCOME', 11)])]).then((q2) => q2.rows[0].r.replayed, (e) => 'ERR ' + e.code)))
    await Promise.all(xs.map((x) => x.end())); race.push({ res: res.sort(), n: (await one(c, `select count(*)::int n from public.fnd_ledger_transactions where idempotency_key = $1`, ['race-' + i])).n })
  }
  rec('CONCURRENCY: 5 simultaneous submissions of the SAME key x4 rounds: exactly ONE transaction is created, the others are replays', race.every((x) => x.n === 1 && x.res.filter((v) => v === false).length === 1 && x.res.filter((v) => v === true).length === 4), JSON.stringify(race))
  const many = await Promise.all(Array.from({ length: 12 }, async (_, i) => { const x = await racer('fnd_main', U.adminA); try { return await x.query(`select public.fnd_post_transaction($1,$2,'2026-12-08','adjustment','par',null,null,$3::jsonb) r`, [A, 'par-' + i, JSON.stringify([dr('BANK', 5), cr('MAINT_INCOME', 5)])]).then(() => 'ok', (e) => e.code) } finally { await x.end() } }))
  rec('CONCURRENCY: 12 simultaneous DIFFERENT postings all succeed and the ledger still balances', many.every((v) => v === 'ok') && (await one(c, `select (sum(amount) filter (where side='debit') = sum(amount) filter (where side='credit')) b from public.fnd_ledger_entries`)).b === true, JSON.stringify(many))
  // authorisation
  for (const [who, user] of [['resident', U.owner2], ['tenant', U.tenant1], ['admin of another apartment', U.adminB], ['outsider', U.outsider]]) {
    r = await as(c, user, () => err(() => post(c, A, 'auth-' + who, '2026-12-09', [dr('BANK', 1), cr('MAINT_INCOME', 1)]))); rec(`AUTH: ${who} cannot post to apartment A (42501)`, r && r.code === '42501', r && r.code)
  }
  r = await as(c, null, () => err(() => post(c, A, 'auth-anon', '2026-12-09', [dr('BANK', 1), cr('MAINT_INCOME', 1)])), 'anon'); rec('AUTH: anon cannot execute the posting function (42501)', r && r.code === '42501', r && r.code)
  r = await as(c, null, () => err(() => post(c, A, 'auth-nosub', '2026-12-09', [dr('BANK', 1), cr('MAINT_INCOME', 1)]))); rec('AUTH: a signed-in role without a user subject is not authenticated (28000)', r && r.code === '28000', r && r.code)
  r = await as(c, U.treasA, async () => (await post(c, A, 'auth-treas', '2026-12-09', [dr('BANK', 1), cr('MAINT_INCOME', 1)])).replayed); rec('AUTH: the treasurer of the apartment can post', r === false, r)
  // resident payment race: flat owes 500; two simultaneous payments of 500
  await commitAs(c, U.adminA, async () => c.query(`select public.fnd_post_transaction($1,'owe-f2','2026-12-10','bill_publication','bill',null,null,$2::jsonb)`, [A, JSON.stringify([dr('MAINT_RECEIVABLE', 500, { flat: F2 }), cr('MAINT_INCOME', 500)])]))
  const pays = await Promise.all([1, 2].map(async (i) => { const x = await racer('fnd_main', U.adminA); try { return await x.query(`select public.fnd_post_resident_payment($1,$2,'2026-12-11',$3,500) r`, [A, 'pay-race-' + i, F2]).then((q2) => q2.rows[0].r.replayed, (e) => e.code) } finally { await x.end() } }))
  const pos = await one(c, `select receivable, advance, position from public.fnd_v_flat_position where flat_id = $1`, [F2])
  rec('CONCURRENCY: two simultaneous payments of 500 on a flat owing 500: the receivable is settled ONCE, the second 500 becomes an ADVANCE (not applied twice); position = -500', pays.every((v) => v === false) && num(pos.receivable) === 0 && num(pos.advance) === 500 && num(pos.position) === -500, JSON.stringify({ pays, pos }))
  // period lock
  const per = await one(c, `select id from public.fnd_financial_periods where apartment_id = $1 and period_start = '2026-12-01'`, [A])
  r = await as(c, U.treasA, () => err(() => c.query('select public.fnd_lock_period($1)', [per.id]))); rec('PERIOD: only an administrator can lock a period (treasurer refused 42501)', r && r.code === '42501', r && r.code)
  await commitAs(c, U.adminA, async () => post(c, A, 'jan-open', '2027-01-05', [dr('BANK', 9), cr('MAINT_INCOME', 9)]))
  const tcount = (await one(c, `select count(*)::int n from public.fnd_ledger_transactions`)).n
  await commitAs(c, U.adminA, async () => c.query('select public.fnd_lock_period($1)', [per.id]))
  r = await as(c, U.adminA, () => err(() => post(c, A, 'in-locked', '2026-12-20', [dr('BANK', 1), cr('MAINT_INCOME', 1)]))); rec('PERIOD: posting into a LOCKED period is refused (55000)', r && r.code === '55000', r && r.code)
  r = await as(c, U.adminA, async () => (await post(c, A, 'next-open', '2027-01-20', [dr('BANK', 1), cr('MAINT_INCOME', 1)])).replayed); rec('PERIOD: the next period is unaffected', r === false, r)
  const d3 = await errTx(c, () => c.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) values ($1,$2,'2026-12-20','adjustment','INR','raw-3','x',$3)`, [A, per.id, U.adminA])); rec('PERIOD: even a direct insert (bypassing the function) into a locked period is refused by trigger (55000)', d3 && d3.code === '55000', d3 && d3.code)
  const d4 = await errTx(c, () => c.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) select $1, id, '2026-11-20','adjustment','INR','raw-4','x',$2 from public.fnd_financial_periods where id = (select id from public.fnd_period_for($1, '2027-01-05'::date))`, [A, U.adminA])); rec('PERIOD: a transaction date outside its period is refused (23514)', d4 && d4.code === '23514', d4 && d4.code)
  void tcount
  // reversal
  const t0 = await commitAs(c, U.adminA, async () => post(c, A, 'to-reverse', '2027-01-06', [dr('BANK', 250), cr('MAINT_INCOME', 250)]))
  const tbBefore = num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'MAINT_INCOME'`, [A])).balance)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_post_reversal($1,'rv-1',$2,'2027-01-07','')`, [A, t0.txn_id]))); rec('REVERSAL: a reason is required (22023)', r && r.code === '22023', r && r.code)
  const rv = await commitAs(c, U.adminA, async () => (await one(c, `select public.fnd_post_reversal($1,'rv-1',$2,'2027-01-07','posted twice by mistake') r`, [A, t0.txn_id])).r)
  const tbAfter = num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'MAINT_INCOME'`, [A])).balance)
  rec('REVERSAL: posts a NEW balanced transaction with the sides swapped and a link to the original; the original is untouched; the account balance falls by exactly 250', tbBefore - tbAfter === 250 && (await one(c, `select count(*)::int n from public.fnd_ledger_entries where txn_id = $1`, [t0.txn_id])).n === 2 && (await one(c, `select reverses_txn_id from public.fnd_ledger_transactions where id = $1`, [rv.txn_id])).reverses_txn_id === t0.txn_id)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_post_reversal($1,'rv-2',$2,'2027-01-08','again')`, [A, t0.txn_id]))); rec('REVERSAL: a transaction can be reversed AT MOST ONCE (55000)', r && r.code === '55000', r && r.code)
  r = await as(c, U.adminA, async () => (await one(c, `select public.fnd_post_reversal($1,'rv-1',$2,'2027-01-07','posted twice by mistake') r`, [A, t0.txn_id])).r.replayed); rec('REVERSAL: retrying the same reversal key is an idempotent replay', r === true, r)
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_post_reversal($1,'rv-3',$2,'2027-01-08','again')`, [A, rv.txn_id]))); rec('REVERSAL: a reversal cannot itself be reversed (55000): corrections post a new adjustment', r && r.code === '55000', r && r.code)
  r = await as(c, U.adminB, () => err(() => c.query(`select public.fnd_post_reversal($1,'rv-4',$2,'2027-01-08','x y z')`, [B, t0.txn_id]))); rec('REVERSAL: a transaction of another apartment is not found (PT404)', r && r.code === 'PT404', r && r.code)
  const lockedTxn = (await one(c, `select t.id from public.fnd_ledger_transactions t where t.period_id = $1 limit 1`, [per.id])).id
  r = await as(c, U.adminA, () => err(() => c.query(`select public.fnd_post_reversal($1,'rv-5',$2,'2026-12-25','late fix')`, [A, lockedTxn]))); rec('REVERSAL: reversing into a LOCKED period is refused (55000); the correction must be dated in an open period', r && r.code === '55000', r && r.code)
  r = await as(c, U.adminA, async () => (await post(c, A, 'rv-6', '2027-01-09', [dr('BANK', 3), cr('MAINT_INCOME', 3)], 'adjustment', 'correction referencing ' + lockedTxn)).replayed); rec('REVERSAL: the adjustment path works in the open period', r === false, r)
  // audit
  const ae = await q(c, `select action, count(*)::int n from public.fnd_audit_events where apartment_id = $1 group by action`, [A]); const am = Object.fromEntries(ae.map((x) => [x.action, x.n]))
  rec('AUDIT: posting, reversal, period lock, invitation, revocation, configuration and backfill are all recorded', am.posted > 5 && am.reversed === 1 && am.period_locked === 1 && am.invited >= 2 && am.invitation_accepted === 1 && am.membership_revoked === 1 && am.regional_template_applied === 1 && am.legacy_backfill >= 2, JSON.stringify(am))
  r = await as(c, U.owner2, async () => (await q(c, 'select 1 from public.fnd_audit_events')).length); rec('AUDIT: residents cannot read the audit stream', r === 0, r)

  // ═════════ V. Examples: ordinary, capital and prepaid expense; recovery; statements ═════════
  await c.end(); c = await fresh('fnd_examples'); curClient = c
  await commitAs(c, U.adminA, async () => c.query('select public.fnd_backfill_from_legacy($1)', [A])); await commitAs(c, U.adminA, async () => { await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) })
  const run = (fn) => commitAs(c, U.adminA, fn)
  const vendor = await run(async () => (await one(c, `select public.fnd_add_party($1,'Lift contractor') v`, [A])).v)
  const amc = await run(async () => (await one(c, `select public.fnd_add_party($1,'AMC provider') v`, [A])).v)
  // opening balances
  await run(async () => post(c, A, 'open-1', '2026-12-01', [dr('BANK', 400000), dr('MAINT_RECEIVABLE', 1000, { flat: F1 }), cr('RESIDENT_ADVANCE', 200, { flat: F2 }), cr('OPENING_BALANCE', 400800)], 'opening', 'Opening balances'))
  // A. ordinary expense (Scenario 11): lift repair 20,000, recognised on invoice, paid 15 Dec, recovered over 4 cycles from two flats (2,500 each per cycle)
  const e1 = await run(async () => (await one(c, `select public.fnd_post_expense($1,'ex-lift','2026-12-12',20000,'LIFT_REPAIR','operating','payable',$2,'Lift repair invoice') r`, [A, vendor])).r)
  await run(async () => c.query(`select public.fnd_post_vendor_payment($1,'pay-lift','2026-12-15',20000,$2)`, [A, vendor]))
  const recov = [['2026-12-28', 'rec-1'], ['2027-01-28', 'rec-2'], ['2027-02-28', 'rec-3'], ['2027-03-28', 'rec-4']]
  for (const [d, k] of recov) await run(async () => c.query(`select public.fnd_post_recovery_billing($1,$2,$3,$4::jsonb)`, [A, k, d, JSON.stringify([{ flat: F1, amount: 2500 }, { flat: F2, amount: 2500 }])]))
  await run(async () => c.query(`select public.fnd_post_resident_payment($1,'c-dec-f1','2026-12-30',$2,3500)`, [A, F1])) // F1 owed 1000 opening + 2500 = 3500
  await run(async () => c.query(`select public.fnd_post_resident_payment($1,'c-dec-f2','2026-12-30',$2,2300)`, [A, F2])) // F2 owes 2500, advance 200 on file... payment applies to receivable first
  const ie = await vq(`select to_char(period_start,'YYYY-MM') m, income::float8 inc, expense::float8 exp from public.fnd_v_income_expenditure where apartment_id = $1 order by period_start`, [A])
  const cash = await vq(`select to_char(period_start,'YYYY-MM') m, sum(net)::float8 net from public.fnd_v_cash_movements where apartment_id = $1 group by period_start order by period_start`, [A])
  evidence.ordinary = { incomeExpenditure: ie, cashByMonth: cash }
  const dec = ie.find((x) => x.m === '2026-12'), jan = ie.find((x) => x.m === '2027-01'), mar = ie.find((x) => x.m === '2027-03')
  rec('EXAMPLE ordinary expense: the lift repair is recognised ONCE (expense 20,000 in December) and the four recovery billings are income in their own cycles (5,000 each); the expense never repeats', dec.exp === 20000 && dec.inc === 5000 && jan.inc === 5000 && (mar.exp || 0) === 0 && ie.reduce((s, x) => s + x.exp, 0) === 20000 && ie.reduce((s, x) => s + x.inc, 0) === 20000, JSON.stringify(ie))
  rec('EXAMPLE accrual vs cash vs recovery: December bank movement excluding the 400,000 opening balance = vendor paid -20,000 + collected 5,800 = -14,200, while recognised expense is 20,000 and billed recovery 5,000; recovery is booked to RECOVERY_BILLED (20,000 over the 4 cycles), never to maintenance income and never as a second expense', cash.find((x) => x.m === '2026-12').net - 400000 === -14200 && num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'RECOVERY_BILLED'`, [A])).balance) === 20000 && (await vone(`select count(*)::int n from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'MAINT_INCOME'`, [A])).n === 0, JSON.stringify(cash))
  const pos1 = await one(c, `select position::float8 p from public.fnd_v_flat_position where flat_id = $1`, [F1]), pos2 = await one(c, `select position::float8 p from public.fnd_v_flat_position where flat_id = $1`, [F2])
  rec('EXAMPLE flat positions: flat 101 (opening due 1,000 + 4 x 2,500 billed - 3,500 paid) = 7,500; flat 102 (advance 200 on file + 4 x 2,500 billed - 2,300 paid, applied to the receivable first) = 7,500 net with the 200 advance still held', pos1.p === 7500 && pos2.p === 7500, JSON.stringify({ pos1, pos2 }))
  // B. capital expenditure: lift replacement 300,000 paid from the bank: asset, not expense
  const before = (await vq(`select sum(expense)::float8 e from public.fnd_v_income_expenditure where apartment_id = $1`, [A]))[0].e
  await run(async () => c.query(`select public.fnd_post_expense($1,'cap-lift','2027-02-10',300000,'LIFT_REPLACEMENT','capital','bank',null,'Lift replacement')`, [A]))
  const after = (await vq(`select sum(expense)::float8 e from public.fnd_v_income_expenditure where apartment_id = $1`, [A]))[0].e
  const fa = num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'FIXED_ASSET'`, [A])).balance)
  const cashFeb = (await vq(`select sum(net)::float8 n from public.fnd_v_cash_movements where apartment_id = $1 and to_char(period_start,'YYYY-MM')='2027-02'`, [A]))[0].n
  evidence.capital = { expenseBefore: before, expenseAfter: after, fixedAsset: fa, cashFebNet: cashFeb }
  rec('EXAMPLE capital expenditure: the 300,000 lift replacement is an ASSET (fixed asset +300,000), cash falls 300,000 in February, recognised expense is UNCHANGED (depreciation is a separate approved policy, not assumed)', after === before && fa === 300000 && cashFeb === -300000, JSON.stringify(evidence.capital))
  // C. prepaid: annual AMC 12,000 paid in advance in December, released 1,000 a month
  await run(async () => c.query(`select public.fnd_post_expense($1,'pre-amc','2026-12-20',12000,'AMC','prepaid','bank',null,'Annual AMC paid in advance')`, [A]))
  const exp1 = (await vq(`select sum(expense)::float8 e from public.fnd_v_income_expenditure where apartment_id = $1`, [A]))[0].e
  const pp1 = num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'PREPAID_EXPENSE'`, [A])).balance)
  for (const [d, k] of [['2026-12-31', 'rel-1'], ['2027-01-31', 'rel-2'], ['2027-02-28', 'rel-3']]) await run(async () => c.query(`select public.fnd_post_prepaid_release($1,$2,$3,1000,'AMC')`, [A, k, d]))
  const exp2 = (await vq(`select sum(expense)::float8 e from public.fnd_v_income_expenditure where apartment_id = $1`, [A]))[0].e
  const pp2 = num((await vone(`select balance from public.fnd_v_trial_balance where apartment_id = $1 and account_code = 'PREPAID_EXPENSE'`, [A])).balance)
  evidence.prepaid = { prepaidAfterPayment: pp1, expenseAfterPayment: exp1, prepaidAfterThreeReleases: pp2, expenseAfterThreeReleases: exp2 }
  rec('EXAMPLE prepaid expense: paying 12,000 in advance is a PREPAYMENT (asset 12,000, no expense yet); three monthly releases of 1,000 move 3,000 to expense and leave 9,000 prepaid', pp1 === 12000 && exp2 - exp1 === 3000 && pp2 === 9000 && exp1 === after, JSON.stringify(evidence.prepaid))
  const tb = await vq(`select sum(debit_total)::float8 d, sum(credit_total)::float8 cr from public.fnd_v_trial_balance where apartment_id = $1`, [A])
  rec('INVARIANT: the trial balance balances after every example (total debits = total credits, to the paisa)', tb[0].d === tb[0].cr && tb[0].d > 0, JSON.stringify(tb[0]))
  evidence.ledgerLines = await q(c, `select t.txn_date::text d, t.kind, a.code account, e.side, e.amount::float8 amount, e.flat_id is not null as flat from public.fnd_ledger_entries e join public.fnd_ledger_transactions t on t.id = e.txn_id join public.fnd_ledger_accounts a on a.id = e.account_id where t.idempotency_key in ('ex-lift','pay-lift','rec-1','cap-lift','pre-amc','rel-1') order by t.posted_at, e.line_no`)
  // views and RLS
  r = await as(c, U.owner1, async () => ({ own: (await q(c, 'select distinct flat_id from public.fnd_v_flat_ledger')).map((x) => x.flat_id), tb: (await q(c, 'select 1 from public.fnd_v_trial_balance')).length, ie: (await q(c, 'select 1 from public.fnd_v_income_expenditure')).length }))
  rec('RLS (views): a resident reading the flat ledger sees ONLY their own flat; the apartment trial balance and income statement are empty for them', r.own.length <= 1 && (r.own.length === 0 || r.own[0] === F1) && r.tb === 0 && r.ie === 0, JSON.stringify(r))
  r = await as(c, U.treasA, async () => ({ flats: (await q(c, 'select distinct flat_id from public.fnd_v_flat_ledger')).length, tb: (await q(c, 'select 1 from public.fnd_v_trial_balance')).length }))
  rec('RLS (views): a manager reads every flat and the whole trial balance', r.flats === 2 && r.tb > 0, JSON.stringify(r))
  r = await as(c, U.adminB, async () => (await q(c, 'select 1 from public.fnd_v_trial_balance where apartment_id = $1', [A])).length + (await q(c, 'select 1 from public.fnd_v_flat_ledger')).length); rec('RLS (views): the administrator of another apartment sees nothing of apartment A', r === 0, r)
  r = await as(c, U.owner1, async () => (await q(c, 'select 1 from public.fnd_ledger_entries where flat_id = $1', [F2])).length + (await q(c, 'select 1 from public.fnd_money_accounts')).length + (await q(c, 'select 1 from public.fnd_parties')).length); rec('RLS: a resident cannot read another flat\'s entries, money accounts or vendors', r === 0, r)
  const drill = await as(c, U.treasA, async () => (await q(c, `select txn_id, kind, running_position::float8 rp from public.fnd_v_flat_ledger where flat_id = $1 order by txn_date, txn_id`, [F1])))
  rec('TRANSPARENCY: every flat-ledger row names its transaction and the running position follows the entries (drill-down; final running position equals the flat position)', drill.length >= 3 && drill.every((x) => !!x.txn_id) && drill[drill.length - 1].rp === pos1.p, JSON.stringify(drill.slice(-2)))
  await c.end()

  // ═════════ VI. Negative controls ═════════
  const slice = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b))
  {
    const noTrig = MIG.replace(/create constraint trigger fnd_entries_balance[^\n]*\n/, '').replace(/create constraint trigger fnd_txn_has_entries[^\n]*\n/, '').replace(/  if not exists \(select 1 from pg_trigger where tgrelid = 'public\.fnd_ledger_entries'::regclass and tgname = 'fnd_entries_balance'[^\n]*\n/, '')
    if (noTrig === MIG) throw new Error('negative control text not found: balance trigger')
    const x = await fresh('fnd_neg1', noTrig)
    await x.query(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods) values ($1,'2026-01-01','IN','INR','Asia/Kolkata',4,1,'en','en-IN','sq_ft','litre',array['upi'])`, [A])

    let committed = false, why = ''
    try { await x.query('begin'); const per2 = await x.query(`insert into public.fnd_financial_periods (apartment_id, period_start, period_end) values ($1,'2026-12-01','2026-12-31') returning id`, [A]); const t = await x.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) values ($1,$2,'2026-12-05','adjustment','INR','n1','x',$3) returning id`, [A, per2.rows[0].id, U.adminA]); await x.query(`insert into public.fnd_ledger_accounts (apartment_id, code, name, type) values ($1,'BANK','b','asset')`, [A]); await x.query(`insert into public.fnd_funds (apartment_id, code, name, kind) values ($1,'OPERATING','o','operating')`, [A]); await x.query(`insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, side, amount) select $1,$2,1,(select id from public.fnd_ledger_accounts where code='BANK'),(select id from public.fnd_funds where code='OPERATING'),'debit',10`, [t.rows[0].id, A]); await x.query('commit'); committed = true } catch (e) { why = e.message; await x.query('rollback').catch(() => {}) }
    rec('NEGATIVE CONTROL 1: without the deferred balance trigger an unbalanced single-entry transaction COMMITS (the BACKSTOP test detects its absence, so it is not vacuous)', committed, 'it did not commit: ' + why)
    await x.end()
  }
  {
    const noGuard = MIG.replace(/create trigger fnd_txn_period_guard[^\n]*\n/, '')
    if (noGuard === MIG) throw new Error('negative control text not found: period guard')
    const x = await fresh('fnd_neg2', noGuard); await x.query(`insert into public.fnd_apartment_settings (apartment_id, effective_from, country_code, currency_code, timezone, fy_start_month, fy_start_day, default_language, display_locale, area_unit, water_unit, payment_methods) values ($1,'2026-01-01','IN','INR','Asia/Kolkata',4,1,'en','en-IN','sq_ft','litre',array['upi'])`, [A])
    await x.query(`insert into public.fnd_ledger_accounts (apartment_id, code, name, type) values ($1,'BANK','b','asset'),($1,'MAINT_INCOME','m','income')`, [A]); await x.query(`insert into public.fnd_funds (apartment_id, code, name, kind) values ($1,'OPERATING','o','operating')`, [A])
    await x.query(`insert into public.fnd_financial_periods (id, apartment_id, period_start, period_end, status, locked_at) values ('c0000000-0000-4000-8000-0000000000c1',$1,'2026-12-01','2026-12-31','locked',now())`, [A])
    let ok = false
    try { await x.query('begin'); await x.query(`insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, currency_code, idempotency_key, payload_hash, posted_by) values ($1,'c0000000-0000-4000-8000-0000000000c1','2026-12-05','adjustment','INR','n2','x',$2)`, [A, U.adminA]); await x.query(`insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, side, amount) select t.id,$1,n,(select id from public.fnd_ledger_accounts where code=case n when 1 then 'BANK' else 'MAINT_INCOME' end),(select id from public.fnd_funds limit 1),case n when 1 then 'debit' else 'credit' end,10 from public.fnd_ledger_transactions t, generate_series(1,2) n where t.idempotency_key='n2'`, [A]); await x.query('commit'); ok = true } catch { await x.query('rollback').catch(() => {}) }
    rec('NEGATIVE CONTROL 2: without the period-guard trigger a direct insert into a LOCKED period commits (the PERIOD test detects its absence)', ok, 'it did not commit'); await x.end()
  }
  {
    const fn = 'create function public.fnd_post_transaction'
    const head = MIG.slice(0, MIG.indexOf(fn)), body = slice(MIG, fn, 'create function public.fnd_post_reversal'), tail = MIG.slice(MIG.indexOf('create function public.fnd_post_reversal'))
    const gutted = body.replace("  if not public.fnd_can_post(p_apartment) then raise exception 'not allowed' using errcode = '42501'; end if;\n", '')
    if (gutted === body) throw new Error('negative control text not found: authorisation check')
    const x = await fresh('fnd_neg3', head + gutted + tail)
    await commitAs(x, U.adminA, async () => x.query('select public.fnd_backfill_from_legacy($1)', [A])); await commitAs(x, U.adminA, async () => { await x.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await x.query('select public.fnd_init_apartment($1)', [A]) })
    const res = await as(x, U.outsider, async () => { const e = await err(() => post(x, A, 'n3', '2026-12-03', [dr('BANK', 1), cr('MAINT_INCOME', 1)])); return e ? e.code : 'posted' })
    rec('NEGATIVE CONTROL 3: a posting function WITHOUT the explicit authorisation check lets an outsider post into apartment A (the AUTH tests detect this)', res === 'posted', res); await x.end()
  }

  console.log(`\nPostgreSQL ${pgv}: ${results.filter((x) => x.ok).length} passed, ${fails} failed`)
  if (out) fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), postgres: pgv, migration: MIGFILE, migration_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, 'supabase', 'proposed', MIGFILE))).digest('hex'), passed: results.filter((x) => x.ok).length, failed: fails, evidence, results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((x) => { console.error('ERR', x.stack || x.message); process.exit(2) })

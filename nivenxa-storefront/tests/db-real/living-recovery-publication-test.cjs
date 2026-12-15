/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Interim expense-recovery correction (Option B): regression tests of living_publish_period on REAL PostgreSQL (local throwaway databases cloned from the
// production-identical baseline). Synthetic data only; local PostgreSQL only; NOT Supabase (no Auth service, no PostgREST). Calls run as the `authenticated` role with
// a JWT subject claim, so row-level security genuinely applies (the function is SECURITY INVOKER).
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-recovery-publication-test.cjs [results.json]
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const repo = path.resolve(__dirname, '..', '..')
const MIG = fs.readFileSync(path.join(repo, 'supabase', 'proposed', '20261208100000_living_recovery_atomic_publication.sql'), 'utf8')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const TEMPLATE = process.env.NIVENXA_RECOVERY_TEMPLATE || 'nivenxa_baseline_production'   // R42 (15 Dec 2026): may name a restored copy of staging (all redesign packages) to prove compatibility
const out = process.argv[2]
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 260))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const ID = (n) => `${n}0000000-0000-0000-0000-00000000000${n}`
const U = { adminA: ID(1), treasA: ID(2), ownerA: ID(3), adminB: ID(4), nobody: ID(5) }
const APT = { A: 'a0000000-0000-0000-0000-00000000000a', B: 'b0000000-0000-0000-0000-00000000000b' }
const exp = (n) => `e${String(n).padStart(7, '0')}-0000-0000-0000-000000000000`
const per = (n) => `d${String(n).padStart(7, '0')}-0000-0000-0000-000000000000`

async function superClient(db) { const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`); return c }
async function fresh(name) {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name} template ${TEMPLATE} encoding 'UTF8'`); await admin.end()
  const c = await superClient(name)
  for (const id of Object.values(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@recovery.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$5,'admin'),($2,$5,'treasurer'),($3,$5,'owner'),($4,$6,'admin')`, [U.adminA, U.treasA, U.ownerA, U.adminB, APT.A, APT.B])
  // what Supabase grants by default on public tables: RLS is what restricts, as in production
  await c.query(`grant select, insert, update, delete on all tables in schema public to authenticated; grant select on all tables in schema public to anon`)
  return c
}
// a draft period, optionally already published
const period = (c, n, apt, month, o = {}) => c.query(`insert into public.living_maintenance_months (id, apartment_id, month, period_end, status, published_at, created_by, created_at${o.mode ? ', recovery_consumption' : ''}) values ($1,$2,$3,$3::date + 27,$4,case when $4 = 'published' then now() end,$5,$6${o.mode ? ', $7' : ''})`, [per(n), apt, month, o.status || 'draft', U.adminA, o.createdAt || '2026-03-01T00:00:00Z', ...(o.mode ? [o.mode] : [])])
const expense = (c, n, o = {}) => c.query(`insert into public.living_expenses (id, apartment_id, maintenance_month_id, description, amount, recorded_by, created_at, carry_forward_months, carry_forward_remaining, voided_at) values ($1,$2,$3,'Lift',$4,$5,$6,$7,$8,$9)`, [exp(n), o.apt || APT.A, o.month || per(1), o.amount ?? 20000, U.adminA, o.createdAt || '2026-01-10T00:00:00Z', o.n ?? 3, o.rem === undefined ? 3 : o.rem, o.voided || null])
const remaining = async (c, n) => (await c.query('select carry_forward_remaining r from public.living_expenses where id = $1', [exp(n)])).rows[0].r
const status = async (c, n) => (await c.query('select status from public.living_maintenance_months where id = $1', [per(n)])).rows[0].status
// run fn inside a transaction as an authenticated user (or anon), ALWAYS rolled back
async function as(c, uid, fn, role = 'authenticated') {
  await c.query('begin'); await c.query(`set local role ${role}`); if (uid) await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]); await c.query(`select set_config('request.jwt.claim.role', $1, true)`, [role])
  try { return await fn() } finally { await c.query('rollback') }
}
// the marker is immutable for every normal role (guard trigger); the TEST FIXTURE rewrites it as the superuser with triggers off, to set up a legacy period
const setMarker = async (c, id, v) => { await c.query('set session_replication_role = replica'); await c.query('update public.living_maintenance_months set recovery_consumption = $2 where id = $1', [id, v]); await c.query('set session_replication_role = origin') }
const call = (c, p) => c.query('select public.living_publish_period($1) as r', [per(p)]).then((x) => x.rows[0].r)
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }

;(async () => {
  console.log('== living_publish_period on real PostgreSQL (local), SECURITY INVOKER, row-level security active ==')
  let c = await fresh('recovery_main')
  await c.query(MIG) // as the migration owner (postgres)
  const v = (await c.query('show server_version')).rows[0].server_version

  // ---- metadata
  const meta = (await c.query(`select prosecdef, proconfig, (select string_agg(grantee::text || ':' || privilege_type, ',' order by grantee) from information_schema.routine_privileges where routine_name = 'living_publish_period' and routine_schema = 'public') g, has_function_privilege('anon', oid, 'EXECUTE') anon_x, has_function_privilege('authenticated', oid, 'EXECUTE') auth_x, has_function_privilege('service_role', oid, 'EXECUTE') svc_x from pg_proc where oid = 'public.living_publish_period(uuid)'::regprocedure`)).rows[0]
  rec('METADATA: SECURITY INVOKER, search_path is exactly empty, anon cannot execute, authenticated and service_role can', !meta.prosecdef && JSON.stringify(meta.proconfig) === '["search_path=\\"\\""]' && !meta.anon_x && meta.auth_x && meta.svc_x, meta)
  rec('METADATA: existing period rows got the SAFE legacy mode, the column default is the legacy value', (await c.query(`select column_default d from information_schema.columns where table_name = 'living_maintenance_months' and column_name = 'recovery_consumption'`)).rows[0].d.startsWith(`'at_draft_start'`))

  // ---- authorisation
  await period(c, 1, APT.A, '2026-03-01', { mode: 'at_publication' }); await expense(c, 1, { month: per(1) })
  let e = await as(c, null, () => err(() => call(c, 1)), 'anon'); rec('AUTH: anon is refused (permission denied for function)', e && e.code === '42501', e && e.message)
  e = await as(c, null, () => err(() => call(c, 1))); rec('AUTH: authenticated without a subject is refused (not authenticated, 28000)', e && e.code === '28000', e && (e.code + e.message))
  for (const [who, uid] of [['owner', U.ownerA], ['no membership', U.nobody]]) { e = await as(c, uid, () => err(() => call(c, 1))); rec(`AUTH: ${who} cannot publish: refused or not visible (42501/PT404), nothing changed`, e && ['42501', 'PT404'].includes(e.code), e && (e.code + e.message)) }
  e = await as(c, U.adminB, () => err(() => call(c, 1))); rec('TENANT ISOLATION: the admin of ANOTHER apartment cannot see or publish this period (PT404)', e && e.code === 'PT404', e && (e.code + e.message))
  e = await as(c, U.adminA, () => err(() => c.query('select public.living_publish_period(null)'))); rec('INPUT: a null period is refused (22023)', e && e.code === '22023', e && e.code)
  e = await as(c, U.adminA, () => err(() => c.query(`select public.living_publish_period('99999999-0000-0000-0000-000000000000')`))); rec('INPUT: an unknown period is refused (PT404)', e && e.code === 'PT404', e && e.code)
  rec('AUTH: after every refusal the period is still a draft and the counter untouched', (await status(c, 1)) === 'draft' && (await remaining(c, 1)) === 3)
  for (const [who, uid] of [['admin', U.adminA], ['treasurer', U.treasA]]) { const r = await as(c, uid, () => call(c, 1)); rec(`AUTH: the ${who} of the apartment can publish`, r.result === 'published', r) }

  // ---- consumption
  let r = await as(c, U.adminA, async () => { const x = await call(c, 1); return { x, rem: await remaining(c, 1), st: await status(c, 1) } })
  rec('CONSUME: publishing consumes exactly ONE instalment (3 to 2), reports instalment 1 of 3 = 6666.67, and publishes', r.rem === 2 && r.st === 'published' && r.x.consumed.length === 1 && r.x.consumed[0].instalment_no === 1 && Number(r.x.consumed[0].amount) === 6666.67, r)
  r = await as(c, U.adminA, async () => { const a = await call(c, 1); const b = await call(c, 1); return { a, b, rem: await remaining(c, 1) } })
  rec('IDEMPOTENT: a second publication returns already_published and consumes NOTHING (duplicate consumption impossible)', r.a.result === 'published' && r.b.result === 'already_published' && r.b.consumed.length === 0 && r.rem === 2, r)

  // ---- the draft itself does not consume (the function is the only consumer; a draft is plain data)
  await c.query(`update public.living_expenses set carry_forward_remaining = 3 where id = $1`, [exp(1)])
  await c.query(`insert into public.living_maintenance_months (apartment_id, month, period_end, created_by) values ($1,'2026-04-01','2026-04-28',$2)`, [APT.A, U.adminA])
  rec('DRAFT: creating further drafts changes no counter (nothing in the database consumes at draft creation)', (await remaining(c, 1)) === 3)
  await c.query(`delete from public.living_maintenance_months where month = '2026-04-01' and apartment_id = $1`, [APT.A])

  // ---- eligibility: voided, recorded after the draft, legacy mode, closed counters
  await c.query('delete from public.living_expenses')
  await expense(c, 1, { rem: 3 }); await expense(c, 2, { rem: 3, voided: '2026-02-01T00:00:00Z' }); await expense(c, 3, { rem: 3, createdAt: '2026-03-15T00:00:00Z' }); await expense(c, 4, { rem: null }); await expense(c, 5, { n: null, rem: null })
  r = await as(c, U.adminA, async () => { const x = await call(c, 1); return { x, r1: await remaining(c, 1), r2: await remaining(c, 2), r3: await remaining(c, 3) } })
  rec('VOIDED: a voided expense is not consumed and is reported in skipped_voided', r.r2 === 3 && JSON.stringify(r.x.skipped_voided) === JSON.stringify([exp(2)]), r)
  rec('ELIGIBILITY: an expense recorded AFTER the draft started is not consumed; the eligible one is; closed or non-split expenses are ignored', r.r3 === 3 && r.r1 === 2 && r.x.consumed.length === 1, r)
  await setMarker(c, per(1), 'at_draft_start')
  r = await as(c, U.adminA, async () => ({ x: await call(c, 1), rem: await remaining(c, 1) }))
  rec('LEGACY: a period started by the OLD application (consumed at draft start) is published WITHOUT consuming again (no double consumption across the roll-out)', r.x.result === 'published' && r.rem === 3 && r.x.consumed.length === 0, r)
  await setMarker(c, per(1), 'at_publication')

  // ---- only the current period
  await period(c, 2, APT.A, '2026-05-01', { mode: 'at_publication', createdAt: '2026-04-01T00:00:00Z' })
  e = await as(c, U.adminA, () => err(() => call(c, 1))); rec('CURRENT ONLY: an older period cannot be published while a newer one exists (55000), nothing consumed', e && e.code === '55000', e && e.message)
  rec('CURRENT ONLY: the refused call changed nothing', (await remaining(c, 1)) === 3 && (await status(c, 1)) === 'draft')

  // ---- failed publication rolls back EVERYTHING
  await c.query('delete from public.living_expenses'); await c.query(`delete from public.living_maintenance_months where id = $1`, [per(2)])
  await expense(c, 1, { rem: 3 }); await expense(c, 2, { rem: 9, n: 3 }) // inconsistent counters on the SECOND expense (processed after the first)
  e = await as(c, U.adminA, async () => { const x = await err(() => call(c, 1)); return x })
  rec('ROLLBACK: inconsistent counters abort the whole publication (23514)', e && e.code === '23514', e && e.message)
  rec('ROLLBACK: the first expense (already processed) and the period are exactly as before: all-or-nothing', (await remaining(c, 1)) === 3 && (await status(c, 1)) === 'draft')

  // ---- rounding across a whole schedule: 20000 / 3 and others through repeated real publications
  let ok = true, detail = ''
  for (const [amount, n] of [[20000, 3], [100, 7], [999.99, 12], [0.05, 3], [33333.33, 9]]) {
    await c.query('delete from public.living_maintenance_months where apartment_id = $1', [APT.A]); await c.query('delete from public.living_expenses')
    await period(c, 1, APT.A, '2026-01-01', { status: 'published', createdAt: '2026-01-01T00:00:00Z' })
    await expense(c, 1, { amount, n, rem: n, month: per(1), createdAt: '2026-01-05T00:00:00Z' })
    let sum = 0
    for (let k = 1; k <= n; k++) {
      await period(c, 10 + k, APT.A, `2027-${String(k).padStart(2, '0')}-01`, { mode: 'at_publication', createdAt: `2026-02-${String(k).padStart(2, '0')}T00:00:00Z` }).catch(async () => { await period(c, 10 + k, APT.A, `${2027 + Math.floor((k - 1) / 12)}-${String(((k - 1) % 12) + 1).padStart(2, '0')}-01`, { mode: 'at_publication', createdAt: `2026-03-${String((k % 27) + 1).padStart(2, '0')}T00:00:00Z` }) })
      const x = await as(c, U.adminA, async () => { const res = await call(c, 10 + k); await c.query('savepoint s'); return res })
      // as() rolls back, so apply for real as the superuser-equivalent via a committed call
      await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U.adminA]); await c.query('set role authenticated')
      const real = (await c.query('select public.living_publish_period($1) as r', [per(10 + k)])).rows[0].r
      await c.query('reset role')
      if (real.consumed.length !== 1) { ok = false; detail = `amount ${amount} n ${n} k ${k}: ${JSON.stringify(real)}`; break }
      sum += Math.round(Number(real.consumed[0].amount) * 100)
      void x
    }
    if (ok && sum !== Math.round(amount * 100)) { ok = false; detail = `amount ${amount} over ${n}: sum ${sum / 100}` }
    if (ok && (await remaining(c, 1)) !== null) { ok = false; detail = `amount ${amount}: remaining not NULL at the end` }
    if (!ok) break
  }
  rec('ROUNDING: publishing a whole schedule period by period (20000/3, 100/7, 999.99/12, 0.05/3, 33333.33/9) bills EXACTLY the amount, the counter ends NULL', ok, detail)

  // ---- parity: SQL instalment arithmetic equals the TypeScript module on random cases
  const { instalmentAmount } = (() => { try { return require('tsx/cjs/api').require(path.join(repo, 'src/lib/living/recovery/instalments.ts'), __filename) } catch { return {} } })()
  if (instalmentAmount) {
    let bad = 0; let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    for (let i = 0; i < 1500; i++) { const amount = Math.round(rnd() * 5_000_000) / 100, n = 1 + Math.floor(rnd() * 36), k = 1 + Math.floor(rnd() * n)
      const sql = (await c.query('select (round($1::numeric * $2 / $3, 2) - round($1::numeric * ($2 - 1) / $3, 2))::text as v', [String(amount), k, n])).rows[0].v
      if (Number(sql) !== instalmentAmount(amount, n, k)) bad++ }
    rec('PARITY: the SQL instalment arithmetic equals the TypeScript module on 1,500 random cases', bad === 0, `${bad} mismatches`)
  } else rec('PARITY: TypeScript module loaded', false, 'tsx not available')

  // ---- concurrency: two simultaneous publications of the same period from two connections (committed)
  await c.end(); c = await fresh('recovery_race'); await c.query(MIG)
  await period(c, 1, APT.A, '2026-03-01', { mode: 'at_publication' }); await expense(c, 1, { rem: 3 }); await expense(c, 2, { rem: 2, amount: 600, n: 2, createdAt: '2026-01-11T00:00:00Z' })
  const mk = async () => { const x = await superClient('recovery_race'); await x.query('set role authenticated'); await x.query(`select set_config('request.jwt.claim.sub', $1, false)`, [U.adminA]); return x }
  const outcomes = []
  for (let round = 0; round < 5; round++) {
    await c.query(`update public.living_maintenance_months set status = 'draft', published_at = null where id = $1`, [per(1)]); await c.query(`update public.living_expenses set carry_forward_remaining = 3 where id = $1`, [exp(1)]); await c.query(`update public.living_expenses set carry_forward_remaining = 2 where id = $1`, [exp(2)])
    const [x1, x2, x3] = await Promise.all([mk(), mk(), mk()])
    const res = await Promise.all([x1, x2, x3].map((x) => x.query('select public.living_publish_period($1) as r', [per(1)]).then((q) => q.rows[0].r.result, (er) => 'ERR ' + er.code)))
    await Promise.all([x1, x2, x3].map((x) => x.end()))
    outcomes.push({ res: res.sort(), r1: await remaining(c, 1), r2: await remaining(c, 2) })
  }
  rec('CONCURRENCY: 3 simultaneous publications x 5 rounds: exactly ONE publishes, the others see already_published, each counter is consumed ONCE (3 to 2 and 2 to 1)', outcomes.every((o) => JSON.stringify(o.res) === JSON.stringify(['already_published', 'already_published', 'published']) && o.r1 === 2 && o.r2 === 1), outcomes)
  await c.end()

  // ---- migration safety: no historical row changes, re-runnable, preconditions
  c = await fresh('recovery_mig')
  await period(c, 1, APT.A, '2026-01-01', { status: 'published', createdAt: '2026-01-01T00:00:00Z' }); await expense(c, 1, { rem: 2 }); await expense(c, 2, { voided: '2026-01-02T00:00:00Z' })
  const fp = async () => (await c.query(`select md5(coalesce(string_agg(t::text, '|' order by id), '')) m from (select id, apartment_id, month, line_items, status, published_at, created_at from public.living_maintenance_months) t`)).rows[0].m + (await c.query(`select md5(coalesce(string_agg(t::text, '|' order by id), '')) m from public.living_expenses t`)).rows[0].m
  const before = await fp(); await c.query(MIG); const after = await fp()
  rec('MIGRATION: no existing period or expense row changed (fingerprints identical before and after); nothing historical is repaired', before === after)
  const again = await err(() => c.query(MIG)); rec('MIGRATION: re-running is safe (idempotent)', again === null, again && again.message)
  rec('MIGRATION: existing periods are marked at_draft_start (their instalments were consumed when they started)', (await c.query(`select count(*)::int n from public.living_maintenance_months where recovery_consumption <> 'at_draft_start'`)).rows[0].n === 0)
  const c2 = await fresh('recovery_pre'); await c2.query('alter table public.living_expenses drop column voided_at')
  const pre = await err(() => c2.query(MIG)); await c2.query('rollback').catch(() => {}); rec('MIGRATION: refuses to run when the expected columns are missing (precondition), changing nothing', pre && /precondition/.test(pre.message) && (await c2.query(`select count(*)::int n from information_schema.columns where table_name = 'living_maintenance_months' and column_name = 'recovery_consumption'`)).rows[0].n === 0, pre && pre.message)
  await c2.end()
  const c3 = await fresh('recovery_foreign'); await c3.query(`create function public.living_publish_period(a int, b int) returns int language sql as 'select 1'`)
  const frg = await err(() => c3.query(MIG)); await c3.query('rollback').catch(() => {}); rec('MIGRATION: refuses when a different overload of the function name exists', frg && /precondition/.test(frg.message), frg && frg.message); await c3.end()
  await c.end()

  console.log(`\nPostgreSQL ${v}: ${results.filter((x) => x.ok).length} passed, ${fails} failed`)
  if (out) fs.writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), postgres: v, migration_sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(repo, 'supabase', 'proposed', '20261208100000_living_recovery_atomic_publication.sql'))).digest('hex'), pass: results.filter((x) => x.ok).length, fail: fails, results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((x) => { console.error('ERR', x.message); process.exit(2) })

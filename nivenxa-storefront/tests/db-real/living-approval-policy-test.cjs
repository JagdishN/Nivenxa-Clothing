/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Configurable expense approval policy (package 6a) on REAL local PostgreSQL, synthetic data: legacy behaviour retained, single / maker-checker / threshold policies, policy snapshots (no silent weakening),
// duplicate, unauthorised and concurrent approval, audit records, privacy. LOCAL ONLY, not Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-approval-policy-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { APPROVAL, MIGRATIONS, createDb: openDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
// every connection is closed before its database is dropped: dropping with a client still attached makes the server kill it, and that unhandled error used to crash the run after all 25 checks
const open = []
const createDb = async (base, name) => { const x = await openDb(base, name); open.push(x); return x }
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const st = async (e) => (await S(`select status from public.biz_expenses where id = $1`, [e]))[0].status
const newExp = (amount, key = 'LIFT') => W(U.treas, `public.biz_create_expense($1,$2,null,'Synthetic Co','Test expense',$3,'2027-01-10','2027-01-10','operating','bank',null,null)`, [A, key, amount])
async function submitReady(amount) { const e = await newExp(amount); await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, `public.biz_decide_recovery($1,'none')`, [e]); return e }
async function build(name, upto = MIGRATIONS.length, approval = true) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$3,'101'),($2,$4,'201')`, [F1, FB, A, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'admin',null),($4,$6,'owner',$7),($5,$8,'admin',null)`, [U.admin1, U.treas, U.admin2, U.owner, U.adminB, A, F1, B])
  for (const m of MIGRATIONS.slice(0, upto)) await d.query(readMigration(m))
  if (approval) await d.query(readMigration(APPROVAL))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  return d
}
async function racer(user) { const x = new Client({ connectionString: (() => { const u = new URL(BASE); u.pathname = '/apdb'; return u.toString() })() }); await x.connect(); await x.query('set role authenticated'); await x.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user]); return x }

;(async () => {
  console.log('== Expense approval policy on real PostgreSQL (local) ==')
  // I. migration
  await build('apdb')
  rec('MIGRATION: applies after packages 1 to 5; a second run is refused', !!(await err(() => c.query(readMigration(APPROVAL)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  { const x = await createDb(BASE, 'apdb_order'); const e = await err(() => x.query(readMigration(APPROVAL))); rec('MIGRATION: refuses to run before the business module', e && /business module/.test(e.message)); await x.end() }
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_approval_policies','biz_expense_policy_applied','biz_expense_approvals') and relrowsecurity) rls,
     (select count(*)::int from pg_class k where relnamespace='public'::regnamespace and relname in ('biz_approval_policies','biz_expense_policy_applied','biz_expense_approvals') and (has_table_privilege('authenticated',k.oid,'INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('anon',k.oid,'SELECT'))) bad,
     (select count(*)::int from pg_proc p where proname in ('biz_set_approval_policy','biz_i_posters','biz_i_policy_for','biz_submit_expense','biz_approve_expense','biz_reject_expense') and p.prosecdef and coalesce(p.proconfig,'{}'::text[]) <> array['search_path=""']) path_bad,
     has_function_privilege('authenticated','public.biz_i_policy_for(uuid,numeric)','EXECUTE') helper, has_function_privilege('anon','public.biz_approve_expense(uuid)','EXECUTE') anon_fn`))[0]
  rec('SECURITY: RLS on the 3 new tables, no client writes, no anon, empty search_paths, internal helpers not callable', sec.rls === 3 && sec.bad === 0 && sec.path_bad === 0 && !sec.helper && !sec.anon_fn, JSON.stringify(sec))

  // II. legacy behaviour retained
  let e = await submitReady(5000)
  rec('LEGACY (no policy configured): the submitter cannot approve their own expense while others can (42501); another approver can', (await code(U.treas, 'public.biz_approve_expense($1)', [e])) === '42501' && (await code(U.admin1, 'public.biz_approve_expense($1)', [e])) === null && (await st(e)) === 'approved')
  { const row = (await S(`select mode, required_approvals from public.biz_expense_policy_applied where expense_id = $1`, [e]))[0]; rec('LEGACY: the applied policy is recorded as legacy with 1 required approval', row.mode === 'legacy' && row.required_approvals === 1) }
  {
    const eb = await W(U.adminB, `public.biz_create_expense($1,'LIFT',null,'Co','Sole admin',100,'2027-01-10','2027-01-10','operating','bank',null,null)`, [B]); await W(U.adminB, 'public.biz_submit_expense($1)', [eb]); await W(U.adminB, `public.biz_decide_recovery($1,'none')`, [eb])
    rec('SMALL APARTMENT: with one authorised person, the sole administrator can approve their own expense (legacy rule retained)', (await code(U.adminB, 'public.biz_approve_expense($1)', [eb])) === null && (await st(eb)) === 'approved')
    rec('SMALL APARTMENT: a strict policy cannot be chosen while fewer than two people can approve (55000); single can', (await code(U.adminB, `public.biz_set_approval_policy($1,'maker_checker',null,'strict please')`, [B])) === '55000' && (await code(U.adminB, `public.biz_set_approval_policy($1,'threshold',1000,'strict please')`, [B])) === '55000' && !(await code(U.adminB, `public.biz_set_approval_policy($1,'single',null,'small apartment')`, [B])))
  }

  // III. setting the policy
  rec('POLICY CHANGE: only an administrator may set it (treasurer, resident and other apartment refused); invalid modes and thresholds refused', (await code(U.treas, `public.biz_set_approval_policy($1,'single',null,'try it')`, [A])) === '42501' && (await code(U.owner, `public.biz_set_approval_policy($1,'single',null,'try it')`, [A])) === '42501' && (await code(U.adminB, `public.biz_set_approval_policy($1,'single',null,'try it')`, [A])) === '42501'
    && (await code(U.admin1, `public.biz_set_approval_policy($1,'weird',null,'try it')`, [A])) === '22023' && (await code(U.admin1, `public.biz_set_approval_policy($1,'threshold',null,'try it')`, [A])) === '22023' && (await code(U.admin1, `public.biz_set_approval_policy($1,'single',500,'try it')`, [A])) === '22023' && (await code(U.admin1, `public.biz_set_approval_policy($1,'single',null,'x')`, [A])) === '22023' && (await code(U.admin1, `public.biz_set_approval_policy($1,'threshold',0,'try it')`, [A])) === '22023')

  // IV. single
  await W(U.admin1, `public.biz_set_approval_policy($1,'single',null,'one approver is enough for us')`, [A])
  e = await submitReady(7000)
  rec('SINGLE: the submitter may approve their own expense; the applied policy and approver are recorded', (await code(U.treas, 'public.biz_approve_expense($1)', [e])) === null && (await st(e)) === 'approved' && (await S(`select mode from public.biz_expense_policy_applied where expense_id = $1`, [e]))[0].mode === 'single' && (await S(`select approver, decision, policy_mode, required_approvals, approval_no from public.biz_expense_approvals where expense_id = $1`, [e]))[0].approver === U.treas)

  // V. maker-checker
  await W(U.admin1, `public.biz_set_approval_policy($1,'maker_checker',null,'larger apartment now')`, [A])
  e = await submitReady(7000)
  rec('MAKER-CHECKER: the submitter can never approve (42501); another administrator can', (await code(U.treas, 'public.biz_approve_expense($1)', [e])) === '42501' && (await st(e)) === 'submitted' && (await code(U.admin2, 'public.biz_approve_expense($1)', [e])) === null && (await st(e)) === 'approved')
  rec('DUPLICATE APPROVAL: approving an already approved expense is refused (55000) and records nothing more', (await code(U.admin1, 'public.biz_approve_expense($1)', [e])) === '55000' && (await S(`select count(*)::int n from public.biz_expense_approvals where expense_id = $1 and decision = 'approve'`, [e]))[0].n === 1)
  rec('UNAUTHORISED APPROVAL: a resident and another apartment\'s administrator cannot approve (42501)', await (async () => { const e2 = await submitReady(300); return (await code(U.owner, 'public.biz_approve_expense($1)', [e2])) === '42501' && (await code(U.adminB, 'public.biz_approve_expense($1)', [e2])) === '42501' && (await st(e2)) === 'submitted' })())

  // VI. policy change does not weaken a pending expense
  const pend = await submitReady(900)
  await W(U.admin1, `public.biz_set_approval_policy($1,'single',null,'relaxing the policy')`, [A])
  rec('NO SILENT WEAKENING: an expense submitted under maker-checker stays under it after the policy is relaxed to single (the submitter is still refused)', (await code(U.treas, 'public.biz_approve_expense($1)', [pend])) === '42501' && (await S(`select mode from public.biz_expense_policy_applied where expense_id = $1`, [pend]))[0].mode === 'maker_checker')
  { const after = await submitReady(900); rec('NEW POLICY APPLIES TO NEW SUBMISSIONS: an expense submitted after the relaxation may be approved by its submitter', (await code(U.treas, 'public.biz_approve_expense($1)', [after])) === null) }
  rec('POLICY HISTORY: every change is a new append-only row with its reason; the current one is marked; history cannot be edited', await (async () => { const h = (await S(`select count(*)::int n from public.biz_approval_policies where apartment_id = $1`, [A]))[0].n; const ed = await err(() => c.query(`update public.biz_approval_policies set mode = 'single'`)); const del = await err(() => c.query(`delete from public.biz_approval_policies`)); return h === 3 && !!ed && !!del })())

  // VII. threshold
  await W(U.admin1, `public.biz_set_approval_policy($1,'threshold',10000,'big spend needs two')`, [A])
  const small = await submitReady(10000), big = await submitReady(10000.5 > 0 ? 20000 : 0)
  rec('THRESHOLD: an amount at or below the threshold needs one approval and the submitter may give it', (await S(`select required_approvals r from public.biz_expense_policy_applied where expense_id = $1`, [small]))[0].r === 1 && (await code(U.treas, 'public.biz_approve_expense($1)', [small])) === null && (await st(small)) === 'approved')
  rec('THRESHOLD: above it two approvals are required; the submitter is refused; one approval leaves it submitted; the same person cannot approve twice (23505); a second person completes it', (await S(`select required_approvals r from public.biz_expense_policy_applied where expense_id = $1`, [big]))[0].r === 2
    && (await code(U.treas, 'public.biz_approve_expense($1)', [big])) === '42501' && (await code(U.admin1, 'public.biz_approve_expense($1)', [big])) === null && (await st(big)) === 'submitted' && (await code(U.admin1, 'public.biz_approve_expense($1)', [big])) === '23505'
    && (await code(U.admin2, 'public.biz_approve_expense($1)', [big])) === null && (await st(big)) === 'approved')
  { const rows = await S(`select approver, approval_no, required_approvals, threshold from public.biz_expense_approvals where expense_id = $1 order by approval_no`, [big]); rec('THRESHOLD: both approvals are recorded in order with the threshold and requirement that applied', rows.length === 2 && rows[0].approver === U.admin1 && rows[1].approver === U.admin2 && rows.every((r) => r.required_approvals === 2 && Number(r.threshold) === 10000)) }
  rec('AUDIT: the approval policy change, the partial approval and the final approval are all in the audit trail with the policy details', (await S(`select count(*)::int n from public.fnd_audit_events where apartment_id = $1 and action in ('approval_policy_set','expense_approval_recorded','expense_approved')`, [A]))[0].n >= 8)

  // VIII. concurrency
  const cc = await submitReady(30000)
  { const a = await racer(U.admin1), b = await racer(U.admin2)
    const r = await Promise.allSettled([a.query('select public.biz_approve_expense($1)', [cc]), b.query('select public.biz_approve_expense($1)', [cc])])
    await a.end(); await b.end()
    rec('CONCURRENT APPROVAL: two different approvers at the same moment give exactly two recorded approvals and one approval transition', r.every((x) => x.status === 'fulfilled') && (await st(cc)) === 'approved' && (await S(`select count(*)::int n from public.biz_expense_approvals where expense_id = $1`, [cc]))[0].n === 2 && (await S(`select count(*)::int n from public.fnd_audit_events where object_id = $1::text and action = 'expense_approved'`, [cc]))[0].n === 1, JSON.stringify(r.map((x) => x.status))) }
  const cd = await submitReady(30000)
  { const a = await racer(U.admin1), b = await racer(U.admin1)
    const r = await Promise.allSettled([a.query('select public.biz_approve_expense($1)', [cd]), b.query('select public.biz_approve_expense($1)', [cd])])
    await a.end(); await b.end()
    rec('CONCURRENT DUPLICATE: the same approver twice at the same moment is counted once (the second is refused with 23505)', r.filter((x) => x.status === 'fulfilled').length === 1 && r.find((x) => x.status === 'rejected').reason.code === '23505' && (await st(cd)) === 'submitted' && (await S(`select count(*)::int n from public.biz_expense_approvals where expense_id = $1`, [cd]))[0].n === 1, JSON.stringify(r.map((x) => x.status))) }

  // IX. rejection and downstream
  const rj = await submitReady(1234)
  rec('REJECTION: needs a reason (22023); is recorded with the policy and reason; a rejected expense cannot then be approved (55000)', (await code(U.admin1, 'public.biz_reject_expense($1,$2)', [rj, 'x'])) === '22023' && (await code(U.admin2, 'public.biz_reject_expense($1,$2)', [rj, 'no invoice attached'])) === null && (await S(`select decision, note, policy_mode from public.biz_expense_approvals where expense_id = $1`, [rj]))[0].note === 'no invoice attached' && (await code(U.admin1, 'public.biz_approve_expense($1)', [rj])) === '55000')
  rec('STATE MACHINE UNCHANGED: an approved expense is recognised once, posting one balanced transaction', await (async () => { const n0 = (await S(`select count(*)::int n from public.fnd_ledger_transactions where apartment_id = $1`, [A]))[0].n; await W(U.admin1, 'public.biz_recognise_expense($1)', [big]); await W(U.admin1, 'public.biz_recognise_expense($1)', [big]); const n1 = (await S(`select count(*)::int n from public.fnd_ledger_transactions where apartment_id = $1`, [A]))[0].n; const bad = (await S(`select count(*)::int n from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) q`))[0].n; return n1 === n0 + 1 && bad === 0 })())

  // X. privacy
  const vis = async (u, v) => run(c, u, async () => (await c.query(`select count(*)::int n from public.${v}`)).rows[0].n, false)
  const pv = [await vis(U.admin1, 'biz_v_expense_approvals'), await vis(U.owner, 'biz_v_expense_approvals'), await vis(U.adminB, 'biz_v_expense_approvals'), await vis(U.owner, 'biz_v_approval_policy'), await vis(U.admin2, 'biz_v_approval_policy')]
  rec('PRIVACY: approval decisions and policy history are visible to managers of the apartment only (not residents; another apartment administrator sees only their own single decision)', pv[0] > 0 && pv[1] === 0 && pv[2] === 1 && pv[3] === 0 && pv[4] === 4, JSON.stringify(pv))

  // XI. expenses submitted BEFORE the migration keep the legacy rule
  await build('apdb_pre', MIGRATIONS.length, false)
  const pre = await submitReady(500)
  await c.query(readMigration(APPROVAL))
  await W(U.admin1, `public.biz_set_approval_policy($1,'single',null,'after migration')`, [A])
  rec('ROLLOUT: an expense submitted BEFORE the migration keeps the legacy rule even after a weaker policy is set (the submitter is refused; another administrator approves)', (await code(U.treas, 'public.biz_approve_expense($1)', [pre])) === '42501' && (await code(U.admin2, 'public.biz_approve_expense($1)', [pre])) === null && (await S(`select policy_mode from public.biz_expense_approvals where expense_id = $1`, [pre]))[0].policy_mode === 'legacy')

  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\nPostgreSQL: ${results.length - fails} passed, ${fails} failed`)
  for (const x of open) await x.end().catch(() => {})
  const a = new Client({ connectionString: BASE }); await a.connect(); for (const d of ['apdb', 'apdb_order', 'apdb_pre']) await a.query(`drop database if exists ${d} with (force)`); await a.end()
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

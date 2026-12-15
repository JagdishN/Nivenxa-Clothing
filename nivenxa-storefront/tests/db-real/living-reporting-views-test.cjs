/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Package 7i: reporting views. The spending-by-heading view must agree with the financial statement for every month (operating and capital), place a void in the
// month it was posted under the heading it reverses, show rows only to managers, and change no financial record. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-reporting-views-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const R = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const S = async (sql, p) => (await c.query(sql, p)).rows

;(async () => {
  c = await createDb(BASE, 'wb_reporting')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Report Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 5).toUpperCase(), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7i')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => { const r = await S(RECON); return r.filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail) }
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])

  // Spending in three months, four headings, operating and capital, from the operating fund, a void in a later month, and one in another apartment.
  const spend = async (ap, who, cat, amt, on, treat = 'operating') => {
    const e = await W(who, `public.biz_create_expense($1,$2,null,'Vendor','${cat} work',$3,$4,$4,$5,'bank',null,null)`, [ap, cat, amt, on, treat])
    await W(who, 'public.biz_submit_expense($1)', [e]); await W(who, `public.biz_decide_recovery($1,'none')`, [e])
    await W(ap === A ? U.admin1 : U.other, 'public.biz_approve_expense($1)', [e]); await W(who, 'public.biz_recognise_expense($1)', [e]); return e }
  await spend(A, U.treas, 'LIFT', 9000, '2026-07-10'); await spend(A, U.treas, 'LIFT', 1000, '2026-07-20'); await spend(A, U.treas, 'ELECTRICITY', 6400, '2026-07-25')
  const hk = await spend(A, U.treas, 'HOUSEKEEPING', 1800, '2026-08-03'); await spend(A, U.treas, 'MAINTENANCE_REPAIR', 15000, '2026-08-09')
  await spend(A, U.treas, 'MAINTENANCE_REPAIR', 42000, '2026-09-02', 'capital')
  await W(U.treas, `public.biz_void_expense($1,'entered twice','2026-09-05')`, [hk])
  await spend(B, U.other, 'LIFT', 777, '2026-07-11')
  rec('SETUP: six expenses in July to September (one capital), one voided in September, one in another apartment', true)

  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE creates no table and changes no financial record', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0)
  const pv = (await S(`select has_table_privilege('anon','public.biz_v_report_spending','SELECT') a, has_table_privilege('authenticated','public.biz_v_report_spending','SELECT') g, has_table_privilege('authenticated','public.biz_v_report_spending','INSERT') w,
     to_regclass('public.fnd_txn_date_idx') is not null i`))[0]
  rec('PRIVILEGES: anonymous users cannot read the view; signed-in users can only read it; the date index exists', !pv.a && pv.g && !pv.w && pv.i, J(pv))

  const rows = await R(U.treas, 'select month::text, kind, category_code, fund_code, amount::numeric, expenses from public.biz_v_report_spending where apartment_id = $1 order by 1, 2, 3', [A])
  const by = (m, k) => rows.filter((r) => r.month === m && r.kind === k).reduce((s, r) => s + num(r.amount), 0)
  const rep = await W(U.treas, `public.biz_financial_report($1,'monthly','2026-07-01','2026-09-30',false)`, [A])
  const agree = rep.periods.map((p) => ({ m: p.from, op: [by(p.from, 'operating'), num(p.statement.expenditure.operating)], cap: [by(p.from, 'capital'), num(p.statement.expenditure.capital)] }))
  rec('AGREEMENT: for every month the view\'s operating and capital totals equal the financial statement\'s expenditure', agree.every((x) => x.op[0] === x.op[1] && x.cap[0] === x.cap[1]) && agree.length === 3, J(agree))
  const jul = rows.filter((r) => r.month === '2026-07-01')
  rec('HEADINGS: July shows Lift 10,000 from two expenses and Electricity 6,400, both from the operating fund', J(jul.map((r) => [r.category_code, num(r.amount), num(r.expenses), r.fund_code])) === J([['ELECTRICITY', 6400, 1, 'OPERATING'], ['LIFT', 10000, 2, 'OPERATING']]), J(jul))
  const sep = rows.filter((r) => r.month === '2026-09-01')
  rec('VOID: the voided housekeeping expense is a negative 1,800 in September (when it was voided) under Housekeeping; August still shows the original 1,800',
    sep.some((r) => r.category_code === 'HOUSEKEEPING' && num(r.amount) === -1800 && r.kind === 'operating') && rows.some((r) => r.month === '2026-08-01' && r.category_code === 'HOUSEKEEPING' && num(r.amount) === 1800), J(rows))
  rec('CAPITAL: the 42,000 capital repair is shown as capital, not as operating spending', sep.some((r) => r.kind === 'capital' && num(r.amount) === 42000 && r.category_code === 'MAINTENANCE_REPAIR'), J(sep))
  rec('ISOLATION: the other apartment\'s spending is not in this apartment\'s rows, and its manager sees only their own', !rows.some((r) => num(r.amount) === 777) && J((await R(U.other, 'select distinct apartment_id from public.biz_v_report_spending')).map((r) => r.apartment_id)) === J([B]))
  rec('RESIDENTS: an owner sees no spending rows (the same rule as the financial report)', (await R(U.owner1, 'select count(*)::int n from public.biz_v_report_spending')).at(0).n === 0)

  // Switches: run the forward recovery twice, then re-enable, and compare the privilege.
  const dir = require('path').join(__dirname, '../../supabase/proposed/')
  const ex = (f) => c.query(fs.readFileSync(dir + f, 'utf8'))
  await ex('reporting-views-forward-recovery.sql'); await ex('reporting-views-forward-recovery.sql')
  const off = (await S(`select has_table_privilege('authenticated','public.biz_v_report_spending','SELECT') g`))[0].g
  await ex('reporting-views-forward-recovery-reenable.sql')
  const on = (await S(`select has_table_privilege('authenticated','public.biz_v_report_spending','SELECT') g`))[0].g
  rec('SWITCH: the forward recovery (run twice) closes the view and the re-enable opens it again', off === false && on === true, J({ off, on }))
  const post = await S(fs.readFileSync(dir + 'reporting-views-post-deploy-verification.sql', 'utf8'))
  rec('POST-DEPLOYMENT VERIFICATION passes', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
  rec('RECONCILIATION still passes', (await recon()).length === 0, J(await recon()))

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ suite: 'reporting-views', passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

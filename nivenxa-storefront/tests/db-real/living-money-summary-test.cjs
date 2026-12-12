/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// A flat's money at a glance (package 7b) on REAL local PostgreSQL, synthetic data: the figures the resident home page shows. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-money-summary-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const pay = (flat, key, on, amt) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, key, on, flat, amt])
const month = async (m) => { const per = await W(U.treas, `public.biz_create_period($1,$2)`, [A, m]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [per]); await W(U.treas, 'public.biz_calculate_period($1)', [per]); await W(U.treas, `public.biz_publish_period($1,$2)`, [per, 'publish-' + m]); return per }
const total = async (flat, m) => num((await S(`select b.total from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.flat_id = $1 and p.month = $2`, [flat, m]))[0].total)
const sum = (u, flat) => see(u, 'select * from public.biz_v_flat_money_summary where flat_id = $1', [flat]).then((r) => r[0])

;(async () => {
  c = await createDb(BASE, 'wb_summary')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Summary Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const rq = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person records in this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-10-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })

  const oct = await month('2026-10-01'); const t101o = await total(FL[101], '2026-10-01'), t102o = await total(FL[102], '2026-10-01')
  await pay(FL[101], 'pay-101-oct', '2026-10-15', 300)
  const nov = await month('2026-11-01'); const t101n = await total(FL[101], '2026-11-01'), t102n = await total(FL[102], '2026-11-01')
  await pay(FL[102], 'pay-102-nov', '2026-11-20', t102o + t102n + 250)
  await W(U.treas, `public.biz_post_adjustment($1,$2,'charge',100,'synthetic key replacement charge','adj-sum-1')`, [nov, FL[101]])
  await W(U.treas, `public.biz_collect_deposit($1,'dep-sum-1','2026-11-05','RENOVATION',1000,'BANK','upi','Owner of 101',$2,'Bathroom work')`, [A, FL[101]])
  rec('SETUP: two published months', t101o > 0 && t101n > 0 && !!oct, J({ t101o, t101n, t102o, t102n }))
  // privacy: a stored water summary of a published month lists two flats; a resident may see only their own entry, a manager both
  await c.query(`insert into public.biz_water_period_snapshots (period_id, apartment_id, month, rule, total_cost, recoverable, gap, common_units, flat_units, estimated_readings, prepared_by, flat_detail) values ($1,$2,'2026-10-01','{}',300,300,0,0,'{}',0,$3,$4)`, [oct, A, U.treas, J([{ flat: FL[101], flat_no: '101', units: 10, amount: 100 }, { flat: FL[102], flat_no: '102', units: 20, amount: 200 }])])
  const wd = async (u) => (await see(u, 'select flat_detail, total_cost from public.biz_v_water_billing_detail where apartment_id = $1', [A]))[0]
  const wo = await wd(U.owner1), wt = await wd(U.treas)
  rec('PRIVACY: a resident sees the building total and only their own flat in the water summary; a manager sees every flat', num(wo.total_cost) === 300 && wo.flat_detail.length === 1 && wo.flat_detail[0].flat_no === '101' && wt.flat_detail.length === 2 && (await see(U.other, 'select 1 from public.biz_v_water_billing_detail where apartment_id = $1', [A])).length === 0, J({ wo, wt }))

  // ══ flat 101: a partly paid old month, an unpaid current month, an adjustment and a deposit ══
  const s1 = await sum(U.owner1, FL[101])
  rec('CURRENT MONTH: November\'s bill, nothing paid on it', String(s1?.current_month).startsWith('2026-11') || new Date(s1?.current_month).getUTCMonth() === 10 ? num(s1.current_billed) === t101n && num(s1.current_paid) === 0 && num(s1.current_outstanding) === t101n : false, J(s1))
  rec('PREVIOUS DUES: what is left of October', num(s1.previous_outstanding) === t101o - 300 && num(s1.previous_bills_unpaid) === 1)
  rec('OTHER: the adjustment is owed but is on no bill', num(s1.other_outstanding) === 100 && num(s1.adjustments_charged) === 100)
  rec('TOTAL OWED is the ledger balance and the sum of the three parts (nothing counted twice)', num(s1.total_outstanding) === t101o - 300 + t101n + 100 && num(s1.total_outstanding) === num(s1.current_outstanding) + num(s1.previous_outstanding) + num(s1.other_outstanding)
    && num(s1.total_outstanding) === num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, FL[101]]))[0].b))
  rec('PAYMENTS: the one confirmed payment, with its receipt number', num(s1.payments_confirmed) === 300 && num(s1.last_payment_amount) === 300 && /^R-\d{6}$/.test(s1.last_receipt_no) && /^[0-9a-f-]{36}$/.test(s1.last_receipt_id), J(s1))
  rec('DEPOSIT: 1000 held for the flat, shown apart and not taken off what is owed', num(s1.deposits_held) === 1000 && num(s1.deposits) === 1)
  rec('LATE CHARGES: none, because no rule is in use', s1.late_charges_in_use === false && num(s1.late_charges) === 0)

  // ══ flat 102: everything paid, with an advance left ══
  const s2 = await sum(U.owner2, FL[102])
  rec('PAID UP: nothing owed; the extra 250 is an advance held, not a negative balance', num(s2.total_outstanding) === 0 && num(s2.current_paid) === t102n && num(s2.advance_available) === 250 && num(s2.previous_outstanding) === 0, J(s2))

  // ══ who sees what ══
  rec('ISOLATION: each resident sees only their own flat; another apartment\'s administrator sees nothing', (await see(U.owner1, 'select flat_id from public.biz_v_flat_money_summary')).every((r) => r.flat_id === FL[101]) && (await see(U.owner2, 'select flat_id from public.biz_v_flat_money_summary')).every((r) => r.flat_id === FL[102]) && (await see(U.other, 'select * from public.biz_v_flat_money_summary where apartment_id = $1', [A])).length === 0)
  rec('MANAGERS see every flat of their apartment', (await see(U.treas, 'select * from public.biz_v_flat_money_summary where apartment_id = $1', [A])).length === 2)
  rec('PRIVILEGES: anonymous users cannot read it', (await S(`select has_table_privilege('anon','public.biz_v_flat_money_summary','SELECT') a`))[0].a === false)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })

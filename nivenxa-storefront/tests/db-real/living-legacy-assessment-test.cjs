/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// The read-only assessment of the existing (legacy) data finds planted problems, reports a clean apartment as clean and changes nothing. LOCAL ONLY, synthetic data.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-legacy-assessment-test.cjs
const fs = require('fs'), path = require('path')
const { createDb } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const SQL = fs.readFileSync(path.resolve(__dirname, '../../supabase/proposed/living-legacy-pre-migration-assessment.sql'), 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', U = '10000000-0000-4000-8000-000000000001', U2 = '20000000-0000-4000-8000-000000000002'
const F = (n) => `f000000${n}-0000-4000-8000-00000000000${n}`, M = (n) => `c000000${n}-0000-4000-8000-00000000000${n}`, E = (n) => `e000000${n}-0000-4000-8000-00000000000${n}`
let n = 0, bad = 0
const rec = (name, ok, d = '') => { n++; if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + d)) }
;(async () => {
  const c = await createDb(BASE, 'legacy_assess'); const q = (s, p) => c.query(s, p)
  const look = async () => { await q('begin transaction read only'); const r = (await q(SQL)).rows; await q('commit'); return Object.fromEntries(r.map((x) => [x.seq, x])) }
  for (const u of [U, U2]) await q('insert into auth.users (id, email) values ($1, $2)', [u, u.slice(0, 2) + '@x.invalid'])
  for (const [id, code] of [[A, 'JA'], [B, 'JB']]) await q(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by, opening_cash_balance) values ($1,'Clean','x','x',$2,$3,0)`, [id, code, U])
  for (const [f, ap, no] of [[1, A, '1'], [2, A, '2'], [3, B, '9']]) await q('insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,$3)', [F(f), ap, no])
  for (const [u, ap] of [[U, A], [U2, B]]) await q(`insert into public.living_memberships (user_id, apartment_id, role) values ($1,$2,'admin')`, [u, ap])
  await q(`insert into public.living_maintenance_months (id, apartment_id, month, period_end, line_items, status, published_at, created_by) values ($1,$2,'2026-06-01','2026-06-30','[{"description":"Cleaning","amount":3000}]','published',now(),$3)`, [M(1), A, U])
  let r = await look()
  rec('A CLEAN APARTMENT passes, read inside a read-only transaction', r[0].status === 'PASS', JSON.stringify(Object.values(r).filter((x) => !['PASS', 'INFO'].includes(x.status))))
  const plant = [
    [110, `update public.living_flats set merged_into_flat_id = '${F(3)}' where id = '${F(2)}'`], [112, `insert into public.living_flats (apartment_id, flat_no) values ('${A}', ' 1')`], [113, `update public.living_flats set share_override = 2 where id = '${F(2)}'`],
    [114, `update public.living_apartments set flat_split = 'weighted' where id = '${A}'`], [115, `update public.living_apartments set shared_cost_divisor = 30 where id = '${A}'`], [116, `update public.living_apartments set opening_cash_balance = null where id = '${A}'`],
    [120, `update public.living_memberships set flat_id = '${F(3)}' where user_id = '${U}'`], [121, `update public.living_memberships set role = 'treasurer' where user_id = '${U}'`], [122, `update public.living_memberships set role = 'owner' where user_id = '${U}'`],
    [130, `update public.living_maintenance_months set line_items = '{}'`], [131, `update public.living_maintenance_months set line_items = '[{"description":"x","amount":"3,000"}]'`], [132, `update public.living_maintenance_months set line_items = '[{"amount":5}]'`], [133, `update public.living_maintenance_months set line_items = '[{"description":"x","amount":-5}]'`], [134, `update public.living_maintenance_months set line_items = '[{"description":"x","amount":5.005}]'`],
    [135, `insert into public.living_maintenance_months (apartment_id, month, period_end, line_items, status, created_by) values ('${A}','2026-06-20','2026-07-19','[]','published','${U}')`], [136, `update public.living_maintenance_months set period_end = '2026-06-25'`], [138, `update public.living_maintenance_months set status = 'draft'`],
    [141, `insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment, late_fee, previous_due) values ('${A}','${M(1)}','${F(1)}',5,0,5)`], [143, `insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, advance_payment, late_fee, previous_due) values ('${A}','${M(1)}','${F(1)}',0,9,0)`],
    [144, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ('${A}','${M(1)}','${F(3)}',5,'2026-06-05','upi','${U}')`],
    [146, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) select '${A}','${M(1)}','${F(1)}',5,'2026-06-05','upi','${U}' from generate_series(1,2)`], [147, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ('${A}','${M(1)}','${F(1)}',5,'2026-06-05','advance','${U}')`],
    [150, `insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by, paid_by, source) values ('${A}','${M(1)}','2026-06-05','x',5,'upi','${U}','association','water_sync')`],
    [151, `insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by, paid_by, source) values ('${A}','${M(1)}','2026-06-05','x',5,'upi','${U}','resident','manual')`],
    [152, `insert into public.living_expenses (apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by, paid_by, source, carry_forward_months, carry_forward_remaining) values ('${A}','${M(1)}','2026-06-05','x',5,'upi','${U}','association','manual',6,3)`],
    [155, `with e as (insert into public.living_expenses (id, apartment_id, maintenance_month_id, expense_date, description, amount, method, recorded_by, paid_by, resident_flat_id, source) values ('${E(1)}','${A}','${M(1)}','2026-06-05','x',5,'upi','${U}','resident','${F(1)}','manual') returning id) insert into public.living_reimbursement_settlements (apartment_id, expense_id, flat_id, settlement_type, amount, settled_by) select '${A}', id, '${F(1)}', 'cash', 6, '${U}' from e`],
    [160, `insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ('${A}','${F(1)}','2026-06-01',10,5)`], [161, `insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ('${A}','${F(1)}','2026-05-01',0,10),('${A}','${F(1)}','2026-06-01',12,15)`],
    [163, `insert into public.living_water_bill_snapshots (apartment_id, flat_id, month, base_rate_per_1000l, billing_method, computed_charge, manual_adjustment, final_charge) values ('${A}','${F(1)}','2026-06-01',1,'standard',10,1,10)`], [164, `insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading) values ('${A}','${F(1)}','2026-06-01',1,5)`],
    [170, `insert into public.living_financial_statements (apartment_id, maintenance_month_id, opening_balance, collections, expenses, closing_balance, outstanding_dues, published_by) values ('${A}','${M(1)}',1,1,1,5,0,'${U}')`],
  ]
  for (const [seq, sql] of plant) {
    await q('begin'); let d = ''
    try { await q(`set local session_replication_role = replica`); await q(sql); const x = (await q(SQL)).rows; const hit = x.find((y) => y.seq === String(seq) || y.seq === seq); d = hit ? hit.status : 'absent'; rec(`PLANTED problem ${seq} (${hit?.check_name}) is found`, ['BLOCK', 'REVIEW'].includes(d) && x.find((y) => Number(y.seq) === 0).status !== 'PASS', d) } catch (e) { rec(`PLANTED problem ${seq}`, false, e.message) }
    await q('rollback')
  }
  r = await look(); rec('NOTHING WAS CHANGED: the apartment is clean again', r[0].status === 'PASS')
  rec('NO PERSONAL TEXT is printed (only counts and apartment ids)', !/Cleaning|@x\.invalid/.test(JSON.stringify(r)))
  // the before-and-after fingerprint: stable, sensitive to one changed value, and unchanged by applying all the packages
  const FP = fs.readFileSync(path.resolve(__dirname, '../../supabase/proposed/living-legacy-fingerprint.sql'), 'utf8')
  const finger = async () => { await q('begin transaction read only'); const x = (await q(FP)).rows; await q('commit'); return JSON.stringify(x) }
  const before = await finger(); rec('FINGERPRINT: the same data gives the same fingerprint', before === await finger())
  await q(`update public.living_flats set flat_no = '1x' where id = '${F(1)}'`); rec('FINGERPRINT: one changed value changes it', before !== await finger()); await q(`update public.living_flats set flat_no = '1' where id = '${F(1)}'`)
  const mig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../supabase/proposed/migration-manifest.json'), 'utf8')).packages
  for (const p of mig) { try { await q(fs.readFileSync(path.resolve(__dirname, '../../supabase/proposed', p.file), 'utf8')) } catch (e) { throw new Error(p.key + ': ' + e.message) } }
  rec(`FINGERPRINT: applying all ${mig.length} packages leaves every existing table exactly as it was`, before === await finger())
  console.log(`\n${n - bad}/${n} passed`); await c.end(); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

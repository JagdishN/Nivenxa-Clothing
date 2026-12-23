/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// R36: READINESS in the strict financial acceptance reconciliation, on REAL local PostgreSQL with synthetic data. An apartment without a regional configuration in force
// today must be reported by name as NOT READY (never silently skipped, never a PASS overall), while every other apartment is still fully checked and genuine discrepancies,
// records without a configuration, a ledger in another currency and unexpected errors still FAIL or stop the query. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-reconciliation-readiness-test.cjs [results.json]
const fs = require('fs'), path = require('path')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const RECON = fs.readFileSync(path.join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminC: uid(5), adminD: uid(6) }
const AP = { A: 'a0000000-0000-4000-8000-00000000000a', B: 'b0000000-0000-4000-8000-00000000000b', C: 'c0000000-0000-4000-8000-00000000000c', D: 'd0000000-0000-4000-8000-00000000000d' }
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f3000000-0000-4000-8000-000000000003', 301: 'f4000000-0000-4000-8000-000000000004', 401: 'f5000000-0000-4000-8000-000000000005' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const accept = async (sql = RECON) => {
  const rows = (await c.query(sql)).rows
  const st = (s) => (rows.find((r) => Number(r.seq) === s) || {}).status
  return { rows, overall: st(0), integrity: st(1), cutover: st(2), notReady: rows.filter((r) => r.status === 'NOT READY' && Number(r.seq) === 5).map((r) => r.detail), failing: rows.filter((r) => r.status === 'FAIL').map((r) => Number(r.seq)) }
}
const show = (a) => JSON.stringify({ overall: a.overall, integrity: a.integrity, cutover: a.cutover, failing: a.failing, notReady: a.notReady })
const inTx = async (sql, fn) => { await c.query('begin'); await c.query('set local session_replication_role = replica'); try { await c.query(sql); return await fn() } finally { await c.query('rollback') } }
const addApartment = async (key, flat) => {
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [AP[key], 'Apartment ' + key, 'J' + key, U.admin1])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [FL[flat], AP[key], String(flat)])
}

;(async () => {
  console.log('== R36: reconciliation readiness on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'rr_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await addApartment('A', 101)
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'102',1000)`, [FL[102], AP.A])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5)`, [U.admin1, U.treas, U.owner, AP.A, FL[101]])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [AP.A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [AP.A]); await c.query('select public.fnd_init_apartment($1)', [AP.A]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }

  // 1. one configured apartment with balanced records
  const per = await W(U.treas, 'public.biz_create_period($1,$2)', [AP.A, '2027-01-01'])
  await W(U.treas, `public.biz_set_period_charge($1,$2,'equal',$3,'{}')`, [per, 'General maintenance', 2000]); await W(U.treas, 'public.biz_calculate_period($1)', [per]); await W(U.treas, 'public.biz_publish_period($1,$2)', [per, 'rr-jan'])
  await W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null::jsonb)`, [AP.A, 'rr-p1', '2027-01-10', FL[101], 600])
  let a = await accept()
  rec('1. CONFIGURED AND BALANCED: overall PASS, integrity PASS, cutover readiness PASS, nothing NOT READY', a.overall === 'PASS' && a.integrity === 'PASS' && a.cutover === 'PASS' && a.notReady.length === 0 && a.failing.length === 0, show(a))
  rec('1. the amount checks ran for the configured apartment (check 30 present and PASS)', a.rows.some((r) => Number(r.seq) === 30 && r.status === 'PASS'), show(a))

  // 2. an apartment without any regional configuration
  await addApartment('B', 201)
  // optional: NIVENXA_OLD_RECON=<the previous file> shows the defect this revision corrects
  let threw = null
  if (process.env.NIVENXA_OLD_RECON) { try { await c.query(fs.readFileSync(process.env.NIVENXA_OLD_RECON, 'utf8')) } catch (e) { threw = e } }
  if (process.env.NIVENXA_OLD_RECON) rec('2. BEFORE R36 the previous check could not run at all (it raised: ' + (threw && threw.message) + ')', !!threw && threw.code === '55000', threw ? threw.message : 'did not raise')
  a = await accept()
  rec('2. UNCONFIGURED APARTMENT: overall NOT READY (never PASS), integrity PASS, cutover readiness NOT READY', a.overall === 'NOT READY' && a.integrity === 'PASS' && a.cutover === 'NOT READY', show(a))
  rec('2. it is identified by id and name, with the missing prerequisite and the checks not completed', a.notReady.length === 1 && a.notReady[0].includes(AP.B) && a.notReady[0].includes('Apartment B') && a.notReady[0].includes('no regional configuration exists') && a.notReady[0].includes('30, 40, 50, 60, 70, 75, 90, 110'), show(a))
  rec('2. cutover readiness counts it: 1 of 2 apartments not ready', /apartments_not_ready=1 of 2/.test(a.rows.find((r) => Number(r.seq) === 2).detail), a.rows.find((r) => Number(r.seq) === 2).detail)
  rec('2. checks 6 and 7 ran and pass (the unconfigured apartment holds no financial record)', [6, 7].every((s) => a.rows.some((r) => Number(r.seq) === s && r.status === 'PASS')), show(a))

  // 3. mixed readiness: B unconfigured, C configured only from a future date, D configured
  await addApartment('C', 301); await addApartment('D', 401)
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,'admin',null),($3,$4,'admin',null)`, [U.adminC, AP.C, U.adminD, AP.D])
  await run(c, U.adminD, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [AP.D]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [AP.D]); await c.query('select public.fnd_init_apartment($1)', [AP.D]) }, true)
  await run(c, U.adminC, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [AP.C]); await c.query(`select public.fnd_apply_regional_template($1,'IN',(current_date + 30))`, [AP.C]) }, true)
  a = await accept()
  const cRow = a.notReady.find((d) => d.includes(AP.C)) || ''
  rec('3. MIXED: B and C NOT READY, A and D fully checked; overall NOT READY; cutover 2 of 4', a.overall === 'NOT READY' && a.integrity === 'PASS' && a.notReady.length === 2 && !a.notReady.some((d) => d.includes(AP.A) || d.includes(AP.D)) && /apartments_not_ready=2 of 4/.test(a.rows.find((r) => Number(r.seq) === 2).detail), show(a))
  rec('3. a configuration that starts in the future is reported with its start date', cRow.includes('its first regional configuration starts'), cRow)

  // 4. a genuine discrepancy in a configured apartment still FAILS while others are NOT READY
  a = await inTx(`update public.biz_maint_bills set total = total + 10 where id = (select id from public.biz_maint_bills where status = 'published' and apartment_id = '${AP.A}' limit 1)`, accept)
  rec('4. DISCREPANCY: overall FAIL (not NOT READY), integrity FAIL, the amount check 30 and the bill check 100 fail for the configured apartment', a.overall === 'FAIL' && a.integrity === 'FAIL' && a.failing.includes(30) && a.failing.includes(100), show(a))
  a = await inTx(`update public.fnd_ledger_entries set amount = amount + 1 where id = (select id from public.fnd_ledger_entries where apartment_id = '${AP.A}' order by id desc limit 1)`, accept)
  rec('4. DISCREPANCY: an unbalanced ledger transaction fails check 10 with unconfigured apartments present', a.overall === 'FAIL' && a.failing.includes(10), show(a))

  // 5. invalid or inconsistent regional configuration
  a = await inTx(`update public.fnd_ledger_transactions set currency_code = 'USD' where id = (select id from public.fnd_ledger_transactions where apartment_id = '${AP.A}' limit 1)`, accept)
  rec('5. INCONSISTENT: a ledger transaction in a currency other than the configuration in force on its date fails check 7', a.overall === 'FAIL' && a.failing.includes(7), show(a))
  a = await inTx(`update public.fnd_ledger_transactions set txn_date = '2020-01-01' where id = (select id from public.fnd_ledger_transactions where apartment_id = '${AP.A}' limit 1)`, accept)
  rec('5. INCONSISTENT: a ledger transaction dated before the first configuration fails check 6', a.overall === 'FAIL' && a.failing.includes(6), show(a))
  a = await inTx(`delete from public.fnd_apartment_settings where apartment_id = '${AP.A}'`, accept)
  rec('5. INVALID: an apartment whose configuration is missing although it holds records is NOT READY and fails check 6 (overall FAIL)', a.overall === 'FAIL' && a.failing.includes(6) && a.notReady.some((d) => d.includes(AP.A)), show(a))
  a = await inTx(`update public.fnd_apartment_settings set currency_code = 'USD' where apartment_id = '${AP.A}'`, accept)
  rec('5. INCONSISTENT: the configuration changed to another currency after the ledger was written fails check 7', a.overall === 'FAIL' && a.failing.includes(7), show(a))

  // 6. an unexpected database error is NOT absorbed
  threw = null
  try { await inTx('alter table public.biz_maint_bills rename to biz_maint_bills_moved', accept) } catch (e) { threw = e }
  rec('6. UNEXPECTED ERROR: a missing relation stops the reconciliation with the database error (nothing is reported as PASS or NOT READY)', !!threw && threw.code === '42P01', threw ? threw.code + ' ' + threw.message : 'no error')
  threw = null
  try { await inTx(`select 1`, () => accept(RECON.replace('public.biz_i_bill_paid(bl.id)', 'public.biz_i_bill_paid_missing(bl.id)'))) } catch (e) { threw = e }
  rec('6. UNEXPECTED ERROR: a missing function stops the reconciliation with the database error', !!threw && threw.code === '42883', threw ? threw.code + ' ' + threw.message : 'no error')

  // the check stays read-only
  const before = (await c.query(`select count(*) n from public.fnd_apartment_settings`)).rows[0].n
  await c.query('begin read only'); await c.query(RECON); await c.query('rollback')
  rec('the reconciliation runs inside a READ ONLY transaction and inserts no regional configuration', (await c.query(`select count(*) n from public.fnd_apartment_settings`)).rows[0].n === before)

  await c.end()
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ suite: 'living-reconciliation-readiness', results }, null, 2))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERROR', e.message); process.exit(2) })

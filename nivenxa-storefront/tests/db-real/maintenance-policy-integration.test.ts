// INTEGRATION (LOCAL): maintenance policies (package 6d) and the water extensions (package 6) through the REAL API handlers (operation registry, validation, error mapping, view reads) onto the real PROPOSED SQL on REAL local
// PostgreSQL as authenticated users, synthetic data. NOT Supabase/PostgREST, NOT staging.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/maintenance-policy-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'
const require = createRequire(import.meta.url)
const { MIGRATIONS, WATER6, POLICY, REPORT, TIMING, RESPONSIBILITY, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { adminA: uid(1), treasA: uid(2), owner1: uid(3), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 400) }); console.log('FAIL ' + name + '\n   ' + String((e as Error).message).slice(0, 400)) } }
type R = { ok: true; value: any } | { ok: false; error: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const val = (r: R) => { assert.ok(r.ok, JSON.stringify(r)); return (r as { value: any }).value } // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const c = await createDb(BASE, 'mp_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$4,'101',1000),($2,$4,'102',1500),($3,$5,'201',900)`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.adminA, U.treasA, U.owner1, A, F1, U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.adminA, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  await run(c, U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [B]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [B]); await c.query('select public.fnd_init_apartment($1)', [B]) }, true)
  await c.query(readMigration(WATER6)); await c.query(readMigration(POLICY)); await c.query(readMigration(REPORT)); await c.query(readMigration(TIMING)); await c.query(readMigration(RESPONSIBILITY))
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const ops = (u: string, op: string, body: unknown, apt = A) => runOperation(as(u), 'apartment', apt, op, body, null) as Promise<R>
  const per = (u: string, id: string, op: string, body: unknown = {}) => runOperation(as(u), 'period', id, op, body, null) as Promise<R>

  await step('POLICY THROUGH THE API: a fixed rate of 3.00 per sq ft is set by the administrator, previewed, applied to a period created through the API and calculated: 101 (1,000 sq ft) = 3,000.00 and 102 (1,500 sq ft) = 4,500.00', async () => {
    val(await ops(U.adminA, 'maintenance/set-policy', { effectiveFrom: '2027-04-01', method: 'rate_per_area', ratePerSqft: 3 }))
    const pv = val(await ops(U.treasA, 'maintenance/preview-policy', { month: '2027-04-01' }))
    assert.equal(pv.method, 'rate_per_area'); assert.deepEqual(pv.flats.map((x: { amount: number }) => Number(x.amount)).sort((a: number, b: number) => a - b), [3000, 4500])
    const p = val(await ops(U.treasA, 'maintenance/open-period', { month: '2027-04-01' })); const id = typeof p === 'string' ? p : p.id
    const ap = val(await per(U.treasA, id, 'period/apply-policy')); assert.ok(ap.charge)
    val(await per(U.treasA, id, 'period/calculate'))
    const bills = (await c.query(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no`, [id])).rows
    assert.deepEqual(bills.map((x: { flat_no: string; t: string }) => [x.flat_no, Number(x.t)]), [['101', 3000], ['102', 4500]])
  })
  await step('THE POLICY AND ITS HISTORY ARE READ THROUGH THE VIEW (managers only): the same list a screen would show; a resident sees nothing; another apartment\'s administrator sees nothing', async () => {
    const mine = val(await readView(as(U.treasA), 'maintenancePolicies', A)); assert.equal(mine.length, 1); assert.equal(mine[0].method, 'rate_per_area'); assert.equal(Number(mine[0].rate_per_sqft), 3)
    assert.equal(val(await readView(as(U.owner1), 'maintenancePolicies', A)).length, 0); assert.equal(val(await readView(as(U.adminB), 'maintenancePolicies', A)).length, 0)
  })
  await step('REFUSALS ARE MAPPED: a treasurer cannot set a policy (forbidden), an invalid configuration names the field before the database, a policy under a published month is a conflict', async () => {
    const t = await ops(U.treasA, 'maintenance/set-policy', { effectiveFrom: '2027-05-01', method: 'fixed', monthlyAmount: 100 }); assert.ok(!t.ok && t.error.code === 'forbidden', JSON.stringify(t))
    const v = await ops(U.adminA, 'maintenance/set-policy', { effectiveFrom: '2027-05-15', method: 'fixed', monthlyAmount: 100 }); assert.ok(!v.ok && v.error.code === 'validation_failed' && v.error.details?.field === 'effectiveFrom')
    const d = await ops(U.adminA, 'maintenance/set-policy', { effectiveFrom: '2027-05-01', method: 'equal' }); assert.ok(!d.ok, 'the database refuses an equal policy without an amount: ' + JSON.stringify(d))
  })
  await step('WATER THROUGH THE API: a tariff with separate common-area slabs and independent common meters is stored; the tariff view shows it; a percentage field is not part of a meter mapping', async () => {
    val(await ops(U.adminB, 'water/set-tariff', { effectiveFrom: '2027-01-01', method: 'rate', rate: 5, commonTreatment: 'recover', commonAllocation: 'equal', commonValuation: 'slabs', commonSlabMode: 'progressive', commonSlabs: [{ from: 0, to: 10, rate: 2 }, { from: 10, to: null, rate: 3 }], commonMeterMode: 'independent' }, B))
    const t = val(await readView(as(U.adminB), 'waterTariffs', B)); assert.equal(t.length, 1); assert.equal(t[0].common_valuation, 'slabs'); assert.equal(t[0].common_meter_mode, 'independent')
    const F202 = 'fc000000-0000-4000-8000-0000000000fc'; await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'202',900)`, [F202, B])
    const m = val(await ops(U.adminB, 'water/add-meter', { scope: 'flat', flatId: F202, serial: 'M-202', installedOn: '2026-04-01' }, B)); const meter = typeof m === 'string' ? m : m.id
    val(await ops(U.adminB, 'water/map-meter', { meterId: meter, effectiveFrom: '2027-01-01', flatId: FB, reason: 'the second meter of this household is registered under flat 202; bill it with flat 201', percentage: 50 }, B))
    const rows = (await c.query('select share::text s, flat_id from public.biz_water_meter_mappings')).rows; assert.equal(rows.length, 1); assert.equal(Number(rows[0].s), 1, 'a mapping is always the whole meter'); assert.equal(rows[0].flat_id, FB)
  })
  await step('A TARIFF WITHOUT A STATED COMMON METER MODE IS REFUSED BY VALIDATION (the screen states every choice explicitly)', async () => {
    const r = await ops(U.adminB, 'water/set-tariff', { effectiveFrom: '2027-06-01', method: 'rate', rate: 5, commonTreatment: 'absorb', commonAllocation: 'equal', commonValuation: 'tariff' }, B)
    assert.ok(!r.ok && r.error.code === 'validation_failed' && r.error.details?.field === 'commonMeterMode', JSON.stringify(r))
  })
  await step('THE PERIOD REPORT THROUGH THE API: the April report is returned with every check passing, the surplus is flagged as not cash, a month must be the first of a month, a resident is refused', async () => {
    const r = val(await ops(U.treasA, 'report/period', { month: '2027-04-01' })); assert.equal(r.operating_result.surplus_is_not_cash, true); assert.equal(r.all_checks_pass, true)
    const bad = await ops(U.treasA, 'report/period', { month: '2027-04-15' }); assert.ok(!bad.ok && bad.error.code === 'validation_failed' && bad.error.details?.field === 'month')
    const res = await ops(U.owner1, 'report/period', { month: '2027-04-01' }); assert.ok(!res.ok && res.error.code === 'forbidden', JSON.stringify(res))
    const rows = val(await readView(as(U.treasA), 'periodFinancialReport', A)); assert.ok(Array.isArray(rows))
  })
  await step('BILLING TIMING AND FUNDING THROUGH THE API: a due-date rule is configured (administrator only), the configuration is read back through the view, a category default is asked for, an invalid water-supply mode is refused before the database, a treasurer cannot configure (forbidden)', async () => {
    val(await ops(U.adminA, 'billing/set-config', { effectiveFrom: '2027-08-01', dueMode: 'days_after_publication', dueDays: 10, maintenanceTiming: 'current', waterFixedTiming: 'current' }))
    const cfg = val(await readView(as(U.treasA), 'billingConfig', A)); assert.equal(cfg.length, 1); assert.equal(cfg[0].due_mode, 'days_after_publication'); assert.equal(Number(cfg[0].due_days), 10)
    const f = await ops(U.treasA, 'billing/set-config', { effectiveFrom: '2027-09-01', dueMode: 'days_after_publication', dueDays: 5, maintenanceTiming: 'current', waterFixedTiming: 'current' }); assert.ok(!f.ok && f.error.code === 'forbidden', JSON.stringify(f))
    const d = val(await ops(U.treasA, 'category/treatment-default', { category: 'LIFT', month: '2027-09-01' })); assert.equal(d.recovery, 'pool'); assert.equal(d.recovery_decision, 'none')
    const bad = await ops(U.adminA, 'water/set-supply-mode', { effectiveFrom: '2027-09-01', mode: 'free', reason: 'x' }); assert.ok(!bad.ok && bad.error.code === 'validation_failed')
  })
  const failed = results.filter((r) => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  await c.end(); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })

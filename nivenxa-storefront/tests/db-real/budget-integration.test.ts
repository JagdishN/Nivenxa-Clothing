// INTEGRATION (LOCAL): budget-based maintenance and reconciliation (6l) through the REAL API handlers onto the real PROPOSED SQL from the canonical manifest, on REAL local PostgreSQL, synthetic data. NOT Supabase/PostgREST, NOT staging.
// installed from the CANONICAL manifest, on REAL local PostgreSQL as authenticated users, synthetic data. NOT Supabase/PostgREST, NOT staging.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/budget-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'
const require = createRequire(import.meta.url)
const { createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { adminA: uid(1), treasA: uid(2), owner1: uid(3), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 600) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 400)) } }
type R = { ok: true; value: any } | { ok: false; error: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const val = (r: R) => { assert.ok(r.ok, JSON.stringify(r)); return (r as { value: any }).value } // eslint-disable-line @typescript-eslint/no-explicit-any
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const addDays = (s: string, n: number) => { const t = new Date(s + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }

async function main() {
  assert.deepEqual(manifest.verify(), [])
  const c = await createDb(BASE, 'bi_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$4,'101',1000),($2,$4,'102',1500),($3,$5,'201',900)`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.adminA, U.treasA, U.owner1, A, F1, U.adminB, B])
  for (const p of manifest.ordered({ until: '4' })) await c.query(readMigration(p.file))
  for (const [u, a] of [[U.adminA, A], [U.adminB, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const ops = (u: string, op: string, body: unknown, apt = A) => runOperation(as(u), 'apartment', apt, op, body, null) as Promise<R>
  const per = (u: string, id: string, op: string, body: unknown = {}) => runOperation(as(u), 'period', id, op, body, null) as Promise<R>
  // financial configuration now changes only through the change-request lifecycle (package 6j): propose, decide, apply
  const life = async (u: string, propose: string, body: Record<string, unknown>) => { const p = val(await ops(u, propose, body)); const id = typeof p === 'string' ? p : p.id; val(await ops(U.adminA, 'change/decide', { requestId: id, approve: true, note: 'approved after review', confirm: true })); const ar = await ops(U.adminA, 'change/apply', { requestId: id, confirm: true }); const a = val(ar); assert.equal(a.applied, true, 'apply of ' + propose + ' returned ' + JSON.stringify(ar)); return a.result as string }
  const publish = async (u: string, id: string, key: string) => { const r = await (as(u) as unknown as { rpc: (f: string, a: unknown) => Promise<{ error: { code: string } | null }> }).rpc('biz_publish_period', { p_period: id, p_key: key }); assert.equal(r.error, null, JSON.stringify(r.error)) }
  const rpc = async (u: string, f: string, a: unknown) => { const r = await (as(u) as unknown as { rpc: (f: string, a: unknown) => Promise<{ data: unknown; error: { code: string; message: string } | null }> }).rpc(f, a); assert.equal(r.error, null, JSON.stringify(r.error)); return r.data }
  const lines = [{ category: 'MAINTENANCE_REPAIR', amount: 45000 }, { category: 'SECURITY', amount: 22500 }]
  let apr = '', recId = ''
  await step('A BUDGET IS PROPOSED, DECIDED AND APPLIED THROUGH THE API; the maintenance-policy operation cannot create it; bad lines are validation errors', async () => {
    const dir = await ops(U.adminA, 'change/propose-maintenance-policy', { effectiveFrom: '2026-04-01', method: 'budget', changeReason: 'try the budget method directly' }); assert.ok(!dir.ok)
    const dup = await ops(U.adminA, 'change/propose-budget', { startMonth: '2026-04-01', months: 9, frequency: 'monthly', allocation: 'equal', lines: [lines[0], lines[0]], changeReason: 'duplicate categories in the lines' }); assert.ok(!dup.ok)
    const uneven = await ops(U.adminA, 'change/propose-budget', { startMonth: '2026-04-01', months: 7, frequency: 'monthly', allocation: 'equal', lines, changeReason: 'a total that does not divide into seven months' }); assert.ok(uneven.ok, 'an uneven total is accepted (cumulative rounding)')
    assert.ok((await ops(U.adminA, 'change/withdraw', { requestId: val(uneven), reason: 'only checking that an uneven total is accepted' })).ok)
    const treas = await ops(U.treasA, 'change/propose-budget', { startMonth: '2026-04-01', months: 9, frequency: 'monthly', allocation: 'equal', lines, changeReason: 'a treasurer is not a proposer by default' }); assert.ok(!treas.ok && treas.error.code === 'forbidden')
    await life(U.adminA, 'change/propose-budget', { startMonth: '2026-04-01', months: 9, frequency: 'monthly', allocation: 'equal', lines, note: 'FY budget', changeReason: 'annual budget approved at the general meeting' })
    const b = val(await readView(as(U.treasA), 'maintenanceBudgets', A)); assert.equal(b.length, 1); assert.equal(Number(b[0].total), 67500); assert.equal(Number(b[0].monthly_amount), 7500)
    assert.equal(val(await readView(as(U.treasA), 'budgetLines', A)).length, 2)
    assert.equal(val(await readView(as(U.owner1), 'maintenanceBudgets', A)).length, 0, 'a resident sees no budgets')
  })
  await step('THE BUDGET BILLS THROUGH THE EXISTING ENGINE: April is billed 7,500 shared equally (3,750 each for two flats)', async () => {
    const p = val(await ops(U.treasA, 'maintenance/open-period', { month: '2026-04-01' })); apr = typeof p === 'string' ? p : p.id
    await rpc(U.treasA, 'biz_apply_maintenance_policy', { p_period: apr }); await rpc(U.treasA, 'biz_calculate_period', { p_period: apr }); await rpc(U.treasA, 'biz_publish_period', { p_period: apr, p_key: 'bi-apr' })
    const bills = (await c.query('select total::numeric t from public.biz_maint_bills where period_id = $1', [apr])).rows; assert.equal(bills.length, 2); assert.ok(bills.every((x: { t: string }) => Number(x.t) === 3750))
  })
  await step('RECONCILIATION IS RECORDED THROUGH THE API (variance only): a treasurer records, a resident is forbidden, the view separates the five figures and nothing is charged', async () => {
    const adjBefore = (await c.query('select count(*)::int n from public.biz_maint_adjustments')).rows[0].n
    const noWin = await ops(U.treasA, 'budget/record-reconciliation', { budgetId: val(await readView(as(U.treasA), 'maintenanceBudgets', A))[0].budget_id, windowStart: '2026-12-01' }); assert.ok(!noWin.ok, 'a window that has not ended')
    const bid = val(await readView(as(U.treasA), 'maintenanceBudgets', A))[0].budget_id
    const res = await ops(U.owner1, 'budget/record-reconciliation', { budgetId: bid, windowStart: '2026-04-01' }); assert.ok(!res.ok && res.error.code === 'forbidden')
    const r = val(await ops(U.treasA, 'budget/record-reconciliation', { budgetId: bid, windowStart: '2026-04-01' })); recId = typeof r === 'string' ? r : r.id
    const v = val(await readView(as(U.treasA), 'budgetReconciliations', A)); assert.equal(v.length, 1); const x = v[0]
    assert.equal(Number(x.budgeted), 7500); assert.equal(Number(x.billed), 7500); assert.equal(Number(x.actual_eligible), 0); assert.equal(Number(x.collected), 0); assert.equal(Number(x.variance_billed), 7500); assert.equal(x.is_latest, true)
    assert.equal(val(await readView(as(U.treasA), 'budgetReconciliationLines', A)).length, 2)
    assert.equal((await c.query('select count(*)::int n from public.biz_maint_adjustments')).rows[0].n, adjBefore, 'nothing was charged or credited')
  })
  await step('AN OUTCOME IS A DECISION THROUGH THE LIFECYCLE: crediting more than the surplus is refused; a credit of 600 is proposed, approved and applied as controlled adjustments; the view shows the outcome', async () => {
    const over = await ops(U.adminA, 'change/propose-budget-outcome', { reconciliationId: recId, outcome: 'credit_flats', amount: 7501, periodId: apr, reason: 'credit more than the surplus' }); assert.ok(!over.ok)
    const bad = await ops(U.adminA, 'change/propose-budget-outcome', { reconciliationId: recId, outcome: 'refund', amount: 100, reason: 'refunds are not offered here' }); assert.ok(!bad.ok)
    await life(U.adminA, 'change/propose-budget-outcome', { reconciliationId: recId, outcome: 'credit_flats', amount: 600, periodId: apr, reason: 'credit part of the April surplus back to the flats' })
    const adj = (await c.query(`select direction, amount::numeric a from public.biz_maint_adjustments`)).rows; assert.equal(adj.length, 2); assert.ok(adj.every((x: { direction: string; a: string }) => x.direction === 'credit' && Number(x.a) === 300))
    const v = val(await readView(as(U.treasA), 'budgetReconciliations', A)); assert.equal(v[0].outcome, 'credit_flats')
    const rec = (await c.query(readFileRecon())).rows; assert.equal(rec.find((r: { seq: string }) => Number(r.seq) === 0).status, 'PASS', JSON.stringify(rec.filter((r: { status: string }) => r.status === 'FAIL')))
  })
  await step('ANOTHER APARTMENT SEES NONE OF THIS', async () => {
    for (const v of ['maintenanceBudgets', 'budgetLines', 'budgetReconciliations', 'budgetReconciliationLines'] as const) assert.equal(val(await readView(as(U.adminB), v, B)).length, 0, v)
  })
  void FB; void B
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
function readFileRecon() { return fs.readFileSync(manifest.dir + '/financial-acceptance-reconciliation.sql', 'utf8') }
main().catch((e) => { console.error(e); process.exit(1) })

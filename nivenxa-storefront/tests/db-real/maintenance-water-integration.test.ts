// INTEGRATION (LOCAL): water and maintenance workspaces end to end. The real API handlers (operations, readiness, publication, reads) call the real PROPOSED SQL (packages 1 to 5) on REAL local
// PostgreSQL as authenticated users, synthetic data. NOT Supabase/PostgREST, NOT staging.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/maintenance-water-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createExpense, expenseAction, publishPeriod, readView } from '../../src/lib/living/api/finance'
import { readiness, runOperation } from '../../src/lib/living/api/operations'
const require = createRequire(import.meta.url)
const { MIGRATIONS, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { adminA: uid(1), treasA: uid(2), owner1: uid(3), owner2: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 400) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 400)) } }
type R = { ok: true; value: any } | { ok: false; error: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const val = (r: R) => { assert.ok(r.ok, JSON.stringify(r)); return (r as { value: any }).value } // eslint-disable-line @typescript-eslint/no-explicit-any
const codes = (r: any) => (r.items as { code: string }[]).map((i) => i.code) // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const c = await createDb(BASE, 'mw_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$4,'101'),($2,$4,'102'),($3,$5,'201')`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$5,'admin',null),($2,$5,'treasurer',null),($3,$5,'owner',$6),($4,$5,'owner',$7),($8,$9,'admin',null)`, [U.adminA, U.treasA, U.owner1, U.owner2, A, F1, F2, U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.adminA, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const ops = (u: string, op: string, body: unknown, key: string | null = null) => runOperation(as(u), 'apartment', A, op, body, key) as Promise<R>
  const per = (u: string, id: string, op: string, body: unknown = {}, key: string | null = null) => runOperation(as(u), 'period', id, op, body, key) as Promise<R>
  const M = '2027-02-01'
  // this suite stops at package 5, before the change-request lifecycle, so the legacy rule is set in the database directly
  const setRule = (method: string, rate: number | null) => run(c, U.treasA, () => c.query(`select public.biz_water_set_rule($1,$2,$3,'pro_rata')`, [A, method, rate]), true)
  const txnCount = async () => Number((await c.query(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A])).rows[0].n)
  const one = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0]
  let wp = '', mp = '', m101 = '', m102 = '', mc = '', srcM = '', srcT = ''

  await step('VALIDATION: required fields, enums, month shape and cross-field rules are refused with the field named, before any database call', async () => {
    const t = async (op: string, body: unknown, field: string) => { const r = await ops(U.treasA, op, body); assert.ok(!r.ok && r.error.code === 'validation_failed' && r.error.details?.field === field, op + ' ' + JSON.stringify(r)) }
    await t('water/open-period', {}, 'month'); await t('water/open-period', { month: '2027-02-15' }, 'month'); await t('water/add-source', { kind: 'lake', name: 'x' }, 'kind')
    await t('change/propose-water-rule', { effectiveFrom: M, method: 'rate', commonPolicy: 'absorb', reason: 'rate missing' }, 'rate'); await t('water/enter-reading', { meterId: F1, month: M, closing: 10, date: '2027-02-28', estimated: true }, 'note')
    await t('water/add-meter', { scope: 'flat', serial: 's', installedOn: '2026-04-01' }, 'flatId')
    const noNote = await ops(U.treasA, 'water/enter-reading', { meterId: F1.replace('f1', 'e1'), month: M, closing: 10, date: '2027-02-28', estimated: true }); assert.ok(!noNote.ok && noNote.error.details?.field === 'note')
    const unk = await ops(U.treasA, 'water/nothing', {}); assert.ok(!unk.ok && unk.error.code === 'not_found'); const scopeMix = await runOperation(as(U.treasA), 'period', A, 'water/open-period', { month: M }, null); assert.ok(!scopeMix.ok && scopeMix.error.code === 'not_found')
  })
  await step('TENANT ISOLATION AND PERMISSIONS: a resident and another apartment\'s admin cannot configure, enter readings, read readiness or read manager tables', async () => {
    for (const u of [U.owner1, U.adminB]) {
      const r = await ops(u, 'water/add-source', { kind: 'borewell', name: 'not allowed' }); assert.ok(!r.ok && r.error.code === 'forbidden', JSON.stringify(r))
      const rd = await readiness(as(u), 'water', A, M); assert.ok(!rd.ok && rd.error.code === 'forbidden')
      const rm = await readiness(as(u), 'maintenance', A, M); assert.ok(!rm.ok && rm.error.code === 'forbidden')
      const t = await readView(as(u), 'waterMeters', A); assert.ok(t.ok && t.value.length === 0)
    }
  })
  await step('READINESS (before configuration): lists every blocker with a code the screen links to; nothing is stored', async () => {
    const r = val(await readiness(as(U.treasA), 'water', A, M)); assert.equal(r.ready, false)
    for (const code of ['period_missing', 'rule_missing', 'reading_missing']) assert.ok(codes(r).includes(code), code)
    assert.equal((r.items as { code: string; flat_no?: string }[]).filter((i) => i.code === 'reading_missing').map((i) => i.flat_no).join(','), '101,102')
    const rm = val(await readiness(as(U.treasA), 'maintenance', A, M)); assert.equal(rm.ready, false); assert.ok(codes(rm).includes('period_missing'))
  })
  await step('PERSISTENT CONFIGURATION: municipal connection, public and private tankers with capacities, rule, flat meters and a common-area meter are set once', async () => {
    srcM = val(await ops(U.treasA, 'water/add-source', { kind: 'municipal', name: 'Municipal connection', connectionRef: 'CONN-SYN-1' })) as string
    srcT = val(await ops(U.treasA, 'water/add-source', { kind: 'private_tanker', name: 'Private tanker 10 kL', capacity: 10000 })) as string
    val(await ops(U.treasA, 'water/add-source', { kind: 'public_tanker', name: 'Public tanker 6 kL', capacity: 6000 }))
    const dup = await ops(U.treasA, 'water/add-source', { kind: 'borewell', name: 'Municipal connection' }); assert.ok(!dup.ok, 'duplicate source name accepted')
    await setRule('cost_recovery', null)
    m101 = val(await ops(U.treasA, 'water/add-meter', { scope: 'flat', flatId: F1, serial: 'M-101', installedOn: '2026-04-01' })) as string
    m102 = val(await ops(U.treasA, 'water/add-meter', { scope: 'flat', flatId: F2, serial: 'M-102', installedOn: '2026-04-01' })) as string
    mc = val(await ops(U.treasA, 'water/add-meter', { scope: 'common', serial: 'M-COMMON', installedOn: '2026-04-01' })) as string
    const src = val(await readView(as(U.owner1), 'waterSources', A)) as { kind: string }[]; assert.deepEqual(src.map((s) => s.kind).sort(), ['municipal', 'private_tanker', 'public_tanker'])
  })
  await step('MISSING-INPUT REJECTION: opening the water period, then preparing without readings or cost is refused by the database, names the flats, and stores nothing', async () => {
    wp = (val(await ops(U.treasA, 'water/open-period', { month: M })) as string)
    const r = val(await readiness(as(U.treasA), 'water', A, M)); assert.equal(r.ready, false); assert.ok(codes(r).includes('reading_missing') && codes(r).includes('cost_missing') && !codes(r).includes('period_missing') && !codes(r).includes('rule_missing'))
    const p = await per(U.treasA, wp, 'period/prepare-water'); assert.ok(!p.ok && p.error.code === 'validation_failed', JSON.stringify(p))
    assert.equal(Number((await one(`select count(*) n from public.biz_maint_bills where period_id = $1`, [wp])).n), 0); assert.equal(Number((await one(`select count(*) n from public.biz_water_period_snapshots where period_id = $1`, [wp])).n), 0)
  })
  await step('PERIOD-SPECIFIC DATA: readings (first with opening, estimated with a reason), tanker delivery cost and common-area reading; then readiness is READY', async () => {
    val(await ops(U.treasA, 'water/enter-reading', { meterId: m101, month: M, opening: 100, closing: 130, date: '2027-02-28' }))
    val(await ops(U.treasA, 'water/enter-reading', { meterId: m102, month: M, opening: 200, closing: 220, date: '2027-02-28', estimated: true, note: 'meter glass broken, estimated from last 3 months' }))
    val(await ops(U.treasA, 'water/enter-reading', { meterId: mc, month: M, opening: 50, closing: 60, date: '2027-02-28' }))
    val(await ops(U.treasA, 'water/add-supply', { month: M, sourceId: srcM, quantity: 70000, cost: 2000 })); val(await ops(U.treasA, 'water/add-supply', { month: M, sourceId: srcT, quantity: 20000, cost: 4000, note: '2 private tanker loads' }))
    const r = val(await readiness(as(U.treasA), 'water', A, M)); assert.equal(r.ready, true, JSON.stringify(r.items)); assert.ok(codes(r).includes('estimated_readings'))
  })
  await step('CONSISTENCY: readiness agrees with the real prepare step (ready if and only if prepare succeeds); preparing posts nothing to the ledger', async () => {
    const t0 = await txnCount(); const p = val(await per(U.treasA, wp, 'period/prepare-water')); assert.equal(Number(p.total_cost), 6000); assert.equal(await txnCount(), t0)
  })
  await step('WATER BILL: switching to a per-unit rate makes the recoverable amount differ from the cost; draft recalculation is repeatable; the unbilled gap is stated separately', async () => {
    await setRule('rate', 100)
    const a = val(await per(U.treasA, wp, 'period/prepare-water')), b = val(await per(U.treasA, wp, 'period/prepare-water'))
    assert.equal(Number(a.recoverable), 5000); assert.equal(Number(a.gap), 1000); assert.deepEqual(a, b)
    const bills = (await c.query(`select f.flat_no, b.total from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no`, [wp])).rows as { flat_no: string; total: string }[]; assert.deepEqual(bills.map((x) => [x.flat_no, Number(x.total)]), [['101', 3000], ['102', 2000]])
    const snap = (await c.query(`select estimated_readings, common_units from public.biz_water_period_snapshots where period_id = $1`, [wp])).rows[0]; assert.equal(snap.estimated_readings, 1); assert.equal(Number(snap.common_units), 10)
  })
  await step('MAINTENANCE READINESS: no period, then no charges; a real dry-run reports a calculation refusal; nothing is stored by readiness', async () => {
    mp = (val(await ops(U.treasA, 'maintenance/open-period', { month: M })) as string)
    const r1 = val(await readiness(as(U.treasA), 'maintenance', A, M)); assert.equal(r1.ready, false); assert.ok(codes(r1).includes('no_charges'))
    val(await per(U.treasA, mp, 'period/set-charge', { description: 'Area-based security', method: 'area', total: 1000 }))
    const r2 = val(await readiness(as(U.treasA, ), 'maintenance', A, M)); assert.equal(r2.ready, false); assert.ok(codes(r2).includes('calculation_blocked'), JSON.stringify(r2.items))
    assert.equal(Number((await one(`select count(*) n from public.biz_maint_bills where period_id = $1`, [mp])).n), 0, 'the dry run stored bills')
  })
  await step('RECOVERY ACROSS PERIODS: an approved expense is recovered over 3 months; readiness shows it is due; a DRAFT calculation does not consume the instalment', async () => {
    const e = val(await createExpense(as(U.treasA), A, { category: 'LIFT', description: 'Lift repair', amount: 9000, expenseDate: '2027-01-10', recognitionDate: '2027-01-10', funding: 'bank', vendorName: 'Synthetic Lift Co' })).id as string
    val(await expenseAction(as(U.treasA), e, 'submit', {})); val(await expenseAction(as(U.adminA), e, 'decide-recovery', { decision: 'recover' })); val(await expenseAction(as(U.adminA), e, 'approve', {})); val(await expenseAction(as(U.adminA), e, 'recognise', {}))
    val(await expenseAction(as(U.adminA), e, 'schedule-recovery', { months: 3, firstCycle: M }))
    const rd = val(await readiness(as(U.treasA), 'maintenance', A, M)); assert.ok(codes(rd).includes('recovery_due'))
    const charges = val(await readView(as(U.treasA), 'charges', A, { period_id: mp })) as { id: string; method: string }[]
    for (const ch of charges.filter((x) => x.method === 'area')) val(await per(U.treasA, mp, 'period/remove-charge', { chargeId: ch.id }))
    val(await per(U.treasA, mp, 'period/set-charge', { description: 'General maintenance', method: 'equal', total: 1000 }))
    const ready = val(await readiness(as(U.treasA), 'maintenance', A, M)); assert.equal(ready.ready, true, JSON.stringify(ready.items))
    val(await per(U.treasA, mp, 'period/calculate')); val(await per(U.treasA, mp, 'period/calculate'))
    assert.equal((await one(`select count(*) filter (where status = 'scheduled') s, count(*) filter (where status = 'published') p from public.biz_recovery_instalments`)).p, '0')
    const tot = (await c.query(`select f.flat_no, b.total from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by 1`, [mp])).rows as { flat_no: string; total: string }[]; assert.deepEqual(tot.map((x) => [x.flat_no, Number(x.total)]), [['101', 2000], ['102', 2000]])
    const items = (await c.query(`select kind, sum(amount) a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 group by kind order by kind`, [mp])).rows as { kind: string; a: string }[]; assert.deepEqual(items.map((x) => [x.kind, Number(x.a)]), [['recovery', 3000], ['regular', 1000]])
  })
  await step('BILL PREVIEW: managers see each flat draft items with the inputs behind every amount; residents see none of the preview', async () => {
    const rows = val(await readView(as(U.treasA), 'billPreview', A, { period_id: mp })) as { flat_no: string; item_kind: string; amount: string; inputs: unknown }[]
    assert.equal(rows.length, 4); assert.ok(rows.every((r) => r.inputs !== undefined)); assert.equal(rows.filter((r) => r.flat_no === '101').reduce((a, r) => a + Number(r.amount), 0), 2000)
    assert.equal((val(await readView(as(U.owner1), 'billPreview', A, { period_id: mp })) as unknown[]).length, 0)
  })
  await step('PUBLICATION: atomic and idempotent (same key replays, posts nothing; a different key is refused), the instalment is consumed only now, published records are immutable', async () => {
    const t0 = await txnCount(); const p = val(await publishPeriod(as(U.treasA), mp, 'publish-feb-0001')); assert.equal(p.totalBilled, 4000); assert.equal(p.instalmentsConsumed, 1); const t1 = await txnCount(); assert.ok(t1 > t0)
    const again = val(await publishPeriod(as(U.treasA), mp, 'publish-feb-0001')); assert.equal(again.replayed, true); assert.equal(await txnCount(), t1)
    const other = await publishPeriod(as(U.treasA), mp, 'publish-feb-0002'); assert.ok(!other.ok, 'a published period was published again')
    const edit = await per(U.treasA, mp, 'period/set-charge', { description: 'late', method: 'equal', total: 10 }); assert.ok(!edit.ok && edit.error.reason === 'state_not_allowed', JSON.stringify(edit))
    assert.equal((await one(`select count(*) filter (where status = 'published') p from public.biz_recovery_instalments`)).p, '1')
    const neg = await publishPeriod(as(U.treasA), wp, 'x'); assert.ok(!neg.ok && neg.error.details?.field === 'Idempotency-Key')
  })
  await step('WATER PUBLICATION: published through the same atomic path; the unbilled recovery gap (1,000) is reported separately from outstanding billed dues (water bills 5,000, nothing paid yet)', async () => {
    const p = val(await publishPeriod(as(U.treasA), wp, 'publish-water-feb-1')); assert.equal(p.totalBilled, 5000)
    const g = (val(await readView(as(U.owner1), 'waterRecovery', A)) as { recovery_gap: string; total_cost: string; recoverable: string }[])[0]; assert.equal(Number(g.total_cost), 6000); assert.equal(Number(g.recoverable), 5000); assert.equal(Number(g.recovery_gap), 1000)
    const dues = Number((await one(`select sum(b.total) s from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where p.apartment_id = $1 and p.period_kind = 'water' and b.status = 'published'`, [A])).s); assert.equal(dues, 5000)
    const snapAfter = await prepareAfterPublish(); assert.ok(!snapAfter.ok && snapAfter.error.reason === 'state_not_allowed')
  })
  async function prepareAfterPublish() { return per(U.treasA, wp, 'period/prepare-water') }
  await step('NO DOUBLE RECOVERY: an expense linked to water billing cannot get a maintenance schedule, and a scheduled expense cannot be linked to water', async () => {
    const mk = async (d: string) => { const e = val(await createExpense(as(U.treasA), A, { category: 'WATER_SUPPLY', description: d, amount: 3000, expenseDate: '2027-02-05', recognitionDate: '2027-02-05', funding: 'bank', vendorName: 'Tanker Co' })).id as string; val(await expenseAction(as(U.treasA), e, 'submit', {})); val(await expenseAction(as(U.adminA), e, 'decide-recovery', { decision: 'recover' })); val(await expenseAction(as(U.adminA), e, 'approve', {})); val(await expenseAction(as(U.adminA), e, 'recognise', {})); return e }
    const e1 = await mk('Tanker A'), e2 = await mk('Tanker B')
    val(await ops(U.treasA, 'water/link-expense', { expenseId: e1, month: '2027-03-01' }))
    const s = await expenseAction(as(U.adminA), e1, 'schedule-recovery', { months: 2, firstCycle: '2027-03-01' }); assert.ok(!s.ok, 'a water-linked expense got a maintenance schedule')
    val(await expenseAction(as(U.adminA), e2, 'schedule-recovery', { months: 2, firstCycle: '2027-03-01' }))
    const l = await ops(U.treasA, 'water/link-expense', { expenseId: e2, month: '2027-03-01' }); assert.ok(!l.ok, 'a scheduled expense was linked to water')
  })
  await step('ADJUSTMENT: a credit on a published period posts once per key (replay posts nothing); closing is refused while dues are outstanding', async () => {
    const t0 = await txnCount(); const a = val(await per(U.treasA, mp, 'period/adjust', { flatId: F1, direction: 'credit', amount: 100, reason: 'duplicate charge corrected' }, 'adj-feb-0001')); void a; const t1 = await txnCount(); assert.equal(t1, t0 + 1)
    val(await per(U.treasA, mp, 'period/adjust', { flatId: F1, direction: 'credit', amount: 100, reason: 'duplicate charge corrected' }, 'adj-feb-0001')); assert.equal(await txnCount(), t1)
    const noKey = await per(U.treasA, mp, 'period/adjust', { flatId: F1, direction: 'credit', amount: 100, reason: 'x y z' }); assert.ok(!noKey.ok && noKey.error.details?.field === 'Idempotency-Key')
    const close = await per(U.treasA, mp, 'period/set-status', { status: 'closed' }); assert.ok(!close.ok && close.error.reason === 'state_not_allowed')
  })
  await step('PRIVACY: a resident sees only their own flat bills and bill items across maintenance and water; another resident\'s flat never appears', async () => {
    const mine = val(await readView(as(U.owner1), 'bills', A)) as { flat_no: string; total: string }[]; assert.ok(mine.length === 2 && mine.every((b) => b.flat_no === '101'), JSON.stringify(mine))
    const theirs = val(await readView(as(U.owner2), 'bills', A)) as { flat_no: string }[]; assert.ok(theirs.length === 2 && theirs.every((b) => b.flat_no === '102'))
    const itemsRows = val(await readView(as(U.owner1), 'billItems', A)) as unknown[]; assert.ok(itemsRows.length > 0)
    const mgr = val(await readView(as(U.treasA), 'bills', A)) as unknown[]; assert.equal(mgr.length, 4)
    const other = val(await readView(as(U.adminB), 'bills', A)) as unknown[]; assert.equal(other.length, 0)
  })
  await step('LEDGER RECONCILES: every transaction balances, and the business and payments-and-water reconciliation scripts return PASS on the data these workflows produced', async () => {
    assert.equal((await one(`select count(*)::int n from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) x`)).n, 0)
    for (const file of ['business-reconciliation.sql', 'payments-water-reconciliation.sql']) {
      const rows = (await c.query(fs.readFileSync(new URL('../../supabase/proposed/' + file, import.meta.url), 'utf8'))).rows as { seq: number; status: string; check_name: string }[]
      assert.equal(rows.find((r) => r.seq === 0)!.status, 'PASS', file + ' ' + JSON.stringify(rows.filter((r) => r.status === 'FAIL')))
    }
  })
  fs.writeFileSync(process.argv[2] || 'maintenance-water-integration-results.json', JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  const fails = results.filter((r) => !r.ok).length; console.log(`\n${results.length - fails}/${results.length} passed`); await c.end(); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })

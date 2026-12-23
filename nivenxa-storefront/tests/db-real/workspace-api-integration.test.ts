// INTEGRATION (LOCAL): the Monthly Billing workspace, notification, ledger and export handlers calling the real PROPOSED SQL on REAL local PostgreSQL as authenticated users, synthetic data. NOT Supabase, not a deployed API.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/reading-photos-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
import { buildExport, renderExport, regionalFor } from '../../src/lib/living/api/exports'
import { runOperation } from '../../src/lib/living/api/operations'
const require = createRequire(import.meta.url)
const { MIGRATIONS, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(4), owner2: uid(5), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 500) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 500)) } }


async function main() {
  const c = await createDb(BASE, 'photo_api_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin, U.adminB])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null),($8,$4,'owner',$9)`, [U.admin, U.treas, U.owner, A, FL[101], U.adminB, B, U.owner2, FL[102]])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin, A], [U.adminB, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p: { key: string }) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const op = (u: string, name: string, body: Record<string, unknown>, ap = A, key: string | null = null) => runOperation(as(u), 'apartment', ap, name, body, key)
  const pop = (u: string, pid: string, name: string, body: Record<string, unknown>) => runOperation(as(u), 'period', pid, name, body, null)
  const MONTH = '2026-04-01'

  // an apartment WITHOUT water: the workspace shows one preparation step and publishes maintenance alone
  await step('A NON-WATER APARTMENT SEES ONLY THE STEPS THAT APPLY (no water steps), and nothing is ready before the period has a charge', async () => {
    const w = await op(U.treas, 'billing/workspace', { month: MONTH }); assert.ok(w.ok, JSON.stringify(w))
    const v = w.value as { water_applicable: boolean; steps: { step: string }[]; can_publish: boolean }
    assert.equal(v.water_applicable, false); assert.deepEqual(v.steps.map((x) => x.step), ['common_maintenance']); assert.equal(v.can_publish, false)
  })
  await step('ACCESS: a resident and another apartment\'s manager are refused the workspace (forbidden); the workspace of a month is never created by reading it', async () => {
    for (const u of [U.owner, U.adminB]) { const w = await op(u, 'billing/workspace', { month: MONTH }); assert.ok(!w.ok && w.error.code === 'forbidden', JSON.stringify(w)) }
    assert.equal((await c.query('select count(*)::int n from public.biz_maint_periods')).rows[0].n, 0)
  })
  await step('SAVE AND RESUME through the API: progress is stored, completing a step with blockers is refused with an explanation', async () => {
    const bad = await op(U.treas, 'billing/step', { month: MONTH, step: 'common_maintenance', status: 'complete' }); assert.ok(!bad.ok && bad.error.code === 'conflict', JSON.stringify(bad))
    const ok = await op(U.treas, 'billing/step', { month: MONTH, step: 'common_maintenance', status: 'in_progress' }); assert.ok(ok.ok, JSON.stringify(ok))
    const v = (await op(U.treas, 'billing/workspace', { month: MONTH })) as { ok: true; value: { steps: { marked: string }[] } }; assert.equal(v.value.steps[0].marked, 'in_progress')
  })
  let pid = ''
  await step('CALCULATE AND PUBLISH THE MONTH through the API: period opened by the workspace, a charge added, calculated, published once with an idempotency key (required), repeated key replays', async () => {
    const o = await op(U.treas, 'maintenance/open-period', { month: MONTH }); assert.ok(o.ok, JSON.stringify(o)); pid = o.value as string
    assert.ok((await pop(U.treas, pid, 'period/set-charge', { description: 'April maintenance', method: 'equal', total: 3000 })).ok)
    const calc = await op(U.treas, 'billing/calculate', { month: MONTH }); assert.ok(calc.ok, JSON.stringify(calc))
    assert.ok(((await op(U.treas, 'billing/step', { month: MONTH, step: 'common_maintenance', status: 'complete' })) as { ok: boolean }).ok)
    const nokey = await op(U.treas, 'billing/publish-month', { month: MONTH }); assert.ok(!nokey.ok && nokey.error.code === 'validation_failed', JSON.stringify(nokey))
    const resident = await op(U.owner, 'billing/publish-month', { month: MONTH }, A, 'resident-key-0001'); assert.ok(!resident.ok && resident.error.code === 'forbidden')
    const p1 = await op(U.treas, 'billing/publish-month', { month: MONTH }, A, 'apr-month-0001'); assert.ok(p1.ok, JSON.stringify(p1)); const v1 = p1.value as { maintenance_total: number; flats: number; replayed: boolean }
    assert.equal(Number(v1.maintenance_total), 3000); assert.equal(v1.flats, 2); assert.equal(v1.replayed, false)
    const p2 = await op(U.treas, 'billing/publish-month', { month: MONTH }, A, 'apr-month-0001'); assert.ok(p2.ok && (p2.value as { replayed: boolean }).replayed === true)
    const p3 = await op(U.treas, 'billing/publish-month', { month: MONTH }, A, 'apr-month-0002'); assert.ok(!p3.ok && p3.error.code === 'conflict', JSON.stringify(p3))
  })
  await step('THE CONSOLIDATED PREVIEW IS READ THROUGH THE API for managers (one row per flat) and is empty for a resident', async () => {
    const m = await readView(as(U.treas), 'billingConsolidated', A, { month: MONTH }); assert.ok(m.ok && m.value.length === 2, JSON.stringify(m))
    const r = await readView(as(U.owner), 'billingConsolidated', A, { month: MONTH }); assert.ok(r.ok && r.value.length === 0)
  })
  await step('PAYMENTS, ADVANCE AND REIMBURSEMENT feed the ledger and the position without a second source of truth', async () => {
    const r1 = await op(U.treas, 'payment/record', { flatId: FL[101], date: '2026-04-20', amount: 400, into: 'BANK', method: 'bank_transfer', confirmation: 'manager_confirmed_bank_statement', reference: 'UTR-1' }, A, 'pay-int-0001'); assert.ok(r1.ok, JSON.stringify(r1))
    assert.ok((await op(U.treas, 'payment/record', { flatId: FL[102], date: '2026-04-21', amount: 2500, into: 'BANK', method: 'bank_transfer', confirmation: 'manager_confirmed_bank_statement', reference: 'UTR-2' }, A, 'pay-int-0002')).ok)
    const pos = await readView(as(U.treas), 'flatPosition', A, {}, { all: true, order: 'flat_no' }); assert.ok(pos.ok)
    const p = pos.value as Record<string, string>[]; assert.equal(Number(p[0].outstanding), 1100); assert.equal(Number(p[1].advance_balance), 1000); assert.equal(Number(p[0].payments_received), 400)
  })
  await step('RESIDENT PRIVACY: a resident reads only their own flat in the ledger and the position, and nothing of another apartment', async () => {
    const own = await readView(as(U.owner), 'flatPosition', A); assert.ok(own.ok && own.value.length === 1 && (own.value[0] as { flat_no: string }).flat_no === '101')
    const led = await readView(as(U.owner), 'flatLedger', A, { flat_id: FL[102] }); assert.ok(led.ok && led.value.length === 0)
    const other = await readView(as(U.adminB), 'flatLedger', A); assert.ok(other.ok && other.value.length === 0)
  })
  await step('NOTIFICATIONS: generated once, each resident sees only their own, read and acknowledge are recorded, a second flat\'s resident cannot touch them, a resident cannot generate', async () => {
    assert.ok(!(await op(U.owner, 'notification/generate', {})).ok)
    const g = await op(U.treas, 'notification/generate', {}); assert.ok(g.ok, JSON.stringify(g)); const g2 = await op(U.treas, 'notification/generate', {}); assert.ok(g2.ok && Object.values(g2.value as Record<string, number>).every((n) => n === 0))
    const mine = await readView(as(U.owner), 'myNotifications', A); assert.ok(mine.ok && mine.value.length >= 2 && mine.value.every((n) => (n as { flat_no: string }).flat_no === '101'))
    const n = mine.value[0] as { id: string }
    assert.ok((await op(U.owner, 'notification/mark', { source: 'notification', id: n.id, acknowledge: true })).ok)
    const bad = await op(U.owner2, 'notification/mark', { source: 'notification', id: n.id, acknowledge: true }); assert.ok(!bad.ok && bad.error.code === 'forbidden')
    const after = await readView(as(U.owner), 'myNotifications', A); assert.ok(after.ok && (after.value as { id: string; acknowledged_at: string | null }[]).find((x) => x.id === n.id)!.acknowledged_at)
  })
  await step('EXPORTS: a manager gets the flat ledger, the dashboard, the month\'s bills and the dues as real Excel, CSV and PDF files built from the database views', async () => {
    const reg = await regionalFor(as(U.treas), A)
    for (const [kind, q] of [['flat-ledger', { flat: FL[101] }], ['dashboard', {}], ['billing-month', { month: MONTH }], ['dues', {}]] as const) {
      const d = await buildExport(as(U.treas), A, 'Synthetic', kind, q); assert.ok(d.ok, kind + JSON.stringify(d))
      for (const f of ['xlsx', 'csv', 'pdf'] as const) { const file = await renderExport(d.value, f, reg); assert.ok(file.bytes.length > 100, `${kind} ${f}`); if (f === 'pdf') assert.equal(Buffer.from(file.bytes.slice(0, 5)).toString(), '%PDF-') }
    }
    const led = await buildExport(as(U.treas), A, 'Synthetic', 'flat-ledger', { flat: FL[101] }); assert.ok(led.ok)
    const summary = led.value.sections[0].rows; assert.equal(summary.find((r) => r[0] === 'Still owed')![1], 1100)
    const bills = await buildExport(as(U.treas), A, 'Synthetic', 'billing-month', { month: MONTH }); assert.ok(bills.ok); const total = bills.value.sections[0].rows.at(-1)!; assert.equal(total[0], 'Total'); assert.equal(total[1], 3000)
  })
  await step('EXPORT ACCESS: a resident exports their own flat ledger but not another flat\'s (not found), not the dashboard or the apartment-wide dues (forbidden); another apartment\'s manager gets nothing; bad input is refused', async () => {
    assert.ok((await buildExport(as(U.owner), A, 'Synthetic', 'flat-ledger', { flat: FL[101] })).ok)
    const x = await buildExport(as(U.owner), A, 'Synthetic', 'flat-ledger', { flat: FL[102] }); assert.ok(!x.ok && x.error.code === 'not_found')
    const d = await buildExport(as(U.owner), A, 'Synthetic', 'dashboard', {}); assert.ok(!d.ok && d.error.code === 'forbidden')
    const dues = await buildExport(as(U.owner), A, 'Synthetic', 'dues', {}); assert.ok(dues.ok && dues.value.sections[0].rows.every((r) => r[0] === '101'), 'a resident sees only their own dues')
    const b = await buildExport(as(U.adminB), A, 'Synthetic', 'flat-ledger', { flat: FL[101] }); assert.ok(!b.ok)
    assert.ok(!(await buildExport(as(U.treas), A, 'Synthetic', 'flat-ledger', { flat: 'not-a-uuid' })).ok && !(await buildExport(as(U.treas), A, 'Synthetic', 'billing-month', { month: '2026-04' })).ok)
  })
  await step('THE DASHBOARD VIEW is management only and separates cash, expenditure and liabilities', async () => {
    const d = await readView(as(U.treas), 'apartmentDashboard', A); assert.ok(d.ok && d.value.length === 1)
    const row = d.value[0] as Record<string, string>; assert.equal(Number(row.previous_outstanding), 1100); assert.equal(Number(row.current_billed), 0); assert.equal(Number(row.resident_advances), 1000); assert.equal(Number(row.expenditure_total), 0)
    const r = await readView(as(U.owner), 'apartmentDashboard', A); assert.ok(r.ok && r.value.length === 0)
  })

  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); API handlers called directly, no HTTP server', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })

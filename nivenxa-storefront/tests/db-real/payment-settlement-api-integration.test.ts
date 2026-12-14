// INTEGRATION (LOCAL): payment settlement (package 7g) through the API handlers: settling a manual charge adjustment, previewing and choosing what happens to the remainder of
// a payment allocated by hand, applying unapplied money later, and the views. Calls the real PROPOSED SQL on REAL local PostgreSQL as authenticated users, synthetic data.
// NOT Supabase, not a deployed API.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/payment-settlement-api-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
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
  const c = await createDb(BASE, 'settle_api_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin, U.adminB])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null),($8,$4,'owner',$9)`, [U.admin, U.treas, U.owner, A, FL[101], U.adminB, B, U.owner2, FL[102]])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin, A], [U.adminB, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p: { key: string }) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const op = (u: string, name: string, body: Record<string, unknown>, key: string | null = null, ap = A) => runOperation(as(u), 'apartment', ap, name, body, key)
  const pop = (u: string, pid: string, name: string, body: Record<string, unknown>, key: string | null = null) => runOperation(as(u), 'period', pid, name, body, key)
  type R = Record<string, unknown>
  const view = async (u: string, v: Parameters<typeof readView>[1], f: Record<string, string> = {}) => { const r = await readView(as(u), v, A, f); assert.ok(r.ok, JSON.stringify(r)); return r.value as R[] }
  const MONTH = '2026-04-01'
  let pid = '', bill102 = '', adj = ''
  const pay = (body: R, key: string) => op(U.treas, 'payment/record', { date: '2026-04-20', into: 'BANK', method: 'bank_transfer', confirmation: 'manager_confirmed_bank_statement', reference: 'UTR-' + key, ...body }, 'pay-' + key)

  await step('SETUP through the API: April is published (1,500 a flat) and flat 101 is charged an adjustment of 400', async () => {
    const o = await op(U.treas, 'maintenance/open-period', { month: MONTH }); assert.ok(o.ok, JSON.stringify(o)); pid = o.value as string
    assert.ok((await pop(U.treas, pid, 'period/set-charge', { description: 'April maintenance', method: 'equal', total: 3000 })).ok)
    assert.ok((await op(U.treas, 'billing/calculate', { month: MONTH })).ok); assert.ok((await op(U.treas, 'billing/step', { month: MONTH, step: 'common_maintenance', status: 'complete' })).ok)
    const pub = await op(U.treas, 'billing/publish-month', { month: MONTH }, 'apr-month-0001'); assert.ok(pub.ok, JSON.stringify(pub))
    let a = await pop(U.treas, pid, 'period/adjust', { flatId: FL[101], direction: 'charge', amount: 400, reason: 'replacement gate key for flat 101' }, 'adj-0001'); assert.ok(a.ok, JSON.stringify(a))
    if ((a.value as R)?.status === 'waiting') { const d = await op(U.admin, 'financial-request/decide', { requestId: (a.value as R).request_id, approve: true, note: 'agreed' }); assert.ok(d.ok, JSON.stringify(d)); a = d }
    const m = await view(U.treas, 'manualAdjustments'); assert.equal(m.length, 1); adj = String(m[0].adjustment_id); assert.equal(Number(m[0].outstanding), 400)
    bill102 = String((await c.query('select id from public.biz_maint_bills where flat_id = $1', [FL[102]])).rows[0].id)
  })
  await step('ADJUSTMENT SETTLED through the API: a payment of 400 naming the adjustment settles it; the settlement list and the resident\'s statement show it', async () => {
    const r = await pay({ flatId: FL[101], amount: 400, allocations: [{ adjustment: adj, amount: 400 }] }, '0001'); assert.ok(r.ok, JSON.stringify(r))
    const m = (await view(U.owner, 'manualAdjustments'))[0]; assert.equal(Number(m.outstanding), 0); assert.equal(Number(m.settled), 400)
    const s = await view(U.owner, 'paymentSettlements'); assert.ok(s.some((x) => x.target_kind === 'adjustment' && Number(x.amount) === 400), JSON.stringify(s))
    assert.equal((await view(U.owner2, 'manualAdjustments')).length, 0); assert.equal((await readView(as(U.adminB), 'paymentSettlements', A) as { value: R[] }).value.length, 0)
  })
  await step('BAD SELECTIONS never reach the database: an item naming two targets, or the same adjustment twice', async () => {
    for (const allocations of [[{ adjustment: adj, bill: bill102, amount: 1 }], [{ adjustment: adj, amount: 1 }, { adjustment: adj, amount: 1 }], [{ late_charge: 'nope', amount: 1 }]]) {
      const r = await pay({ flatId: FL[101], amount: 10, allocations }, '0099'); assert.ok(!r.ok && r.error.code === 'validation_failed', JSON.stringify(r)) }
  })
  await step('REMAINDER: without a choice the payment is refused; the preview shows each option and recommends other dues before anything else', async () => {
    const r = await pay({ flatId: FL[102], amount: 2000, allocations: [{ bill: bill102, amount: 1500 }] }, '0002'); assert.ok(!r.ok && /remainder/.test(JSON.stringify(r)), JSON.stringify(r))
    const p = await op(U.treas, 'payment/preview-remainder', { flatId: FL[102], amount: 2000, allocations: [{ bill: bill102, amount: 1500 }] }); assert.ok(p.ok, JSON.stringify(p))
    const v = p.value as R; assert.equal(Number(v.remainder), 500); assert.deepEqual(v.recommended, ['unapplied'])   // nothing else is owed and no automatic adjustment policy
    const res = await op(U.owner2, 'payment/preview-remainder', { flatId: FL[102], amount: 2000, allocations: [{ bill: bill102, amount: 1500 }] }); assert.ok(!res.ok && res.error.code === 'forbidden', JSON.stringify(res))
  })
  await step('REMAINDER HELD AS UNAPPLIED, then applied later to the advance; each step shows in the views', async () => {
    const r = await pay({ flatId: FL[102], amount: 2000, allocations: [{ bill: bill102, amount: 1500 }], remainder: ['unapplied'] }, '0003'); assert.ok(r.ok, JSON.stringify(r))
    const pidp = String((r.value as R).payment_id); assert.equal(Number((r.value as R).unapplied), 500)
    const u = await view(U.owner2, 'unappliedMoney'); assert.equal(u.length, 1); assert.equal(Number(u[0].unapplied_now), 500)
    const none = await op(U.treas, 'payment/apply-unapplied', { paymentId: pidp, reason: 'nothing named' }, 'unap-0000'); assert.ok(!none.ok && none.error.code === 'validation_failed', JSON.stringify(none))
    const a = await op(U.treas, 'payment/apply-unapplied', { paymentId: pidp, toAdvance: 500, reason: 'the owner asked to keep it for next month' }, 'unap-0001'); assert.ok(a.ok, JSON.stringify(a))
    assert.equal(Number((await view(U.owner2, 'unappliedMoney'))[0].unapplied_now), 0)
    const resident = await op(U.owner2, 'payment/apply-unapplied', { paymentId: pidp, toAdvance: 1, reason: 'resident tries' }, 'unap-0002'); assert.ok(!resident.ok && resident.error.code === 'forbidden', JSON.stringify(resident))
  })

  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); API handlers called directly, no HTTP server', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })

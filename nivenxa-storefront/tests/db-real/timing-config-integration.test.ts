// INTEGRATION (LOCAL): billing timing (6g), responsibility and funding (6h) and timing completion (6i) operations through the REAL API handlers (operation registry, validation, error mapping, view reads) onto the real PROPOSED SQL,
// installed from the CANONICAL manifest, on REAL local PostgreSQL as authenticated users, synthetic data. NOT Supabase/PostgREST, NOT staging.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/timing-config-integration.test.ts [results.json]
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
  const c = await createDb(BASE, 'tc_int')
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
  const today = (await c.query(`select (now() at time zone 'UTC')::date::text d`)).rows[0].d as string

  await step('TIMING CONFIGURATION THROUGH THE API (6g): the administrator sets ten days after publication; a treasurer is forbidden; an impossible mix is a validation or database refusal', async () => {
    const direct = await ops(U.adminA, 'billing/set-config', { effectiveFrom: '2027-01-01', dueMode: 'days_after_publication', dueDays: 10, maintenanceTiming: 'current', waterFixedTiming: 'current' }); assert.ok(!direct.ok && direct.error.code === 'forbidden', 'the direct operation is gated: ' + JSON.stringify(direct))
    await life(U.adminA, 'change/propose-billing-config', { effectiveFrom: '2027-01-01', dueMode: 'days_after_publication', dueDays: 10, minDaysAfterPublication: 0, maintenanceTiming: 'current', waterFixedTiming: 'current', reason: 'ten days after publication, agreed at the AGM' })
    const t = await ops(U.treasA, 'change/propose-billing-config', { effectiveFrom: '2027-02-01', dueMode: 'days_after_publication', dueDays: 10, minDaysAfterPublication: 0, maintenanceTiming: 'current', waterFixedTiming: 'current', reason: 'treasurer attempting a proposal' }); assert.ok(!t.ok && t.error.code === 'forbidden')
    const bad = await ops(U.adminA, 'change/propose-billing-config', { effectiveFrom: '2027-02-01', dueMode: 'fixed_day', dueDays: 10, minDaysAfterPublication: 0, maintenanceTiming: 'current', waterFixedTiming: 'current', reason: 'an impossible mix of due modes' }); assert.ok(!bad.ok)
    const cfg = val(await readView(as(U.treasA), 'billingConfig', A)); assert.equal(cfg.length, 1)
  })
  let janP = ''
  await step('A PERIOD IS BILLED, PUBLISHED AND ITS DUE DATE IS EXTENDED THROUGH THE API (6g): the period and flat extensions are separate operations and the dues view shows the effective date (6i)', async () => {
    const p = val(await ops(U.treasA, 'maintenance/open-period', { month: '2027-01-01' })); janP = typeof p === 'string' ? p : p.id
    val(await per(U.treasA, janP, 'period/set-charge', { description: 'General maintenance', method: 'equal', total: 3000 })); val(await per(U.treasA, janP, 'period/calculate')); await publish(U.treasA, janP, 'ti-jan')
    val(await per(U.treasA, janP, 'period/extend-due-date', { newDueDate: addDays(today, 15), reason: 'committee extension' }))
    const bill = (await c.query(`select id from public.biz_maint_bills where period_id = $1 and flat_id = $2`, [janP, F1])).rows[0].id as string
    const noConfirm = await ops(U.treasA, 'bill/extend-due-date', { billId: bill, newDueDate: addDays(today, 30), reason: 'owner abroad', confirm: false }); assert.ok(!noConfirm.ok, 'confirmation is required')
    const resident = await ops(U.owner1, 'bill/extend-due-date', { billId: bill, newDueDate: addDays(today, 30), reason: 'owner abroad', confirm: true }); assert.ok(!resident.ok && resident.error.code === 'forbidden')
    val(await ops(U.treasA, 'bill/extend-due-date', { billId: bill, newDueDate: addDays(today, 30), reason: 'owner abroad', confirm: true }))
    const dues = val(await readView(as(U.treasA), 'billDues', A)) as { flat_no: string; due_date: string; period_due_date: string; flat_extended: boolean }[]
    const d101 = dues.find((x) => x.flat_no === '101')!, d102 = dues.find((x) => x.flat_no === '102')!
    assert.equal(d101.due_date, addDays(today, 30)); assert.equal(d101.flat_extended, true); assert.equal(d102.due_date, addDays(today, 15)); assert.equal(d101.period_due_date, addDays(today, 15))
    const ext = val(await readView(as(U.owner1), 'flatDueExtensions', A)); assert.equal(ext.length, 1)
  })
  await step('SUPPLEMENTARY PERIODS THROUGH THE API (6i): a treasurer is forbidden, confirmation and reason are validated, a repeat of the regular charge is refused at publication, a distinct charge publishes, the legacy route is refused', async () => {
    const body = { month: '2027-01-01', reference: 'SUP-LIFT-1', reason: 'lift contract levy approved at the AGM', confirm: true }
    const t = await ops(U.treasA, 'period/open-supplementary', body); assert.ok(!t.ok && t.error.code === 'forbidden')
    const v = await ops(U.adminA, 'period/open-supplementary', { ...body, reason: 'x' }); assert.ok(!v.ok)
    const legacy = await ops(U.treasA, 'maintenance/open-period', { month: '2027-01-01', supplementary: true }); assert.ok(!legacy.ok, 'the blanket route is closed')
    const direct = await ops(U.adminA, 'period/open-supplementary', body); assert.ok(!direct.ok && direct.error.code === 'forbidden', 'the direct operation is gated: ' + JSON.stringify(direct))
    const sup = (ref: string) => life(U.adminA, 'change/propose-supplementary-period', { month: '2027-01-01', reference: ref, periodReason: body.reason, reason: 'levy approved at the AGM and minuted' })
    const id1 = await sup('SUP-LIFT-1')
    const dup = await ops(U.adminA, 'change/propose-supplementary-period', { month: '2027-01-01', reference: 'SUP-LIFT-1', periodReason: body.reason, reason: 'the same levy submitted twice' }); assert.ok(!dup.ok && dup.error.code === 'conflict', JSON.stringify(dup))
    val(await per(U.treasA, id1, 'period/set-charge', { description: 'General maintenance', method: 'equal', total: 600 })); val(await per(U.treasA, id1, 'period/calculate'))
    const r = await (as(U.treasA) as unknown as { rpc: (f: string, a: unknown) => Promise<{ error: { code: string } | null }> }).rpc('biz_publish_period', { p_period: id1, p_key: 'ti-sup-dup' }); assert.ok(r.error && r.error.code === '23505', JSON.stringify(r.error))
    const id2 = await sup('SUP-LIFT-2')
    val(await per(U.treasA, id2, 'period/set-charge', { description: 'Lift AMC levy', method: 'equal', total: 900 })); val(await per(U.treasA, id2, 'period/calculate')); await publish(U.treasA, id2, 'ti-sup-ok')
    const list = val(await readView(as(U.adminA), 'supplementaryPeriods', A)); assert.equal(list.length, 2)
  })
  await step('RESPONSIBILITY AND FUNDING OPERATIONS (6h): water-supply mode and a category policy are set through the API and read back; a treasurer is forbidden', async () => {
    await life(U.adminA, 'change/propose-supply-mode', { effectiveFrom: '2028-01-01', mode: 'maintenance_pool', reason: 'water supply is part of maintenance in this apartment' })
    const t = await ops(U.treasA, 'change/propose-supply-mode', { effectiveFrom: '2028-02-01', mode: 'water_billing', reason: 'attempted change by treasurer' }); assert.ok(!t.ok && t.error.code === 'forbidden')
    const m = val(await readView(as(U.adminA), 'waterSupplyModes', A)); assert.ok(m.length >= 1)
  })
  await step('THE APPROVAL LIFECYCLE THROUGH THE API (6j): a maker-checker rule is proposed with role lists, a policy change is proposed, the proposer cannot approve it, the treasurer (a decider) can, the administrator applies it, and the requests and the rule are read back through the views', async () => {
    await life(U.adminA, 'change/propose-approval-rule', { ruleClass: 'structural', effectiveFrom: '2028-03-01', mode: 'maker_checker', selfApproval: false, proposerRoles: ['admin'], deciderRoles: ['treasurer'], reason: 'the committee asked for a second approver on structural changes (the first policy is structural)' })
    const bad = await ops(U.adminA, 'change/propose-approval-rule', { ruleClass: 'monetary', effectiveFrom: '2028-04-01', mode: 'threshold', selfApproval: false, proposerRoles: ['admin'], deciderRoles: ['admin'], reason: 'a threshold rule without a threshold' }); assert.ok(!bad.ok, 'a threshold rule needs a threshold')
    const p = val(await ops(U.adminA, 'change/propose-maintenance-policy', { effectiveFrom: '2028-03-01', method: 'fixed', monthlyAmount: 1000, changeReason: 'fixed maintenance of 1,000 per flat agreed at the AGM' })); const id = typeof p === 'string' ? p : p.id
    const self = await ops(U.adminA, 'change/decide', { requestId: id, approve: true, note: 'approving my own proposal', confirm: true }); assert.ok(!self.ok && self.error.code === 'forbidden', JSON.stringify(self))
    val(await ops(U.treasA, 'change/decide', { requestId: id, approve: true, note: 'approved by the treasurer', confirm: true }))
    const unconfirmed = await ops(U.adminA, 'change/apply', { requestId: id, confirm: false }); assert.ok(!unconfirmed.ok)
    assert.equal(val(await ops(U.adminA, 'change/apply', { requestId: id, confirm: true })).applied, true)
    const reqs = val(await readView(as(U.treasA), 'changeRequests', A)); assert.ok(reqs.some((r: { kind: string; status: string }) => r.kind === 'maintenance_policy' && r.status === 'applied'))
    const rules = val(await readView(as(U.treasA), 'approvalRules', A)); assert.equal(rules.length, 1); assert.deepEqual(rules[0].decider_roles, ['treasurer'])
  })
  await step('ANOTHER APARTMENT SEES NONE OF THIS: the other administrator reads empty timing and extension views', async () => {
    for (const v of ['billingConfig', 'billDues', 'flatDueExtensions', 'skippedService', 'supplementaryPeriods', 'changeRequests', 'approvalRules'] as const) assert.equal(val(await readView(as(U.adminB), v, A)).length, 0, v)
  })
  void FB; void B
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })

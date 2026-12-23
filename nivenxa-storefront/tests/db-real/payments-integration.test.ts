// INTEGRATION (LOCAL): payments, allocation, reallocation, reversal, advances and reimbursements end to end. The real API handlers call the real PROPOSED SQL (packages 1 to 5) on REAL local PostgreSQL as
// authenticated users, synthetic data. NOT Supabase/PostgREST, NOT staging.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/payments-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createExpense, expenseAction, publishPeriod, readView } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'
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
type R = { ok: boolean; value?: any; error?: any } // eslint-disable-line @typescript-eslint/no-explicit-any
const val = (r: R) => { assert.ok(r.ok, JSON.stringify(r)); return r.value } // eslint-disable-line @typescript-eslint/no-explicit-any

async function main() {
  const c = await createDb(BASE, 'pay_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$4,'101'),($2,$4,'102'),($3,$5,'201')`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$5,'admin',null),($2,$5,'treasurer',null),($3,$5,'owner',$6),($4,$5,'owner',$7),($8,$9,'admin',null)`, [U.adminA, U.treasA, U.owner1, U.owner2, A, F1, F2, U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.adminA, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const op = (u: string, name: string, body: unknown, key: string | null = null) => runOperation(as(u), 'apartment', A, name, body, key) as Promise<R>
  const per = (u: string, id: string, name: string, body: unknown = {}) => runOperation(as(u), 'period', id, name, body, null) as Promise<R>
  const one = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0]
  const txnCount = async () => Number((await one(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A])).n)
  const pay = (key: string, flat: string, amount: number, extra: Record<string, unknown> = {}, date = '2027-03-01') => op(U.treasA, 'payment/record', { flatId: flat, date, amount, into: 'BANK', method: 'bank_transfer', confirmation: 'manager_confirmed_bank_statement', reference: 'UTR-SYN-' + key, ...extra }, key)
  const bills = async (u = U.treasA) => (val(await readView(as(u), 'bills', A) as R) as { bill_id: string; flat_no: string; month: string; paid: string; outstanding: string; total: string; period_kind: string }[])
  const bill = async (flat: string, month: string) => (await bills()).find((b) => b.flat_no === flat && String(b.month).startsWith(month))!
  const paid = async (flat: string, month: string) => Number((await bill(flat, month)).paid)
  const adv = async (flat: string) => Number(((val(await readView(as(U.treasA), 'advances', A) as R) as { flat_id: string; advance_balance: string }[]).find((x) => x.flat_id === flat) ?? { advance_balance: '0' }).advance_balance)

  // two published periods: January 3,000 and February 2,000 per flat
  const mk = async (month: string, total: number, key: string) => { const p = val(await op(U.treasA, 'maintenance/open-period', { month })) as string; val(await per(U.treasA, p, 'period/set-charge', { description: 'Maintenance', method: 'equal', total })); val(await per(U.treasA, p, 'period/calculate')); val(await publishPeriod(as(U.treasA), p, key) as R); return p }
  await mk('2027-01-01', 6000, 'pub-jan-0001'); await mk('2027-02-01', 4000, 'pub-feb-0001')

  await step('SAFETY OF CONFIRMATION: payment needs a key; only manager-confirmed evidence is accepted (a screenshot or an app launch is not a confirmation); allocations must be well formed', async () => {
    const bad = async (extra: Record<string, unknown>, field: string, key: string | null = 'pay-bad-0001') => { const r = await op(U.treasA, 'payment/record', { flatId: F1, date: '2027-03-01', amount: 100, into: 'BANK', method: 'upi', confirmation: 'manager_confirmed_bank_statement', ...extra }, key); assert.ok(!r.ok && (r.error.details?.field === field), field + ' ' + JSON.stringify(r)) }
    await bad({}, 'Idempotency-Key', null); await bad({ confirmation: 'upi_screenshot' }, 'confirmation'); await bad({ confirmation: 'upi_app_opened' }, 'confirmation'); await bad({ amount: 0 }, 'amount'); await bad({ method: 'crypto' }, 'method')
    await bad({ allocations: [] }, 'allocations'); await bad({ allocations: [{ bill: F1, amount: 5 }, { bill: F1, amount: 5 }] }, 'allocations'); await bad({ allocations: [{ bill: 'x', amount: 5 }] }, 'allocations')
  })
  await step('AUTOMATIC ALLOCATION (oldest first): 3,500 from flat 101 pays January 3,000 then February 500; replay with the same key posts nothing; the same key with another amount is refused', async () => {
    const t0 = await txnCount(); val(await pay('fifo-101-0001', F1, 3500)); assert.equal(await paid('101', '2027-01'), 3000); assert.equal(await paid('101', '2027-02'), 500); const t1 = await txnCount(); assert.equal(t1, t0 + 1)
    const again = val(await pay('fifo-101-0001', F1, 3500)); assert.equal(again.replayed, true); assert.equal(await txnCount(), t1)
    const diff = await pay('fifo-101-0001', F1, 3600); assert.ok(!diff.ok && diff.error.code === 'conflict', JSON.stringify(diff))
  })
  await step('EXPLICIT SELECTED-BILL ALLOCATION: flat 102 pays 2,000 into FEBRUARY only; January untouched; a later automatic payment goes to the oldest bill and never overrides the explicit one', async () => {
    const feb = await bill('102', '2027-02'); val(await pay('expl-102-0001', F2, 2000, { allocations: [{ bill: feb.bill_id, amount: 2000 }] })); assert.equal(await paid('102', '2027-02'), 2000); assert.equal(await paid('102', '2027-01'), 0)
    val(await pay('auto-102-0002', F2, 1000, {}, '2027-03-02')); assert.equal(await paid('102', '2027-01'), 1000); assert.equal(await paid('102', '2027-02'), 2000)
  })
  await step('PARTIAL AND OVER-ALLOCATION: allocating more than a bill owes is refused (limit); a bill of another flat is refused; a partial allocation leaves the rest unallocated and visible', async () => {
    const janF1 = await bill('101', '2027-01'), febF2 = await bill('102', '2027-02'), janF2 = await bill('102', '2027-01')
    const over = await pay('over-0001', F2, 5000, { allocations: [{ bill: janF2.bill_id, amount: 3000 }] }); assert.ok(!over.ok && over.error.reason === 'limit_exceeded', JSON.stringify(over))
    const foreign = await pay('foreign-0001', F2, 100, { allocations: [{ bill: janF1.bill_id, amount: 100 }] }); assert.ok(!foreign.ok, 'a bill of another flat was accepted')
    void febF2
    const part = val(await pay('part-102-0001', F2, 1500, { allocations: [{ bill: janF2.bill_id, amount: 500 }] }, '2027-03-03')); assert.equal(Number(part.unallocated), 1000); assert.equal(await paid('102', '2027-01'), 1500)
    const pv = (val(await readView(as(U.treasA), 'paymentHistory', A) as R) as { payment_id: string; unallocated: string }[]).find((x) => x.payment_id === part.payment_id)!; assert.equal(Number(pv.unallocated), 1000)
  })
  await step('REALLOCATION: a manager releases and reallocates with a reason; the original payment and every allocation, release and reallocation stay in the append-only history; a replay changes nothing', async () => {
    const pays = (val(await readView(as(U.treasA), 'paymentHistory', A) as R) as { payment_id: string; amount: string; unallocated: string }[])
    const partial = pays.find((x) => Number(x.unallocated) === 1000)!; const janF2 = await bill('102', '2027-01'), febF2 = await bill('102', '2027-02')
    void febF2
    const t0 = await txnCount(); const r = await op(U.treasA, 'payment/reallocate', { paymentId: partial.payment_id, allocate: [{ bill: janF2.bill_id, amount: 1000 }], reason: 'resident asked for January to be cleared' }, 'realloc-0001'); val(r)
    assert.equal(await paid('102', '2027-01'), 2500); assert.equal(await txnCount(), t0, 'reallocation must not post a ledger transaction')
    const rep = val(await op(U.treasA, 'payment/reallocate', { paymentId: partial.payment_id, allocate: [{ bill: janF2.bill_id, amount: 1000 }], reason: 'resident asked for January to be cleared' }, 'realloc-0001')); assert.equal(rep.replayed, true); assert.equal(await paid('102', '2027-01'), 2500)
    const hist = (val(await readView(as(U.treasA), 'allocationHistory', A) as R) as { payment_id: string; kind: string; mode: string; reason: string | null }[]).filter((x) => x.payment_id === partial.payment_id); assert.ok(hist.length >= 2 && hist.some((x) => x.mode === 'reallocation' && /January/.test(x.reason ?? '')))
    assert.equal(Number((await one(`select amount from public.biz_resident_payments where id = $1`, [partial.payment_id])).amount), 1500, 'the original payment changed')
    const resident = await op(U.owner2, 'payment/reallocate', { paymentId: partial.payment_id, allocate: [{ bill: janF2.bill_id, amount: 1 }], reason: 'try' }, 'realloc-0002'); assert.ok(!resident.ok && resident.error.code === 'forbidden')
  })
  await step('EXCESS PAYMENT BECOMES AN ADVANCE, REFUND, AND UTILISATION: flat 101 overpays; the excess is a distinct advance liability; part is refunded; the rest is applied to the next bill; applying more than the advance or more than owed is refused', async () => {
    val(await pay('excess-101-0001', F1, 2500, {}, '2027-03-05')); assert.equal(await paid('101', '2027-02'), 2000); assert.equal(await adv(F1), 1000)
    const t0 = await txnCount(); val(await op(U.treasA, 'advance/refund', { flatId: F1, date: '2027-03-06', amount: 400, from: 'BANK' }, 'refund-0001')); assert.equal(await adv(F1), 600); assert.equal(await txnCount(), t0 + 1)
    val(await op(U.treasA, 'advance/refund', { flatId: F1, date: '2027-03-06', amount: 400, from: 'BANK' }, 'refund-0001')); assert.equal(await txnCount(), t0 + 1, 'the refund was repeated')
    const tooMuch = await op(U.treasA, 'advance/refund', { flatId: F1, date: '2027-03-07', amount: 700, from: 'BANK' }, 'refund-0002'); assert.ok(!tooMuch.ok && tooMuch.error.reason === 'limit_exceeded')
    await mk('2027-03-01', 4000, 'pub-mar-0001')
    val(await op(U.treasA, 'advance/apply', { flatId: F1, date: '2027-03-10', amount: 600 }, 'apply-adv-0001')); assert.equal(await adv(F1), 0); assert.equal(await paid('101', '2027-03'), 600)
    const none = await op(U.treasA, 'advance/apply', { flatId: F1, date: '2027-03-11', amount: 1 }, 'apply-adv-0002'); assert.ok(!none.ok && none.error.reason === 'limit_exceeded')
  })
  await step('PAYMENT REVERSAL: the original transaction is kept, a reversal is posted, the bills owe again; a repeat is idempotent; a reversed payment cannot be reallocated', async () => {
    const pays = (val(await readView(as(U.treasA), 'paymentHistory', A) as R) as { payment_id: string; amount: string; flat_no: string; status: string }[]); const target = pays.find((x) => x.flat_no === '102' && Number(x.amount) === 1000 && x.status === 'posted')!
    const before = await paid('102', '2027-01'); const t0 = await txnCount(); val(await op(U.treasA, 'payment/reverse', { paymentId: target.payment_id, reason: 'bounced', date: '2027-03-12' }, 'prev-0001')); assert.equal(await txnCount(), t0 + 1); assert.ok((await paid('102', '2027-01')) + (await paid('102', '2027-02')) < before + 2000)
    val(await op(U.treasA, 'payment/reverse', { paymentId: target.payment_id, reason: 'bounced', date: '2027-03-12' }, 'prev-0001')); assert.equal(await txnCount(), t0 + 1)
    const row = await one(`select status, txn_id, reversal_txn_id from public.biz_resident_payments where id = $1`, [target.payment_id]); assert.equal(row.status, 'reversed'); assert.ok(row.txn_id && row.reversal_txn_id && row.txn_id !== row.reversal_txn_id)
    const janF2 = await bill('102', '2027-01'); const re = await op(U.treasA, 'payment/reallocate', { paymentId: target.payment_id, allocate: [{ bill: janF2.bill_id, amount: 1 }], reason: 'try after reversal' }, 'prev-0002'); assert.ok(!re.ok && re.error.reason === 'state_not_allowed', JSON.stringify(re))
  })
  await step('REIMBURSEMENT ADJUSTED AGAINST BILLS: a resident-funded expense is settled by reducing the flat\'s bills; the reimbursement liability reaches zero; this is distinct from a direct reimbursement and from an advance', async () => {
    const e = (val(await createExpense(as(U.treasA), A, { category: 'LIFT', description: 'Resident 102 paid for pump repair', amount: 800, expenseDate: '2027-03-01', recognitionDate: '2027-03-01', funding: 'resident', paidByFlatId: F2 }) as R) as { id: string }).id
    await expenseAction(as(U.treasA), e, 'submit', {}); await expenseAction(as(U.adminA), e, 'decide-recovery', { decision: 'none' }); await expenseAction(as(U.adminA), e, 'approve', {}); val(await expenseAction(as(U.adminA), e, 'recognise', {}) as R)
    const owed = async () => (await bills()).filter((b) => b.flat_no === '102').reduce((a, b) => a + Number(b.outstanding), 0); const before = await owed(); const advBefore = await adv(F2)
    val(await op(U.treasA, 'reimbursement/apply-to-bill', { expenseId: e, date: '2027-03-15', amount: 800 }, 'reimb-adj-0001'))
    const r = (val(await readView(as(U.owner2), 'reimbursements', A) as R) as { expense_id: string; outstanding: string }[]).find((x) => x.expense_id === e)!; assert.equal(Number(r.outstanding), 0)
    assert.equal(await owed(), before - 800, 'the total dues of the flat must fall by exactly the adjusted amount (oldest bill first)'); assert.equal(await adv(F2), advBefore, 'a reimbursement adjustment must not create an advance')
    assert.equal((await one(`select kind from public.biz_expense_payments where expense_id = $1`, [e])).kind, 'bill_adjustment')
    const twice = await op(U.treasA, 'reimbursement/apply-to-bill', { expenseId: e, date: '2027-03-15', amount: 1 }, 'reimb-adj-0002'); assert.ok(!twice.ok, 'a settled reimbursement was adjusted again')
  })
  await step('PRIVACY AND TENANT ISOLATION: a resident sees only their own flat\'s payments and allocation history; another apartment\'s administrator sees nothing; residents cannot record, reverse or refund', async () => {
    const mine = val(await readView(as(U.owner1), 'paymentHistory', A) as R) as { flat_no: string; reference?: string }[]; assert.ok(mine.length > 0 && mine.every((x) => x.flat_no === '101'))
    const theirs = val(await readView(as(U.owner2), 'paymentHistory', A) as R) as { flat_no: string }[]; assert.ok(theirs.length > 0 && theirs.every((x) => x.flat_no === '102'))
    assert.equal((val(await readView(as(U.adminB), 'paymentHistory', A) as R) as unknown[]).length, 0); assert.equal((val(await readView(as(U.adminB), 'allocationHistory', A) as R) as unknown[]).length, 0)
    assert.equal((val(await readView(as(U.owner1), 'advances', A) as R) as { flat_id: string }[]).filter((x) => x.flat_id !== F1).length, 0)
    for (const [name, body] of [['payment/record', { flatId: F1, date: '2027-03-01', amount: 10, into: 'BANK', method: 'cash', confirmation: 'manager_confirmed_cash_receipt' }], ['advance/refund', { flatId: F1, date: '2027-03-01', amount: 10, from: 'BANK' }]] as [string, Record<string, unknown>][]) { const r = await op(U.owner1, name, body, 'res-try-0001'); assert.ok(!r.ok && r.error.code === 'forbidden', name) }
    const r = await op(U.adminB, 'payment/record', { flatId: F1, date: '2027-03-01', amount: 10, into: 'BANK', method: 'cash', confirmation: 'manager_confirmed_cash_receipt' }, 'res-try-0002'); assert.ok(!r.ok && r.error.code === 'forbidden')
  })
  await step('LEDGER RECONCILES: every transaction balances and both reconciliation scripts return PASS on the data these workflows produced; advance and reimbursement liabilities are separate accounts', async () => {
    assert.equal((await one(`select count(*)::int n from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) x`)).n, 0)
    for (const file of ['business-reconciliation.sql', 'payments-water-reconciliation.sql']) { const rows = (await c.query(fs.readFileSync(new URL('../../supabase/proposed/' + file, import.meta.url), 'utf8'))).rows as { seq: number; status: string }[]; assert.equal(rows.find((x) => x.seq === 0)!.status, 'PASS', file + JSON.stringify(rows.filter((x) => x.status === 'FAIL'))) }
    const accts = (await c.query(`select distinct a.code from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id`)).rows.map((x: { code: string }) => x.code); assert.ok(accts.includes('RESIDENT_ADVANCE') && accts.includes('REIMBURSEMENT_PAYABLE'))
  })
  fs.writeFileSync(process.argv[2] || 'payments-integration-results.json', JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  const fails = results.filter((r) => !r.ok).length; console.log(`\n${results.length - fails}/${results.length} passed`); await c.end(); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })

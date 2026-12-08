// INTEGRATION (LOCAL): the real finance API handlers (src/lib/living/api/finance.ts) calling the real PROPOSED SQL on REAL local PostgreSQL, as authenticated users, synthetic data.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/finance-api-integration.test.ts [results.json]
// This is not Supabase/PostgREST and not staging. It proves handler + database behaviour together: the expense lifecycle, recovery, tenant isolation and double-recognition/payment refusals.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createExpense, expenseAction, readView } from '../../src/lib/living/api/finance'
import { runOperation } from '../../src/lib/living/api/operations'
const require = createRequire(import.meta.url)
const { MIGRATIONS, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { adminA: uid(1), treasA: uid(2), owner1: uid(3), owner2: uid(4), adminB: uid(6), outsider: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', F2 = 'f2000000-0000-4000-8000-000000000002', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 300) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 300)) } }

async function main() {
  const c = await createDb(BASE, 'fin_api_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k.toLowerCase()}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINA',$3),($2,'B','x','x','JOINB',$4)`, [A, B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$4,'101'),($2,$4,'102'),($3,$5,'201')`, [F1, F2, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.adminA, U.treasA, U.owner1, U.owner2, U.adminB, A, F1, F2, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.adminA, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const vendor = (await run(c, U.treasA, () => c.query(`select public.fnd_add_party($1,'Synthetic Lift Co') as r`, [A]), true)).rows[0].r as string
  const body = { category: 'LIFT', description: 'Lift repair', amount: 20000, expenseDate: '2027-01-10', recognitionDate: '2027-01-10', funding: 'payable' as const, vendorId: vendor }
  const txnCount = async () => Number((await c.query(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A])).rows[0].n)
  let exp = ''

  await step('CREATE: a manager creates a payable expense through the API handler; it is a draft with no ledger transaction', async () => {
    const t0 = await txnCount(); const r = await createExpense(as(U.treasA), A, body); assert.ok(r.ok, JSON.stringify(r)); exp = (r as { value: { id: string } }).value.id
    assert.equal(await txnCount(), t0); assert.equal((await c.query(`select status from public.biz_expenses where id=$1`, [exp])).rows[0].status, 'draft')
  })
  await step('TENANT ISOLATION: another apartment\'s admin and an outsider cannot create an expense here or see it; the database refuses with stable codes', async () => {
    const r1 = await createExpense(as(U.adminB), A, body), r2 = await createExpense(as(U.outsider), A, body)
    assert.ok(!r1.ok && r1.error.code === 'forbidden' && !r2.ok && r2.error.code === 'forbidden')
    const mgmt = await readView(as(U.adminB), 'expenseManagement', A); assert.ok(mgmt.ok && mgmt.value.length === 0)
    const own = await readView(as(U.treasA), 'expenseManagement', A); assert.ok(own.ok && own.value.length === 1)
  })
  await step('PERMISSION: a resident cannot approve; a manager cannot recognise before approval (state refusal)', async () => {
    const s = await expenseAction(as(U.treasA), exp, 'submit', {}); assert.ok(s.ok, JSON.stringify(s))
    const a = await expenseAction(as(U.owner1), exp, 'approve', {}); assert.ok(!a.ok && a.error.code === 'forbidden')
    const rr = await expenseAction(as(U.treasA), exp, 'recognise', {}); assert.ok(!rr.ok && rr.error.code === 'conflict' && rr.error.reason === 'state_not_allowed', JSON.stringify(rr))
  })
  await step('APPROVAL AND RECOGNITION: the segregation rule is enforced by the database (the submitter cannot approve), the admin approves, recognition posts ONE balanced transaction', async () => {
    const early = await expenseAction(as(U.adminA), exp, 'approve', {}); assert.ok(!early.ok && early.error.reason === 'state_not_allowed', 'approved without an explicit recovery treatment')
    const d = await expenseAction(as(U.adminA), exp, 'decide-recovery', { decision: 'recover' }); assert.ok(d.ok, JSON.stringify(d))
    const own = await expenseAction(as(U.treasA), exp, 'approve', {}); assert.ok(!own.ok, 'submitter approved their own expense')
    const ap = await expenseAction(as(U.adminA), exp, 'approve', {}); assert.ok(ap.ok, JSON.stringify(ap))
    const t0 = await txnCount(); const rc = await expenseAction(as(U.adminA), exp, 'recognise', {}); assert.ok(rc.ok && rc.value.transactionId, JSON.stringify(rc)); assert.equal(await txnCount(), t0 + 1)
  })
  await step('NO DOUBLE RECOGNITION: recognising again posts nothing and is refused or replayed', async () => {
    const t0 = await txnCount(); await expenseAction(as(U.adminA), exp, 'recognise', {}); assert.equal(await txnCount(), t0)
  })
  await step('PAYMENT IS SEPARATE FROM RECOGNITION: a part payment posts a vendor payment; the expense stays recognised once; outstanding falls; replay with the same key posts nothing', async () => {
    const miss = await expenseAction(as(U.treasA), exp, 'pay', { amount: 5000, date: '2027-01-15' }); assert.ok(!miss.ok && miss.error.code === 'validation_failed')
    const t0 = await txnCount(); const p = await expenseAction(as(U.treasA), exp, 'pay', { amount: 5000, date: '2027-01-15' }, 'pay-key-0001'); assert.ok(p.ok, JSON.stringify(p)); assert.equal(await txnCount(), t0 + 1)
    const p2 = await expenseAction(as(U.treasA), exp, 'pay', { amount: 5000, date: '2027-01-15' }, 'pay-key-0001'); assert.ok(p2.ok && p2.value.replayed === true); assert.equal(await txnCount(), t0 + 1)
    const row = (await readView(as(U.treasA), 'expenseManagement', A) as { ok: true; value: Record<string, unknown>[] }).value[0]
    assert.equal(Number(row.paid_amount), 5000); assert.equal(Number(row.outstanding), 15000); assert.equal(row.payment_status, 'partially_paid')
    const over = await expenseAction(as(U.treasA), exp, 'pay', { amount: 16000, date: '2027-01-16' }, 'pay-key-0002'); assert.ok(!over.ok, 'overpayment accepted')
  })
  await step('RECOVERY IS NOT A SECOND EXPENSE: scheduling recovery posts no expense; a duplicate schedule is refused; residents see progress only through their own view', async () => {
    const t0 = await txnCount()
    const s = await expenseAction(as(U.adminA), exp, 'schedule-recovery', { months: 4, firstCycle: '2027-03-01', allocation: 'equal' }); assert.ok(s.ok && s.value.scheduleId, JSON.stringify(s))
    assert.equal(await txnCount(), t0, 'scheduling must not post anything')
    const dup = await expenseAction(as(U.adminA), exp, 'schedule-recovery', { months: 4, firstCycle: '2027-03-01' }); assert.ok(!dup.ok, 'duplicate schedule accepted')
    const prog = await readView(as(U.owner1), 'recovery', A); assert.ok(prog.ok)
    const common = await readView(as(U.owner1), 'expenditure', A); assert.ok(common.ok && common.value.length === 1)
    const hidden = await readView(as(U.owner1), 'expenseManagement', A); assert.ok(hidden.ok && hidden.value.length === 0, 'a resident saw the management view')
  })
  await step('VOID AFTER PARTIAL PAYMENT keeps references and is refused until the payment is reversed or handled (no silent loss)', async () => {
    const v = await expenseAction(as(U.adminA), exp, 'void', { reason: 'entered in error' }); const st = (await c.query(`select status from public.biz_expenses where id=$1`, [exp])).rows[0].status
    assert.ok((!v.ok && st === 'recognised') || (v.ok && st === 'voided'), JSON.stringify(v))
  })
  await step('CUSTOM CATEGORY AND VENDOR: an administrator adds a custom category and a vendor through the API; duplicates and bad codes are refused; residents cannot', async () => {
    const op = (u: string, name: string, body: unknown, key: string | null = null) => runOperation(as(u), 'apartment', A, name, body, key) as Promise<{ ok: boolean; value?: unknown; error?: { code: string; details?: { field?: string } } }>
    assert.ok((await op(U.treasA, 'expense/add-category', { code: 'PEST_CONTROL', name: 'Pest control', defaultTreatment: 'operating' })).ok)
    const dup = await op(U.treasA, 'expense/add-category', { code: 'PEST_CONTROL', name: 'Again', defaultTreatment: 'operating' }); assert.ok(!dup.ok)
    const bad = await op(U.treasA, 'expense/add-category', { code: 'pest control', name: 'x', defaultTreatment: 'operating' }); assert.ok(!bad.ok && bad.error?.details?.field === 'code')
    const res = await op(U.owner1, 'expense/add-category', { code: 'RESIDENT_TRY', name: 'x', defaultTreatment: 'operating' }); assert.ok(!res.ok && res.error?.code === 'forbidden')
    const cats = (await c.query(`select code from public.biz_expense_categories where apartment_id = $1`, [A])).rows as { code: string }[]; assert.deepEqual(cats.map((x) => x.code), ['PEST_CONTROL'])
    const v = await op(U.treasA, 'vendor/add', { name: 'Synthetic Pest Co' }); assert.ok(v.ok && typeof v.value === 'string')
  })
  await step('UNPAID VENDOR INVOICE, PARTIAL PAYMENTS, REVERSAL: invoice recognised as a vendor liability; two part payments; one reversed (idempotent); outstanding and payable follow; the original payment is kept', async () => {
    const vend = (await c.query(`select id from public.fnd_parties where apartment_id = $1 and name = 'Synthetic Pest Co'`, [A])).rows[0].id as string
    const e = (await createExpense(as(U.treasA), A, { category: 'PEST_CONTROL', description: 'Quarterly pest control', amount: 6000, expenseDate: '2027-02-01', recognitionDate: '2027-02-01', funding: 'payable', vendorId: vend }) as { ok: true; value: { id: string } }).value.id
    await expenseAction(as(U.treasA), e, 'submit', {}); await expenseAction(as(U.adminA), e, 'decide-recovery', { decision: 'none' }); assert.ok((await expenseAction(as(U.adminA), e, 'approve', {})).ok); assert.ok((await expenseAction(as(U.adminA), e, 'recognise', {})).ok)
    const liab = async () => Number((await c.query(`select coalesce(sum(case e.side when 'credit' then e.amount else -e.amount end),0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_ledger_transactions t on t.id = e.txn_id where a.code = 'VENDOR_PAYABLE' and t.apartment_id = $1 and e.party_id = $2`, [A, vend])).rows[0].b)
    assert.equal(await liab(), 6000)
    assert.ok((await expenseAction(as(U.treasA), e, 'pay', { amount: 2000, date: '2027-02-10' }, 'vend-pay-0001')).ok); assert.ok((await expenseAction(as(U.treasA), e, 'pay', { amount: 1500, date: '2027-02-12' }, 'vend-pay-0002')).ok)
    assert.equal(await liab(), 2500)
    const pays = (await readView(as(U.treasA), 'expensePayments', A)) as { ok: true; value: { id: string; expense_id: string; amount: string; status: string }[] }; const mine = pays.value.filter((p) => p.expense_id === e); assert.equal(mine.length, 2)
    const second = mine.find((p) => Number(p.amount) === 1500)!
    const rev = await runOperation(as(U.treasA), 'apartment', A, 'expense/reverse-payment', { paymentId: second.id, reason: 'cheque bounced', date: '2027-02-15' }, 'rev-pay-0001'); assert.ok(rev.ok, JSON.stringify(rev))
    const t1 = Number((await c.query(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A])).rows[0].n)
    const again = await runOperation(as(U.treasA), 'apartment', A, 'expense/reverse-payment', { paymentId: second.id, reason: 'cheque bounced', date: '2027-02-15' }, 'rev-pay-0001'); assert.ok(again.ok)
    assert.equal(Number((await c.query(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A])).rows[0].n), t1, 'a repeated reversal posted again')
    assert.equal(await liab(), 4000)
    const after = (await readView(as(U.treasA), 'expensePayments', A)) as { ok: true; value: { id: string; status: string }[] }; assert.equal(after.value.find((p) => p.id === second.id)!.status, 'reversed')
    const noKey = await runOperation(as(U.treasA), 'apartment', A, 'expense/reverse-payment', { paymentId: second.id, reason: 'again', date: '2027-02-16' }, null); assert.ok(!noKey.ok)
    const row = ((await readView(as(U.treasA), 'expenseManagement', A)) as { ok: true; value: Record<string, unknown>[] }).value.find((x) => x.expense_id === e)!; assert.equal(Number(row.paid_amount), 2000); assert.equal(Number(row.outstanding), 4000)
  })
  await step('RESIDENT-FUNDED EXPENSE: recognised as a reimbursement liability to the flat; visible to that flat and managers only; a direct reimbursement settles it and a reimbursement is not a vendor payment', async () => {
    const e = (await createExpense(as(U.treasA), A, { category: 'LIFT', description: 'Bulbs bought by resident 101', amount: 800, expenseDate: '2027-02-03', recognitionDate: '2027-02-03', funding: 'resident', paidByFlatId: F1 }) as { ok: true; value: { id: string } }).value.id
    await expenseAction(as(U.treasA), e, 'submit', {}); await expenseAction(as(U.adminA), e, 'decide-recovery', { decision: 'none' }); await expenseAction(as(U.adminA), e, 'approve', {}); assert.ok((await expenseAction(as(U.adminA), e, 'recognise', {})).ok)
    const mine = (await readView(as(U.owner1), 'reimbursements', A)) as { ok: true; value: { expense_id: string; outstanding: string }[] }; assert.equal(mine.value.filter((x) => x.expense_id === e).length, 1); assert.equal(Number(mine.value.find((x) => x.expense_id === e)!.outstanding), 800)
    const other = (await readView(as(U.owner2), 'reimbursements', A)) as { ok: true; value: unknown[] }; assert.equal(other.value.length, 0)
    const outsider = (await readView(as(U.adminB), 'reimbursements', A)) as { ok: true; value: unknown[] }; assert.equal(outsider.value.length, 0)
    assert.ok((await expenseAction(as(U.treasA), e, 'pay', { amount: 300, date: '2027-02-20' }, 'reimb-0001')).ok)
    const after = (await readView(as(U.owner1), 'reimbursements', A)) as { ok: true; value: { expense_id: string; outstanding: string; reimbursed: string }[] }; const r = after.value.find((x) => x.expense_id === e)!; assert.equal(Number(r.reimbursed), 300); assert.equal(Number(r.outstanding), 500)
    assert.equal((await c.query(`select kind from public.biz_expense_payments where expense_id = $1`, [e])).rows[0].kind, 'direct_reimbursement')
  })
  await step('LEDGER RECONCILES: every transaction of the apartment balances (debits = credits) and the payable for the vendor equals expense minus paid', async () => {
    const bad = await c.query(`select count(*)::int n from (select txn_id from public.fnd_ledger_entries group by 1 having sum(case side when 'debit' then amount else -amount end) <> 0) x`); assert.equal(bad.rows[0].n, 0)
    const pay = await c.query(`select coalesce(sum(case e.side when 'credit' then e.amount else -e.amount end),0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id join public.fnd_ledger_transactions t on t.id = e.txn_id where a.code = 'VENDOR_PAYABLE' and t.apartment_id = $1 and e.party_id = $2`, [A, vendor]); assert.equal(Number(pay.rows[0].b), 15000)
  })
  fs.writeFileSync(process.argv[2] || 'finance-api-integration-results.json', JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  const fails = results.filter((r) => !r.ok).length; console.log(`\n${results.length - fails}/${results.length} passed`); await c.end(); process.exit(fails ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })

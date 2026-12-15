// INTEGRATION (LOCAL): other income, transfers, receipts, approval-rule and opening-balance API handlers calling the real PROPOSED SQL on REAL local PostgreSQL as authenticated users, synthetic data. NOT Supabase, not a deployed API.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/income-receipts-api-integration.test.ts [results.json]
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
  const c = await createDb(BASE, 'income_api_int')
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

  type R = Record<string, unknown>
  const view = async (u: string, v: Parameters<typeof readView>[1], f: Record<string, string> = {}) => { const r = await readView(as(u), v, A, f); assert.ok(r.ok, JSON.stringify(r)); return r.value as R[] }
  const inc = (u: string, over: R = {}, key: string | null = 'income-api-0001', ap = A) => op(u, 'income/record', { date: '2026-05-10', category: 'BANK_INTEREST', amount: 250, into: 'BANK', fund: 'OPERATING', payerKind: 'bank', method: 'bank_transfer', description: 'Interest for April', ...over }, ap, key)
  const agree = async (id: unknown) => { const x = await op(U.treas, 'money/decide', { entryId: id, approve: true, note: 'checked' }); assert.ok(x.ok, JSON.stringify(x)) }
  const text = (f: { bytes: Uint8Array }) => Buffer.from(f.bytes).toString('latin1')

  await step('INCOME IS RECORDED ONCE through the API: the key is required, a repeat replays, the month of the entry shows it', async () => {
    const nokey = await inc(U.admin, {}, null); assert.ok(!nokey.ok && nokey.error.code === 'validation_failed')
    const r = await inc(U.admin); assert.ok(r.ok, JSON.stringify(r)); assert.equal((r.value as R).status, 'waiting') // more than one person can approve, so by default it waits for the other
    assert.equal((await view(U.admin, 'otherIncome')).length, 0); await agree((r.value as R).entry_id)
    const again = await inc(U.admin); assert.ok(again.ok && (again.value as R).replayed === true, JSON.stringify(again))
    assert.equal((await view(U.admin, 'moneyEntries', { kind: 'income' })).length, 1)
    const oi = await view(U.admin, 'otherIncome'); assert.equal(Number(oi.reduce((x, y) => x + Number(y.amount), 0)), 250)
  })
  await step('INCOME IS REFUSED to a resident and to another apartment; a wrong request never reaches the database', async () => {
    for (const [u, ap] of [[U.owner, A], [U.adminB, A]] as const) { const r = await inc(u, {}, 'income-api-0002', ap); assert.ok(!r.ok && r.error.code === 'forbidden', JSON.stringify(r)) }
    for (const x of [{ payerKind: 'resident' }, { method: 'cash' }, { amount: 0 }, { into: 'OTHER' }]) { const r = await inc(U.admin, x, 'income-api-0003'); assert.ok(!r.ok && r.error.code === 'validation_failed', JSON.stringify(x)) }
    const future = await inc(U.admin, { date: '2099-01-01' }, 'income-api-0004'); assert.ok(!future.ok && /future/.test(JSON.stringify(future)), JSON.stringify(future))
  })
  let pid = ''
  await step('A PAYMENT GETS A RECEIPT; the resident sees only their own', async () => {
    const o = await op(U.treas, 'maintenance/open-period', { month: MONTH }); assert.ok(o.ok, JSON.stringify(o)); pid = o.value as string
    assert.ok((await pop(U.treas, pid, 'period/set-charge', { description: 'April maintenance', method: 'equal', total: 3000 })).ok)
    assert.ok((await op(U.treas, 'billing/calculate', { month: MONTH })).ok); assert.ok((await op(U.treas, 'billing/step', { month: MONTH, step: 'common_maintenance', status: 'complete' })).ok)
    const pub = await op(U.treas, 'billing/publish-month', { month: MONTH }, A, 'apr-month-0001'); assert.ok(pub.ok, JSON.stringify(pub))
    const p = (fl: string, n: number, k: string) => op(U.treas, 'payment/record', { flatId: fl, date: '2026-04-20', amount: n, into: 'BANK', method: 'bank_transfer', confirmation: 'manager_confirmed_bank_statement', reference: 'UTR-' + k }, A, 'pay-int-' + k)
    assert.ok((await p(FL[101], 2000, '0001')).ok); assert.ok((await p(FL[102], 400, '0002')).ok)
    assert.equal((await view(U.treas, 'receipts')).filter((x) => x.payment_id).length, 2)
    const own = await view(U.owner, 'receipts'); assert.equal(own.length, 1); assert.equal(own[0].flat_id, FL[101])
    assert.equal((await readView(as(U.adminB), 'receipts', A) as { value: R[] }).value.length, 0)
  })
  await step('THE RECEIPT DOWNLOADS as PDF, Excel and CSV; another resident and another apartment cannot get it', async () => {
    const r = (await view(U.owner, 'receipts'))[0]; const q = { receipt: String(r.receipt_id) }
    const d = await buildExport(as(U.owner), A, 'A', 'receipt', q); assert.ok(d.ok, JSON.stringify(d))
    for (const f of ['pdf', 'xlsx', 'csv'] as const) { const out = await renderExport(d.value, f, await regionalFor(as(U.owner), A)); assert.ok(out.bytes.length > 100) }
    const csv = Buffer.from((await renderExport(d.value, 'csv', { locale: 'en-IN', currency: 'INR' })).bytes).toString('utf8')
    assert.ok(csv.includes(String(r.receipt_no)) && csv.includes('Maintenance,2026-04,1500.00') && csv.includes('Advance for future bills') && csv.includes('Total received,,2000.00') && !csv.includes('CANCELLED'), csv)
    for (const u of [U.owner2, U.adminB]) { const x = await buildExport(as(u), A, 'A', 'receipt', q); assert.ok(!x.ok && x.error.code === 'not_found') }
    const bad = await buildExport(as(U.owner), A, 'A', 'receipt', { receipt: 'nope' }); assert.ok(!bad.ok && bad.error.code === 'validation_failed')
  })
  await step('A REVERSED PAYMENT keeps its receipt, marked cancelled, with the original amount; no second receipt appears', async () => {
    const mine = (await view(U.treas, 'receipts')).find((x) => x.flat_id === FL[102])!
    const rv = await op(U.treas, 'payment/reverse', { paymentId: mine.payment_id, reason: 'bank returned it', date: '2026-04-25' }, A, 'pay-rev-0001'); assert.ok(rv.ok, JSON.stringify(rv))
    // package 7d (B1): a reversal above the threshold waits for a second person; the administrator approves it through the API
    const rvv = (rv as { value?: { status?: string; request_id?: string } }).value
    if (rvv?.status === 'waiting') { const d = await op(U.admin, 'financial-request/decide', { requestId: rvv.request_id, approve: true, note: 'bank statement checked' }); assert.ok(d.ok, JSON.stringify(d)) }
    const d = await buildExport(as(U.treas), A, 'A', 'receipt', { receipt: String(mine.receipt_id) }); assert.ok(d.ok && /CANCELLED/.test(d.value.title), JSON.stringify(d))
    const pdf = text(await renderExport(d.value, 'pdf', { locale: 'en-IN', currency: 'INR' })); assert.ok(pdf.includes('CANCELLED') && pdf.includes('400.00'))
    assert.equal((await view(U.treas, 'receipts')).filter((x) => x.payment_id === mine.payment_id).length, 1)
  })
  await step('LETTERS THE PDF CANNOT SHOW are announced in the file instead of appearing as unexplained question marks', async () => {
    const pdf = text(await renderExport({ title: 'Receipt', subtitle: 'लक्ष्मी', filename: 'x', sections: [{ name: 'S', headers: ['H'], rows: [['ok']], money: [] }] }, 'pdf', { locale: 'en-IN', currency: 'INR' })); assert.ok(pdf.includes('Some letters cannot be shown'))
    const plain = text(await renderExport({ title: 'Receipt – ₹', subtitle: 'Café', filename: 'x', sections: [{ name: 'S', headers: ['H'], rows: [['ok']], money: [] }] }, 'pdf', { locale: 'en-IN', currency: 'INR' })); assert.ok(!plain.includes('Some letters cannot be shown'))
  })
  await step('OTHER INCOME EXPORT AND THE FINANCIAL REPORT agree, and a cancelled entry is listed but not counted', async () => {
    const e = await inc(U.admin, { amount: 99, description: 'Entered by mistake' }, 'income-api-0005'); assert.ok(e.ok, JSON.stringify(e)); await agree((e.value as R).entry_id)
    const rv = await op(U.admin, 'money/reverse', { entryId: (e.value as R).entry_id, reason: 'entered twice', date: '2026-05-11' }); assert.ok(rv.ok, JSON.stringify(rv)); await agree((e.value as R).entry_id)
    const q = { from: '2026-05-01', to: '2026-05-31', granularity: 'custom' }
    const d = await buildExport(as(U.admin), A, 'A', 'other-income', q); assert.ok(d.ok, JSON.stringify(d)); const rows = d.value.sections[0].rows
    assert.equal(rows.length, 3); assert.equal(rows[2][6], 250); assert.ok(rows.some((x) => String(x[5]).startsWith('Cancelled')))
    const f = await buildExport(as(U.admin), A, 'A', 'financial-report', q); assert.ok(f.ok, JSON.stringify(f)); const row = f.value.sections.flatMap((x) => x.rows).find((x) => x[0] === 'Other income (not from bills)')!; assert.equal(row[1], 250, JSON.stringify(row))
    const no = await buildExport(as(U.owner), A, 'A', 'financial-report', q); assert.ok(!no.ok)
    const ro = await buildExport(as(U.owner), A, 'A', 'other-income', q); assert.ok(!ro.ok || ro.value.sections[0].rows.length === 1)
  })
  await step('EVENT FUND AND TRANSFER: money moves between funds, total cash is unchanged, more than the fund holds is refused with the reason', async () => {
    const f = await op(U.admin, 'fund/add-event', { name: 'Diwali 2026' }); assert.ok(f.ok, JSON.stringify(f)); const code = f.value as string
    const cash = async () => (await c.query("select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end),0)::numeric s from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where a.code in ('BANK','CASH') and e.apartment_id = $1", [A])).rows[0].s
    const c0 = await cash(); const t = { date: '2026-05-12', amount: 500, fromAccount: 'BANK', fromFund: 'OPERATING', toAccount: 'BANK', toFund: code, description: 'Set aside for Diwali' }
    const r = await op(U.admin, 'money/transfer', t, A, 'transfer-0001'); assert.ok(r.ok, JSON.stringify(r)); await agree((r.value as R).entry_id); assert.equal(await cash(), c0)
    assert.equal(Number((await view(U.admin, 'funds')).find((x) => x.code === code)!.in_bank), 500)
    const big = await op(U.admin, 'money/transfer', { ...t, amount: 9999999 }, A, 'transfer-0002'); assert.ok(!big.ok && /holds only/.test(JSON.stringify(big)), JSON.stringify(big))
    const res = await op(U.owner, 'money/transfer', t, A, 'transfer-0003'); assert.ok(!res.ok && res.error.code === 'forbidden')
  })
  await step('INDEPENDENT APPROVAL through the API: once two people must agree, income waits, its author cannot approve it, and one person cannot loosen the rule', async () => {
    const set = await op(U.admin, 'approval/set-policy', { mode: 'maker_checker', reason: 'two people from now on' }); assert.ok(set.ok, JSON.stringify(set))
    const r = await inc(U.admin, { amount: 80, description: 'Scrap sold', category: 'SCRAP', payerKind: 'outside' }, 'income-api-0006'); assert.ok(r.ok, JSON.stringify(r)); const id = (r.value as R).entry_id
    const self = await op(U.admin, 'money/decide', { entryId: id, approve: true, note: 'mine' }); assert.ok(!self.ok && self.error.code === 'forbidden', JSON.stringify(self))
    assert.ok((await op(U.treas, 'money/decide', { entryId: id, approve: true, note: 'checked' })).ok)
    const loose = await op(U.admin, 'approval/set-policy', { mode: 'single', reason: 'quicker on my own' }); assert.ok(!loose.ok && loose.error.code === 'conflict', JSON.stringify(loose))
    const ask = await op(U.admin, 'approval/propose-policy', { mode: 'single', reason: 'quicker on my own' }); assert.ok(ask.ok, JSON.stringify(ask))
    const own = await op(U.admin, 'approval/decide-policy', { requestId: ask.value, approve: true, note: 'me' }); assert.ok(!own.ok)
    const no = await op(U.treas, 'approval/decide-policy', { requestId: ask.value, approve: false, note: 'keep two people' }); assert.ok(no.ok, JSON.stringify(no))
  })
  await step('OPENING BALANCES AND EARLIER RECORDS through the API: a resident cannot start them, an empty summary is an empty list and not zeros', async () => {
    const no = await op(U.owner, 'opening/start', { cutoverDate: '2026-08-01' }); assert.ok(!no.ok && no.error.code === 'forbidden', JSON.stringify(no))
    const bad = await op(U.admin, 'opening/confirm', { itemId: FL[101], evidence: 'bank passbook' }); assert.ok(!bad.ok && bad.error.code === 'validation_failed')
    const h = await op(U.treas, 'history/summary', { from: '2025-01-01', to: '2026-03-31' }); assert.ok(h.ok, JSON.stringify(h)); assert.deepEqual((h.value as R).records, []); assert.equal((h.value as R).included_in_ledger_totals, false)
    const hr = await op(U.owner, 'history/summary', { from: '2025-01-01', to: '2026-03-31' }); assert.ok(!hr.ok && hr.error.code === 'forbidden')
    for (const v of ['cutover', 'openingBatches', 'openingItems', 'earlierRecords', 'approvalPolicyRequests', 'moneyDocuments', 'incomeCategories', 'funds', 'otherIncome'] as const) await view(U.admin, v)
    for (const v of ['cutover', 'openingBatches', 'openingItems', 'earlierRecords'] as const) assert.deepEqual(await view(U.admin, v), [])
  })

  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); API handlers called directly, no HTTP server', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })

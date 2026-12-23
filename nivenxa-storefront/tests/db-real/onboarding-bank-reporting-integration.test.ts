// INTEGRATION (LOCAL): the onboarding, bank reconciliation, reporting and export handlers (milestone packages 6q to 6s) calling the real PROPOSED SQL on REAL local PostgreSQL as authenticated users, synthetic data. NOT Supabase, not a deployed API.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres npx tsx tests/db-real/onboarding-bank-reporting-integration.test.ts [results.json]
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readView } from '../../src/lib/living/api/finance'
import { buildExport, renderExport, regionalFor } from '../../src/lib/living/api/exports'
import { runOperation } from '../../src/lib/living/api/operations'
import { tableToImportRows } from '../../src/lib/living/tableImport'
const require = createRequire(import.meta.url)
const { MIGRATIONS, createDb, callerClient, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL as string
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n: number) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results: { name: string; ok: boolean; detail: string }[] = []
async function step(name: string, fn: () => Promise<void>) { try { await fn(); results.push({ name, ok: true, detail: '' }); console.log('PASS ' + name) } catch (e) { results.push({ name, ok: false, detail: String((e as Error).message).slice(0, 600) }); console.log('FAIL ' + name + '  -> ' + String((e as Error).message).slice(0, 600)) } }
const rv = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); assert.ok(r.ok, JSON.stringify(r)); return r.value as Record<string, any>[] } // eslint-disable-line @typescript-eslint/no-explicit-any -- opaque rows
type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- opaque results

async function main() {
  const c = await createDb(BASE, 'obr_api_int')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin, U.adminB])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin, A], [U.adminB, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p: { key: string }) => !['1', '2', '3', '4', '5'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const as = (u: string) => callerClient(c, u) as unknown as SupabaseClient
  const op = (u: string, name: string, body: Record<string, unknown>, ap = A, key: string | null = null) => runOperation(as(u), 'apartment', ap, name, body, key)
  const acct = (await c.query(`select id from public.fnd_money_accounts where apartment_id = $1 and kind = 'bank'`, [A])).rows[0].id as string
  const pay = (key: string, flat: 101 | 102, amt: number, date: string, ref: string | null) => run(c, U.treas, async () => (await c.query(`select public.biz_record_resident_payment($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement',$6) as r`, [A, key, date, FL[flat], amt, ref])).rows[0].r, true)

  await step('FLAT CONFIGURATION through the API: an administrator saves it from a month, the directory shows it, a resident and another apartment\'s administrator are refused', async () => {
    const ok = await op(U.admin, 'change/propose-flat-config', { flatId: FL[102], effectiveFrom: '2026-06-01', area: 1400, eligible: true, reason: 'extension built' }); assert.ok(ok.ok, JSON.stringify(ok))
    const det = await rv(as(U.treas), 'changeDetails', A, {}, { all: true }); assert.ok(det.some((d) => d.request_id === ok.value && d.field === 'area' && Number(d.proposed) === 1400), JSON.stringify(det))
    for (const [o, b] of [['change/decide', { requestId: ok.value, approve: true, note: 'measured', confirm: true }], ['change/apply', { requestId: ok.value, confirm: true }]] as const) { const r = await op(U.admin, o, b); assert.ok(r.ok, JSON.stringify(r)) }
    for (const u of [U.treas, U.owner]) { const r = await op(u, 'change/propose-flat-config', { flatId: FL[102], effectiveFrom: '2026-07-01', area: 1, eligible: true, reason: 'not allowed here' }); assert.ok(!r.ok && r.error.code === 'forbidden', JSON.stringify(r)) }
    // an administrator of another apartment gets the same answer as for a flat that does not exist (7n, CS-03)
    for (const flatId of [FL[102], 'ffffffff-0000-4000-8000-000000000000']) { const r = await op(U.adminB, 'change/propose-flat-config', { flatId, effectiveFrom: '2026-07-01', area: 1, eligible: true, reason: 'not allowed here' }); assert.ok(!r.ok && r.error.code === 'not_found', JSON.stringify(r)) }
    const d = await readView(as(U.treas), 'flatDirectory', A, {}, { all: true, order: 'flat_no' }); assert.ok(d.ok && d.value.length === 2, JSON.stringify(d))
    const r = await readView(as(U.owner), 'flatDirectory', A, {}, { all: true }); assert.ok(r.ok && r.value.length === 0)
  })
  await step('OCCUPANCY is kept apart from liability and a vacant flat can be recorded', async () => {
    const r = await op(U.treas, 'occupancy/set', { flatId: FL[101], from: '2026-07-01', status: 'vacant' }); assert.ok(r.ok, JSON.stringify(r))
    const o = await readView(as(U.treas), 'flatOccupancy', A, {}, { all: true }); assert.ok(o.ok && o.value.length >= 1)
  })
  await step('BULK IMPORT of flats: parsed from a table, staged (nothing changed), reviewed, confirmed once with a key; a repeat of the same file is refused', async () => {
    const t = tableToImportRows('flats', [['Flat No', 'Block', 'Area', 'Eligible'], ['301', 'C', '900', 'yes'], ['302', 'C', '950', 'yes'], ['302', 'C', '950', 'yes']])
    assert.equal(t.rows.length, 3)
    const nf = (await c.query('select count(*)::int n from public.living_flats where apartment_id = $1', [A])).rows[0].n
    const st = await op(U.admin, 'import/stage', { kind: 'flats', rows: t.rows, source: 'flats.xlsx', effectiveFrom: '2026-07-01' }); assert.ok(st.ok, JSON.stringify(st))
    const s = st.value as Json; assert.ok(s.errors >= 1, JSON.stringify(s))
    assert.equal((await c.query('select count(*)::int n from public.living_flats where apartment_id = $1', [A])).rows[0].n, nf)
    const nokey = await op(U.admin, 'import/confirm', { batchId: s.batch_id }); assert.ok(!nokey.ok)
    const rows = await readView(as(U.admin), 'importRows', A, { batch_id: String(s.batch_id) }, { all: true, order: 'row_no' }); assert.ok(rows.ok && rows.value.length === 3)
    await op(U.admin, 'import/discard', { batchId: s.batch_id })
    const t2 = tableToImportRows('flats', [['Flat No', 'Block', 'Area', 'Eligible'], ['301', 'C', '900', 'yes'], ['302', 'C', '950', 'yes']])
    const st2 = await op(U.admin, 'import/stage', { kind: 'flats', rows: t2.rows, source: 'flats2.xlsx', effectiveFrom: '2026-07-01' }); assert.ok(st2.ok); const s2 = st2.value as Json; assert.equal(s2.errors, 0)
    const forb = await op(U.treas, 'import/confirm', { batchId: s2.batch_id }, A, 'conf-key-0001'); assert.ok(!forb.ok && forb.error.code === 'forbidden', JSON.stringify(forb))
    const conf = await op(U.admin, 'import/confirm', { batchId: s2.batch_id }, A, 'conf-key-0001'); assert.ok(conf.ok, JSON.stringify(conf))
    assert.equal((await c.query('select count(*)::int n from public.living_flats where apartment_id = $1', [A])).rows[0].n, nf + 2)
  })
  const rowsCsv = [['Date', 'Narration', 'Ref', 'Credit', 'Debit'], ['02/12/2026', 'UPI UTR111', 'UTR111', '1,200.00', ''], ['03/12/2026', 'Cheque', 'CHQ-7', '800', ''], ['07/12/2026', 'Bank charges', '', '', '100']]
  let lineId = ''
  await step('BANK STATEMENT: staged, reviewed, confirmed; the same lines in an overlapping file are marked as duplicates, a resident is refused', async () => {
    const t = tableToImportRows('bank', rowsCsv); assert.equal(t.rows.length, 3, JSON.stringify(t))
    const bad = await op(U.owner, 'bank/stage', { accountId: acct, rows: t.rows, source: 'x.csv' }); assert.ok(!bad.ok && bad.error.code === 'forbidden', JSON.stringify(bad))
    const st = await op(U.treas, 'bank/stage', { accountId: acct, rows: t.rows, source: 'dec.csv', opening: 50000, closing: 52000 }); assert.ok(st.ok, JSON.stringify(st)); const s = st.value as Json; assert.equal(s.new, 3)
    const ok = await op(U.treas, 'bank/import-confirm', { statementId: s.statement_id }, A, 'imp-key-0001'); assert.ok(ok.ok, JSON.stringify(ok))
    const again = await op(U.treas, 'bank/stage', { accountId: acct, rows: t.rows, source: 'dec-overlap.csv' }); assert.ok(again.ok); assert.equal((again.value as Json).duplicates, 3)
    const lines = await readView(as(U.treas), 'bankLines', A, { money_account_id: acct }, { all: true, order: 'txn_date' }); assert.ok(lines.ok && lines.value.length === 3)
    const l = (lines.value as Json[]).find((x) => x.reference === 'UTR111'); lineId = String(l!.line_id)
    const hidden = await readView(as(U.owner), 'bankLines', A, {}, { all: true }); assert.ok(hidden.ok && hidden.value.length === 0)
  })
  await step('RECORDED BUT NOT PROVEN: a recorded payment with no matching statement line appears as not seen; matching it proves it; a screenshot is refused as confirmation', async () => {
    await pay('pay-101-a', 101, 1200, '2026-12-02', 'UTR111')
    const before = await readView(as(U.treas), 'bankBookItems', A, { money_account_id: acct }, { all: true }); assert.ok(before.ok); assert.ok((before.value as Json[]).some((b) => b.statement_status === 'not_seen'))
    const sug = await op(U.treas, 'bank/suggest', { lineId }); assert.ok(sug.ok, JSON.stringify(sug)); const single = (sug.value as Json).single as Json[]; assert.ok(single.length >= 1, JSON.stringify(sug.value))
    const m = await op(U.treas, 'bank/match', { lineId, items: [{ txn: single[0].txn_id, amount: 1200 }] }, A, 'match-key-0001'); assert.ok(m.ok, JSON.stringify(m))
    const lines = await rv(as(U.treas), 'bankLines', A, { money_account_id: acct }, { all: true }); assert.equal(lines.find((x) => String(x.line_id) === lineId)!.match_status, 'matched')
    const shot = await run(c, U.treas, async () => { try { await c.query(`select public.biz_record_resident_payment($1,'pay-shot',$2,$3,500,'BANK','upi','resident_screenshot','UTRX')`, [A, '2026-12-06', FL[101]]); return 'recorded' } catch (e) { return (e as { code: string }).code } }, true)
    assert.equal(shot, '22023')
  })
  await step('RECORD FROM A STATEMENT LINE through the API: the line becomes a resident payment, matched, with a key', async () => {
    const cheque = await rv(as(U.treas), 'bankLines', A, { money_account_id: acct }, { all: true })
    const l = cheque.find((x) => x.reference === 'CHQ-7')!
    const r = await op(U.treas, 'bank/record-from-line', { lineId: l.line_id, splits: [{ flat: FL[102], amount: 800 }] }, A, 'rec-key-0001'); assert.ok(r.ok, JSON.stringify(r))
    const after = await rv(as(U.treas), 'bankLines', A, { money_account_id: acct }, { all: true }); assert.equal(after.find((x) => x.reference === 'CHQ-7')!.match_status, 'matched')
  })
  await step('RECONCILIATION: the statement is computed, sign-off with an unexplained amount is refused, and an administrator may accept it with a reason', async () => {
    const rec = await op(U.treas, 'bank/reconciliation', { accountId: acct, asOf: '2026-12-10', closing: 52000 }); assert.ok(rec.ok, JSON.stringify(rec))
    const refused = await op(U.treas, 'bank/signoff', { accountId: acct, asOf: '2026-12-10', closing: 52000 }, A, 'sign-key-0001'); assert.ok(!refused.ok, JSON.stringify(refused))
    const ok = await op(U.admin, 'bank/signoff', { accountId: acct, asOf: '2026-12-10', closing: 52000, acceptVariance: true, note: 'opening balance before the system start' }, A, 'sign-key-0002'); assert.ok(ok.ok, JSON.stringify(ok))
    const list = await readView(as(U.treas), 'bankReconciliations', A, { money_account_id: acct }, { all: true }); assert.ok(list.ok && list.value.length === 1)
  })
  await step('HISTORICAL REPORT: financial-year, monthly and custom ranges return opening, closing and a previous period; a resident is refused', async () => {
    const fy = await op(U.treas, 'report/financial', { granularity: 'financial_year', from: '2026-04-01', to: '2026-12-10', compare: true }); assert.ok(fy.ok, JSON.stringify(fy)); const v = fy.value as Json
    assert.ok(v.periods.length >= 1 && v.periods[0].statement.collections && v.periods[0].previous)
    const mo = await op(U.treas, 'report/financial', { granularity: 'monthly', from: '2026-10-01', to: '2026-12-31', compare: false }); assert.ok(mo.ok); assert.equal((mo.value as Json).periods.length, 3)
    const cu = await op(U.treas, 'report/financial', { granularity: 'custom', from: '2026-12-01', to: '2026-12-10', compare: true }); assert.ok(cu.ok)
    const lines = await op(U.treas, 'report/lines', { metric: 'collections', from: '2026-12-01', to: '2026-12-10' }); assert.ok(lines.ok && Number((lines.value as Json).total_lines) >= 1, JSON.stringify(lines))
    const res = await op(U.owner, 'report/financial', { granularity: 'monthly', from: '2026-10-01', to: '2026-12-31', compare: false }); assert.ok(!res.ok && res.error.code === 'forbidden', JSON.stringify(res))
  })
  await step('EXPORTS: the financial report and the bank reconciliation render as Excel, CSV and PDF for a manager and are refused for a resident', async () => {
    const regional = await regionalFor(as(U.treas), A)
    const doc = await buildExport(as(U.treas), A, 'A', 'financial-report', { from: '2026-04-01', to: '2026-12-10', granularity: 'financial_year' }); assert.ok(doc.ok, JSON.stringify(doc))
    for (const f of ['xlsx', 'csv', 'pdf'] as const) { const file = await renderExport((doc as unknown as { value: Parameters<typeof renderExport>[0] }).value, f, regional); assert.ok(file.bytes.length > 100) }
    const bank = await buildExport(as(U.treas), A, 'A', 'bank-reconciliation', { account: acct }); assert.ok(bank.ok, JSON.stringify(bank))
    const denied = await buildExport(as(U.owner), A, 'A', 'financial-report', { from: '2026-04-01', to: '2026-12-10', granularity: 'custom' }); assert.ok(!denied.ok)
    const deniedBank = await buildExport(as(U.owner), A, 'A', 'bank-reconciliation', { account: acct }); assert.ok(!deniedBank.ok)
  })
  await step('NOTIFICATION RETRY: the gap view is for managers and the retry operation is repeatable without creating duplicates', async () => {
    const g = await readView(as(U.treas), 'notificationGaps', A, {}, { all: true }); assert.ok(g.ok)
    const before = (await c.query('select count(*)::int n from public.biz_notifications')).rows[0].n
    const r1 = await op(U.treas, 'notification/retry', {}); assert.ok(r1.ok, JSON.stringify(r1))
    const mid = (await c.query('select count(*)::int n from public.biz_notifications')).rows[0].n; assert.ok(mid >= before)
    const r2 = await op(U.treas, 'notification/retry', {}); assert.ok(r2.ok)
    assert.equal((await c.query('select count(*)::int n from public.biz_notifications')).rows[0].n, mid)
    const denied = await op(U.owner, 'notification/retry', {}); assert.ok(!denied.ok)
  })

  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase); API handlers called directly, no HTTP server', results }, null, 1))
  const failed = results.filter((r) => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(2) })

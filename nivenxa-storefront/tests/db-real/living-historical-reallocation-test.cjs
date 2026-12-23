/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Historical payment reallocations (made before package 6k, which posts them to the ledger) on REAL local PostgreSQL, synthetic data: the strict reconciliation reports them as HISTORICAL (evidence for a separate authorisation),
// distinguishes them from NEW integrity failures (FAIL), and nothing is corrected automatically. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-historical-reallocation-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4) }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const RECON = fs.readFileSync(process.env.NIVENXA_RECON_FILE || require('path').join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
const EVID = fs.readFileSync(process.env.NIVENXA_EVIDENCE_FILE || require('path').join(manifest.dir, 'historical-reallocation-evidence.sql'), 'utf8')
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
// package 6v: no signed-in user can post a raw transaction any more, so a reviewed correction is made by the database operator (the owner role) on behalf of a named administrator
const WO = async (u, sql, p) => { await c.query('begin'); try { await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); const r = (await c.query(`select ${sql} as r`, p)).rows[0].r; await c.query('commit'); return r } catch (e) { await c.query('rollback'); throw e } }
const S = async (sql, p) => (await c.query(sql, p)).rows
const accept = async () => { const rows = (await c.query(RECON)).rows; const st = (n) => (rows.find((r) => Number(r.seq) === n) || {}).status; return { overall: st(0), c25: st(25), c30: st(30), c40: st(40), rows, failing: rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | ') } }
const periodWith = async (mo, key) => { const p = await W(U.treas, 'public.biz_create_period($1,$2)', [A, mo]); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',4000,'{}')`, [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); await W(U.treas, 'public.biz_publish_period($1,$2)', [p, key]); return p }
const pay = (key, flat, amt, date) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null)`, [A, key, date, FL[flat], amt])
const billOf = async (flat, mo) => (await S(`select b.id from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.flat_id = $1 and p.month = $2 and p.seq = 1 and p.period_kind = 'maintenance'`, [FL[flat], mo]))[0].id
const J = JSON.stringify
;(async () => {
  console.log('== Historical payment reallocations: reported, distinguished from new failures, never corrected automatically (local PostgreSQL) ==')
  c = await createDb(BASE, 'hr_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$2)`, [A, U.admin1])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5)`, [U.admin1, U.treas, U.owner, A, FL[101]])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  await periodWith('2027-01-01', 'hr-jan'); await periodWith('2027-02-01', 'hr-feb'); await periodWith('2027-03-01', 'hr-mar')
  const p1 = await pay('h1', 101, 4500, '2027-02-02')
  const a0 = await accept(); rec('BEFORE ANY REALLOCATION the apartment reconciles and there is no historical discrepancy', a0.overall === 'PASS' && a0.c25 === 'PASS', a0.failing)
  const febBill = await billOf(101, '2027-02-01'), marBill = await billOf(101, '2027-03-01')
  await W(U.treas, 'public.biz_reallocate_payment($1,$2,$3::jsonb,$4::jsonb,$5)', [p1.payment_id, 'hx1', J([{ bill: febBill, amount: 400 }]), null, 'released from February (entered in error)'])
  const a1 = await accept(); rec('A NEW REALLOCATION (package 6k) POSTS TO THE LEDGER: nothing is historical', a1.overall === 'PASS' && a1.c25 === 'PASS', a1.failing)
  // simulate legacy reallocation: the same events with NO ledger posting (test-only: the append-only ledger entries are removed in the throwaway database, as they never existed before package 6k)
  const legacy = async (batch, payment) => { await c.query('begin'); await c.query('set local session_replication_role = replica'); const t = (await c.query(`select id from public.fnd_ledger_transactions where idempotency_key = $1`, ['biz:realloc:' + batch + ':' + payment])).rows[0].id; await c.query('delete from public.fnd_ledger_entries where txn_id = $1', [t]); await c.query('delete from public.fnd_ledger_transactions where id = $1', [t]); await c.query('commit'); return t }
  await W(U.treas, 'public.biz_reallocate_payment($1,$2,$3::jsonb,$4::jsonb,$5)', [p1.payment_id, 'hx2', null, J([{ bill: marBill, amount: 300 }]), 'part of the advance was meant for March'])
  await legacy('hx1', p1.payment_id)
  const a2 = await accept()
  rec('A LEGACY REALLOCATION (released 400, no ledger posting) IS HISTORICAL, NOT A NEW FAILURE: check 25 reports it, the overall verdict is HISTORICAL and checks 30 and 40 allow for exactly 400', a2.overall === 'HISTORICAL' && a2.c25 === 'HISTORICAL' && a2.c30 === 'PASS' && a2.c40 === 'PASS', J(a2.rows.map((r) => r.seq + r.status)))
  const ev = await S(EVID)
  rec('THE EVIDENCE LISTS THE BATCH: the payment, the flat, the reason, a net movement of 400 and the exact missing posting (debit receivable, credit advance) under the idempotency key that the reconciliation will recognise', ev.length === 1 && Number(ev[0].net_movement) === 400 && Number(ev[0].posting_amount) === 400 && ev[0].batch_key === 'hx1' && /debit MAINT_RECEIVABLE, credit RESIDENT_ADVANCE/.test(ev[0].proposed_posting) && ev[0].idempotency_key === 'biz:realloc:hx1:' + p1.payment_id && /entered in error/.test(ev[0].reason), J(ev))
  // a second legacy batch in the other direction (allocate from the advance, net -300)
  await legacy('hx2', p1.payment_id)
  const a3 = await accept(); const ev2 = await S(EVID)
  rec('TWO LEGACY BATCHES IN OPPOSITE DIRECTIONS (net +400 and -300) NET TO 100 AND STILL RECONCILE AS HISTORICAL; both are listed with their own direction', a3.overall === 'HISTORICAL' && a3.c30 === 'PASS' && a3.c40 === 'PASS' && ev2.length === 2 && ev2.some((e) => Number(e.net_movement) === -300 && /debit RESIDENT_ADVANCE, credit MAINT_RECEIVABLE/.test(e.proposed_posting)), J(a3.rows.map((r) => r.seq + r.status)))
  // a NEW failure on top of the historical discrepancy must still FAIL
  await c.query('begin'); await c.query('set local session_replication_role = replica'); await c.query(`update public.biz_maint_bills set total = total + 7 where id = $1`, [febBill])
  const a4 = await accept(); await c.query('rollback')
  rec('A NEW INTEGRITY FAILURE IS NOT HIDDEN BY THE HISTORICAL ALLOWANCE: a bill changed by 7 outside the ledger makes the verdict FAIL', a4.overall === 'FAIL', J(a4.rows.map((r) => r.seq + r.status)))
  // an authorised correction posted under the documented key makes the batch no longer historical (nothing in the migration does this)
  const asUser = await W(U.admin1, `public.fnd_post_transaction($1, 'k-user', current_date, 'transfer', 'x', null, null, '[]'::jsonb)`, [A]).catch((e) => ({ err: e.code || e.message })); rec('A SIGNED-IN ADMINISTRATOR CANNOT POST THE CORRECTION THEMSELVES', asUser && /42501|permission/.test(J(asUser)), J(asUser))
  const t1 = await WO(U.admin1, `public.fnd_post_transaction($1, $2, current_date, 'transfer', 'Authorised correction of a historical reallocation', 'payment_reallocation', $3, $4::jsonb)`, [A, 'biz:realloc:hx1:' + p1.payment_id, p1.payment_id, J([{ account: 'MAINT_RECEIVABLE', side: 'debit', amount: 400, flat: FL[101] }, { account: 'RESIDENT_ADVANCE', side: 'credit', amount: 400, flat: FL[101] }])]).catch((e) => ({ err: e.message }))
  const a6 = await accept(); const ev3 = await S(EVID)
  rec('AN AUTHORISED CORRECTION UNDER THE DOCUMENTED KEY RETIRES THE BATCH: only the other batch remains historical', !t1.err && a6.overall === 'HISTORICAL' && a6.c30 === 'PASS' && ev3.length === 1 && ev3[0].batch_key === 'hx2', (t1.err || '') + J(a6.rows.map((r) => r.seq + r.status)))
  // the allowance is exact: a wrong correction (200 under the key of a batch of 300) leaves an unexplained difference of 100, which is a FAIL
  const bad = await WO(U.admin1, `public.fnd_post_transaction($1, $2, current_date, 'transfer', 'Wrong correction', 'payment_reallocation', $3, $4::jsonb)`, [A, 'biz:realloc:hx2:' + p1.payment_id, p1.payment_id, J([{ account: 'RESIDENT_ADVANCE', side: 'debit', amount: 200, flat: FL[101] }, { account: 'MAINT_RECEIVABLE', side: 'credit', amount: 200, flat: FL[101] }])]).then(() => null, (e) => e.message)
  const a5 = await accept()
  rec('THE ALLOWANCE IS EXACT: a correction of 200 under the key of a 300 batch leaves 100 unexplained, and that is a FAIL, not silently absorbed', !bad && a5.overall === 'FAIL' && (a5.c30 === 'FAIL' || a5.c40 === 'FAIL'), (bad || '') + J(a5.rows.map((r) => r.seq + r.status)))
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

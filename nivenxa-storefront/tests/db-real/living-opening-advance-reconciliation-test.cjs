/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// R49: OPENING ADVANCES in the strict acceptance reconciliation (check 40) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
// An apartment without earlier records moves to the new ledger on 1 Dec 2026 with approved opening advances (package 6u). Check 40 must count an advance
// exactly once, and only when its batch is APPROVED and POSTED; drafts, returned, approved-but-unposted and cancelled batches never count; a reversed opening
// stops counting on both sides; opening advances later used against bills, refunded or moved stay reconciled; another apartment is never affected; and every
// genuine difference (planted directly in the data, each in its own rolled-back transaction) still FAILS.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-opening-advance-reconciliation-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { a1: uid(1), a2: uid(2), tr: uid(3), b1: uid(4), b2: uid(5) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', C = 'c0000000-0000-4000-8000-00000000000c'
const FL = { 101: 'f1000000-0000-4000-8000-000000000101', 102: 'f1000000-0000-4000-8000-000000000102', 103: 'f1000000-0000-4000-8000-000000000103', 104: 'f1000000-0000-4000-8000-000000000104', 201: 'f2000000-0000-4000-8000-000000000201', 202: 'f2000000-0000-4000-8000-000000000202', 301: 'f3000000-0000-4000-8000-000000000301' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const RECON = fs.readFileSync(require('path').join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
// a second manager agrees where the apartment's rule asks for one (package 7d): part of the flow, not a bypass
const G = async (u, sql, p, by = U.a1) => { const r = await W(u, sql, p); return r && r.status === 'waiting' && r.request_id ? W(by, 'public.biz_decide_financial_request($1,true,$2)', [r.request_id, 'second person agrees']) : r }
const recon = async () => { const rows = (await c.query(RECON)).rows; const m = Object.fromEntries(rows.map((r) => [Number(r.seq), r])); return { overall: m[0].status, c40: m[40].status, c40d: m[40].detail, failing: rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | '), rows } }
const c40ok = async (label) => { const a = await recon(); rec('CHECK 40 PASSES: ' + label, a.c40 === 'PASS' && !a.failing, a.c40d + ' / ' + a.failing); return a }
// a fault planted directly in the data with the guards switched off, inside a transaction that is always rolled back
const planted = async (label, sql, expectFlats = null) => {
  await c.query('begin')
  try {
    await c.query('set local session_replication_role = replica'); await c.query(sql); await c.query('set local session_replication_role = origin')
    const a = await recon()
    rec('PLANTED FAULT FAILS: ' + label, a.c40 === 'FAIL' && a.overall === 'FAIL' && (expectFlats === null || a.c40d === 'flats_with_difference=' + expectFlats), a.c40 + ' ' + a.c40d + ' overall=' + a.overall)
  } finally { await c.query('rollback') }
}
const advOf = async (flat) => num((await S(`select -coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) a from public.fnd_ledger_entries e join public.fnd_ledger_accounts ac on ac.id = e.account_id where e.flat_id = $1 and ac.code = 'RESIDENT_ADVANCE'`, [flat]))[0].a)
const openingTxn = async (flat) => (await S(`select i.txn_id from public.biz_opening_items i where i.flat_id = $1 and i.kind = 'advance' and i.txn_id is not null`, [flat]))[0].txn_id
const fakeTxn = (key, extra = '') => `insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, source_type, currency_code, idempotency_key, payload_hash, posted_by${extra ? ', reverses_txn_id' : ''}) select apartment_id, period_id, '2026-12-02', '${extra ? 'reversal' : 'adjustment'}', 'test', currency_code, '${key}', 'x', posted_by${extra ? ', ' + extra : ''} from public.fnd_ledger_transactions where apartment_id = '${A}' limit 1 returning id`

// a batch for one apartment, every question answered; advances as given (flat number -> amount), bank and cash as given
const prepare = async (apt, by, adv, bank, cash) => {
  const bt = await W(by, `public.biz_opening_start($1,'2026-12-01')`, [apt])
  for (const i of await S(`select id, item_key, kind, flat_id from public.biz_opening_items where batch_id = $1 and decision = 'pending'`, [bt])) {
    const no = Object.keys(FL).find((k) => FL[k] === i.flat_id)
    const amt = i.kind === 'advance' ? adv[no] : i.item_key === 'bank:OPERATING' ? bank : i.item_key === 'cash:OPERATING' ? cash : null
    await W(by, 'public.biz_opening_confirm($1,$2,$3,$4)', [i.id, amt || null, !amt, 'synthetic evidence sheet, line ' + i.item_key])
  }
  return bt
}

;(async () => {
  console.log('== R49: opening advances in strict reconciliation check 40 (real PostgreSQL, local) ==')
  c = await createDb(BASE, 'sr_opening_adv')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.a1], [B, 'B', U.b1]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const no of ['101', '102', '103', '104', '201', '202']) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [FL[no], no < '200' ? A : B, no])
  for (const [u, ap, r] of [[U.a1, A, 'admin'], [U.a2, A, 'admin'], [U.tr, A, 'treasurer'], [U.b1, B, 'admin'], [U.b2, B, 'treasurer']]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,null)`, [u, ap, r])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.a1, A], [U.b1, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }

  const a0 = await recon(); rec('BASELINE: two empty apartments reconcile (overall PASS)', a0.overall === 'PASS', a0.failing)

  // ══ 1. Opening advances that are NOT approved and posted never count ══
  const BT = await prepare(A, U.tr, { 101: 3600, 102: 3600 }, 2400, 3600)
  await c40ok('a DRAFT batch holding advances of 3,600 for 101 and 102 adds nothing (no ledger, nothing expected)')
  await W(U.tr, 'public.biz_opening_submit($1)', [BT]); await c40ok('a SUBMITTED batch adds nothing')
  await W(U.a1, `public.biz_opening_decide($1,false,'return: please recheck flat 102',true)`, [BT]); await c40ok('a RETURNED (rejected) batch adds nothing')
  await W(U.tr, 'public.biz_opening_submit($1)', [BT]); await W(U.a1, `public.biz_opening_decide($1,true,'checked against the evidence sheet',true)`, [BT])
  rec('APPROVED by a different person (the preparer cannot approve)', (await S('select status from public.biz_opening_batches where id = $1', [BT]))[0].status === 'approved')
  await c40ok('an APPROVED but UNPOSTED batch adds nothing')
  await planted('an approved, unposted batch whose items are wrongly marked as posted to a transaction makes the expected side count them while the ledger has nothing', `update public.biz_opening_items set txn_id = gen_random_uuid() where batch_id = '${BT}' and kind = 'advance' and decision = 'confirmed'; update public.biz_opening_batches set status = 'posted', posted_at = now() where id = '${BT}'`, 2)

  // ══ 2. Posted: counted exactly once ══
  await W(U.tr, 'public.biz_opening_post($1,true)', [BT])
  const n0 = num((await S('select count(*) n from public.fnd_ledger_transactions where apartment_id = $1', [A]))[0].n)
  rec('POSTED: 101 and 102 each hold 3,600 of advance in the ledger; 103 and 104 hold none', await advOf(FL[101]) === 3600 && await advOf(FL[102]) === 3600 && await advOf(FL[103]) === 0 && await advOf(FL[104]) === 0)
  const a1 = await c40ok('the approved and posted opening advances (expected 3,600 + 3,600) equal the ledger')
  rec('...and the whole reconciliation is PASS for the apartment', a1.overall === 'PASS', a1.failing)
  const again = await W(U.tr, 'public.biz_opening_post($1,true)', [BT])
  rec('DUPLICATE POSTING: running the post again is a replay that posts nothing more', again.replayed === true && num((await S('select count(*) n from public.fnd_ledger_transactions where apartment_id = $1', [A]))[0].n) === n0)
  await c40ok('after the replayed post (still counted once)')
  rec('DUPLICATE BATCH: a second set of opening balances for the same apartment is refused', await code(U.a1, `public.biz_opening_start($1,'2026-12-01')`, [A]) === '23505')
  await planted('a DUPLICATED opening advance in the ledger (the 3,600 for 101 posted twice)', `with t as (${fakeTxn('r49-dup-ledger')}) insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, side, amount) select t.id, e.apartment_id, e.line_no, e.account_id, e.fund_id, e.flat_id, e.side, e.amount from t, public.fnd_ledger_entries e where e.txn_id = (select txn_id from public.biz_opening_items where flat_id = '${FL[101]}' and kind = 'advance')`, 1)
  await planted('a DUPLICATED opening advance item (a second confirmed, posted advance item for 101)', `insert into public.biz_opening_items (batch_id, apartment_id, item_key, kind, flat_id, label, basis, decision, amount, evidence, decided_by, decided_at, txn_id) select batch_id, apartment_id, item_key || ':dup', kind, flat_id, label, basis, decision, amount, evidence, decided_by, decided_at, txn_id from public.biz_opening_items where flat_id = '${FL[101]}' and kind = 'advance'`, 1)

  // ══ 3. Reversed opening entries ══
  const t101 = await openingTxn(FL[101])
  const rv = await err(() => c.query(fakeTxn('r49-rev-live', `'${t101}'`)))
  rec('REVERSAL: a posted opening balance cannot be reversed (it is corrected with a dated adjustment instead)', rv && rv.code === '55000', rv ? rv.code + ' ' + rv.message : 'inserted')
  await c.query('begin')
  try {
    await c.query('set local session_replication_role = replica')
    await c.query(`with t as (${fakeTxn('r49-rev-full', `'${t101}'`)}) insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, side, amount) select t.id, e.apartment_id, e.line_no, e.account_id, e.fund_id, e.flat_id, case e.side when 'debit' then 'credit' else 'debit' end, e.amount from t, public.fnd_ledger_entries e where e.txn_id = '${t101}'`)
    await c.query('set local session_replication_role = origin')
    const a = await recon(); rec('REVERSAL (forced past the guard): a fully reversed opening stops counting on BOTH sides, so check 40 still agrees', a.c40 === 'PASS', a.c40d)
  } finally { await c.query('rollback') }
  await planted('a "reversal" that names the opening but moves no advance (the expected side drops 3,600, the ledger keeps it)', `with t as (${fakeTxn('r49-rev-empty', `'${t101}'`)}) insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, side, amount) select t.id, '${A}', n, (select id from public.fnd_ledger_accounts where apartment_id = '${A}' and code = 'CASH'), (select id from public.fnd_funds where apartment_id = '${A}' and code = 'OPERATING'), case n when 1 then 'debit' else 'credit' end, 5 from t, generate_series(1, 2) n`, 1)

  // ══ 4. The four faults of the 15 Dec rehearsal (kept) ══
  await planted('opening item amount differs from the ledger (3,600 -> 3,500)', `update public.biz_opening_items set amount = 3500 where flat_id = '${FL[101]}' and kind = 'advance'`, 1)
  await planted('batch not posted but the ledger holds the advances', `update public.biz_opening_batches set status = 'approved', posted_by = null, posted_at = null where id = '${BT}'`, 2)
  await planted('a stray advance credit of 100 for flat 101 (a balanced transaction)', `with t as (${fakeTxn('r49-stray')}) insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, side, amount) select t.id, '${A}', n, a.id, (select id from public.fnd_funds where apartment_id = '${A}' and code = 'OPERATING'), case when n = 1 then '${FL[101]}'::uuid end, case when n = 1 then 'credit' else 'debit' end, 100 from t, generate_series(1, 2) n join lateral (select id from public.fnd_ledger_accounts where apartment_id = '${A}' and code = case when n = 1 then 'RESIDENT_ADVANCE' else 'CASH' end) a on true`, 1)
  await planted('the advance moved to the wrong flat in the opening item (101 -> 103)', `update public.biz_opening_items set flat_id = '${FL[103]}' where flat_id = '${FL[101]}' and kind = 'advance'`, 2)

  // ══ 5. Apartment isolation ══
  const BB = await prepare(B, U.b2, { 201: 500 }, 1000, null)
  await W(U.b2, `public.biz_opening_withdraw($1,'started again with the corrected register',true)`, [BB])
  await c40ok('apartment B\'s CANCELLED batch with an advance of 500 adds nothing')
  const BB2 = await prepare(B, U.b2, { 201: 700 }, 1000, null)
  rec('B: the submitter cannot approve its own opening balances', (await W(U.b2, 'public.biz_opening_submit($1)', [BB2])) && await code(U.b2, `public.biz_opening_decide($1,true,'checked against the register',true)`, [BB2]) !== null)
  await W(U.b1, `public.biz_opening_decide($1,true,'checked against the register',true)`, [BB2]); await W(U.b2, 'public.biz_opening_post($1,true)', [BB2])
  await c40ok('A and B each posted their own opening advances (A 7,200, B 700); each is counted only for its own flats')
  await planted('a stray advance in apartment B (only B\'s flat differs; none of A\'s)', `with t as (insert into public.fnd_ledger_transactions (apartment_id, period_id, txn_date, kind, source_type, currency_code, idempotency_key, payload_hash, posted_by) select apartment_id, period_id, '2026-12-02', 'adjustment', 'test', currency_code, 'r49-b', 'x', posted_by from public.fnd_ledger_transactions where apartment_id = '${B}' limit 1 returning id) insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, side, amount) select t.id, '${B}', n, a.id, (select id from public.fnd_funds where apartment_id = '${B}' and code = 'OPERATING'), case when n = 1 then '${FL[202]}'::uuid end, case when n = 1 then 'credit' else 'debit' end, 40 from t, generate_series(1, 2) n join lateral (select id from public.fnd_ledger_accounts where apartment_id = '${B}' and code = case when n = 1 then 'RESIDENT_ADVANCE' else 'CASH' end) a on true`, 1)

  // ══ 6. Opening advances used afterwards ══
  // package 7k: nothing but opening balances posts until the apartment's administrator activates it through the genuine workflow (stored reconciliation, its own checks)
  if (manifest.ordered().some((p) => p.key === '7k')) {
    rec('ACTIVATION (7k): ordinary work is refused until A is activated', await code(U.tr, 'public.biz_create_period($1,$2)', [A, '2026-12-01']) === '55000')
    const act = await W(U.a1, `public.biz_activate_apartment($1,'opening advances reconciled; checks for A pass',true)`, [A]); rec('ACTIVATION (7k): A is activated by its administrator; shared integrity PASS', act.shared_integrity === 'PASS' && act.apartment_result === 'READY', J(act))
  }
  const p = await W(U.tr, 'public.biz_create_period($1,$2)', [A, '2026-12-01']); await W(U.tr, `public.biz_set_period_charge($1,'General maintenance','equal',4000,'{}')`, [p]); await W(U.tr, 'public.biz_calculate_period($1)', [p]); await W(U.tr, 'public.biz_publish_period($1,$2)', [p, 'r49-dec'])
  if (await advOf(FL[101]) === 3600) await W(U.tr, 'public.biz_apply_advance($1,$2,$3,$4,$5)', [A, 'r49-ap101', '2026-12-03', FL[101], 1000])
  if (await advOf(FL[102]) === 3600) await W(U.tr, 'public.biz_apply_advance($1,$2,$3,$4,$5)', [A, 'r49-ap102', '2026-12-03', FL[102], 1000])
  rec('APPLIED TO BILLS: 1,000 of each opening advance paid the December bill (2,600 left each)', await advOf(FL[101]) === 2600 && await advOf(FL[102]) === 2600, J([await advOf(FL[101]), await advOf(FL[102])]))
  await c40ok('opening advances applied to the December bills')
  await G(U.tr, `public.biz_refund_advance($1,'r49-rf','2026-12-05',$2,100,'BANK')`, [A, FL[102]]); rec('REFUNDED: 100 of 102\'s opening advance', await advOf(FL[102]) === 2500); await c40ok('100 of an opening advance refunded')
  const tx = await W(U.tr, `public.biz_transfer_advance($1,'r49-xf',null,$2,$3,500,'Owner moved to the other flat','written','Letter of 6 Dec')`, [A, FL[101], FL[103]])
  if (tx.status === 'waiting') await W(U.a1, `public.biz_decide_advance_transfer($1,true,'checked the letter')`, [tx.transfer_id])
  rec('MOVED: 500 of 101\'s opening advance moved to 103', await advOf(FL[101]) === 2100 && await advOf(FL[103]) === 500, J([await advOf(FL[101]), await advOf(FL[103])])); await c40ok('500 of an opening advance moved to another flat')
  const py = await W(U.tr, `public.biz_record_resident_payment_v2($1,'r49-p104','2026-12-07',$2,1300,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null)`, [A, FL[104]])
  await c40ok('flat 104 (no opening advance) overpays its bill by 300 (a new advance next to the opening ones)')
  await G(U.tr, `public.biz_reverse_resident_payment($1,'r49-rv','bounced cheque','2026-12-08')`, [py.payment_id]); await c40ok('...and that payment is reversed')
  await G(U.tr, `public.biz_post_adjustment($1,$2,'credit',50,'a billing error corrected for flat 101','r49-adj')`, [p, FL[101]]); await c40ok('a credit adjustment on a bill partly paid from an opening advance')
  const a2 = await recon(); rec('AFTER ALL OF IT the whole reconciliation is PASS', a2.overall === 'PASS', a2.failing)
  await planted('after use, the opening advance item of 101 overstated by 1 (a genuine difference still fails)', `update public.biz_opening_items set amount = amount + 1 where flat_id = '${FL[101]}' and kind = 'advance'`, 1)

  // ══ 7. Missing evidence is NOT READY, not PASS and not FAIL ══
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'C','x','x','JC',$2)`, [C, U.a1]); await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'301',1000)`, [FL[301], C])
  const a3 = await recon(); rec('MISSING SETTINGS: an apartment without regional settings makes the result NOT READY, and check 40 still passes', a3.overall === 'NOT READY' && a3.c40 === 'PASS' && !a3.failing, a3.overall + ' ' + a3.failing)

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ suite: 'living-opening-advance-reconciliation', at: new Date().toISOString(), passed: results.length - fails, failed: fails, results }, null, 1))
  await c.end(); process.exit(fails ? 1 : 0)
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c.end() } catch { /* ignore */ } process.exit(2) })

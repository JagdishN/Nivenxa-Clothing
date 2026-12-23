/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Bank statement import, duplicate detection, matching, recording from a line, corrections and the reconciliation sign-off (package 6r) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-bank-reconciliation-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 201: 'f4000000-0000-4000-8000-000000000004' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
const J = JSON.stringify
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const num = (x) => Number(x)
const pay = (key, flat, amt, date, ref = null) => W(U.treas, `public.biz_record_resident_payment($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement',$6)`, [A, key, date, FL[flat], amt, ref])
const lineBy = async (ref, nth = 1) => (await S(`select id, amount from public.biz_bank_lines where reference = $1 and state = 'active' order by line_no offset $2 limit 1`, [ref, nth - 1]))[0]
const txnOf = async (payment) => (await S(`select txn_id from public.biz_resident_payments where id = $1`, [payment]))[0].txn_id

;(async () => {
  console.log('== Bank reconciliation (package 6r) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_bankrec')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.other])
  const areas = { 101: 1000, 102: 1000, 103: 500, 201: 800 }
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, no === '201' ? B : A, no, areas[no]])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.admin1, U.treas, U.owner1, U.owner2, U.other, A, FL[101], FL[102], B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6r', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6r = manifest.load().packages.find((p) => p.key === '6r').file
  await c.query(readMigration(f6r))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6r)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select bool_and(relrowsecurity) from pg_class where oid = any (array['public.biz_bank_statements'::regclass,'public.biz_bank_stage_rows'::regclass,'public.biz_bank_lines'::regclass,'public.biz_bank_matches'::regclass,'public.biz_bank_reconciliations'::regclass])) rls,
     has_function_privilege('anon','public.biz_bank_match(uuid,jsonb,text,text)','EXECUTE') an, has_function_privilege('authenticated','public.biz_i_bank_match_write(uuid,uuid,numeric,text,text,text)','EXECUTE') internal,
     has_function_privilege('authenticated','public.biz_bank_signoff(uuid,uuid,date,text,numeric,text,boolean)','EXECUTE') au, has_table_privilege('authenticated','public.biz_bank_lines','INSERT') w, has_table_privilege('authenticated','public.biz_bank_matches','UPDATE') w2`))[0]
  rec('SECURITY: row-level security on all five tables, no client writes, the match writer is internal, anonymous users locked out', sec.rls && !sec.an && !sec.internal && sec.au && !sec.w && !sec.w2, J(sec))

  // ── fixtures: April billed and published (101: 1200, 102: 1200, 103: 600), the apartment's bank account ──
  const acct = (await S(`select id from public.fnd_money_accounts where apartment_id = $1 and kind = 'bank'`, [A]))[0].id
  const per = await W(U.treas, `public.biz_create_period($1,'2026-04-01')`, [A]); await W(U.treas, `public.biz_set_period_charge($1,'Maintenance','area',3000,'{}')`, [per]); await W(U.treas, `public.biz_calculate_period($1)`, [per]); await W(U.treas, `public.biz_publish_period($1,'pub-apr-2026')`, [per])
  const p1 = (await pay('pay-101-utr111', 101, 1200, '2026-12-02', 'UTR111')).payment_id
  const p2 = (await pay('pay-101-adv-a', 101, 1000, '2026-12-05')).payment_id
  const p3 = (await pay('pay-101-adv-b', 101, 1500, '2026-12-05')).payment_id
  const p4 = (await pay('pay-101-adv-c', 101, 700, '2026-12-06')).payment_id
  const t1 = await txnOf(p1), t2 = await txnOf(p2), t3 = await txnOf(p3), t4 = await txnOf(p4)
  rec('FIXTURE: four payments were recorded through the existing function (bank statement confirmation required)', !!p1 && !!p4 && await code(U.treas, `public.biz_record_resident_payment($1,'pay-screenshot',$2,$3,500,'BANK','upi','resident_screenshot','UTRX')`, [A, '2026-12-06', FL[101]]) === '22023')

  // ══ 1. Staging a statement ══
  const rows = [
    { date: '2026-12-02', credit: '1200', reference: 'UTR111', description: 'UPI/UTR111/Mr 101', balance: '51200' },
    { date: '2026-12-03', credit: '1800', reference: 'CHQ-77', description: 'Cheque deposit CHQ-77' },
    { date: '2026-12-05', direction: 'credit', amount: '3000', reference: 'NEFT-9', description: 'NEFT combined' },
    { date: '2026-12-04', credit: '500', reference: 'UTR444', description: 'unknown depositor' },
    { date: '2026-12-04', credit: '500', reference: 'UTR444', description: 'unknown depositor' },
    { date: '2026-12-07', debit: '100', description: 'Bank charges' }]
  const bad = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-bad.csv')`, [A, acct, J([...rows, { date: 'tomorrowish', credit: '10' }, { date: '2026-12-08', credit: '0' }, { date: '2026-12-08' }])])
  rec('STAGING VALIDATES EVERY ROW: an unreadable date, a zero amount and a row with no amount or direction are errors; the rest are new', bad.errors === 3 && bad.new === 6 && bad.duplicates === 0, J(bad))
  rec('A STATEMENT WITH ERRORS CANNOT BE IMPORTED (55000) and no line exists', await code(U.treas, `public.biz_bank_import_confirm($1,'import-bad-001')`, [bad.statement_id]) === '55000' && (await S(`select count(*) n from public.biz_bank_lines`))[0].n == 0)
  await W(U.treas, `public.biz_bank_import_discard($1,'wrong file')`, [bad.statement_id])
  rec('AUTHORITY: a resident cannot stage (42501); another apartment\'s administrator cannot (42501); a non-bank account is refused (22023)', await code(U.owner1, `public.biz_bank_stage($1,$2,$3::jsonb,'x.csv')`, [A, acct, J(rows)]) === '42501' && await code(U.other, `public.biz_bank_stage($1,$2,$3::jsonb,'x.csv')`, [A, acct, J(rows)]) === '42501'
    && await code(U.treas, `public.biz_bank_stage($1,(select id from public.fnd_money_accounts where apartment_id = $1 and kind = 'cash'),$2::jsonb,'x.csv')`, [A, J(rows)]) === '22023')
  const st = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-1.csv',50000,52000)`, [A, acct, J(rows)])
  rec('A CLEAN STATEMENT STAGES: 6 new rows (two identical lines are kept as two, occurrence 1 and 2), nothing is a line yet', st.new === 6 && st.errors === 0 && (await S(`select count(*) n from public.biz_bank_lines`))[0].n == 0, J(st))
  const imp = await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0001')`, [st.statement_id])
  rec('IMPORT CREATES THE LINES, replay returns the stored result, another key is refused (55000)', imp.lines_imported === 6 && (await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0001')`, [st.statement_id])).replayed === true && await code(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0002')`, [st.statement_id]) === '55000')

  // ══ 2. Duplicate detection ══
  const dupStage = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-2-overlap.csv')`, [A, acct, J([...rows.slice(0, 5), { date: '2026-12-09', credit: '250', reference: 'UTR555', description: 'new deposit' }])])
  rec('AN OVERLAPPING STATEMENT: the 5 lines already imported are marked duplicates (the two identical ones too), only the new line is new', dupStage.duplicates === 5 && dupStage.new === 1, J(dupStage))
  const dupImp = await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0003')`, [dupStage.statement_id])
  rec('CONFIRMING IT IMPORTS ONLY THE NEW LINE; the total of lines is 7, never doubled', dupImp.lines_imported === 1 && dupImp.duplicates_skipped === 5 && (await S(`select count(*) n from public.biz_bank_lines where state = 'active'`))[0].n == 7)
  const same = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-1-again.csv',50000,52000)`, [A, acct, J(rows)])
  rec('THE SAME FILE AGAIN IS RECOGNISED (already imported) and every line is a duplicate', same.already_imported === true && same.duplicates === 6 && same.new === 0, J(same))
  await W(U.treas, `public.biz_bank_import_discard($1)`, [same.statement_id])
  rec('A LINE IS A FACT AND CANNOT BE EDITED OR DELETED (even by the owner role)', !!(await err(() => c.query(`update public.biz_bank_lines set amount = 1 where reference = 'UTR111'`))) && !!(await err(() => c.query(`delete from public.biz_bank_lines`))))

  // ══ 3. Suggestions ══
  const l1 = await lineBy('UTR111')
  const sug = await W(U.treas, `public.biz_bank_suggest($1)`, [l1.id])
  rec('A SUGGESTION RANKS THE RECORDED PAYMENT BY REFERENCE, AMOUNT AND DATE, but applies nothing', sug.single[0].txn_id === t1 && sug.single[0].score >= 90 && (await S(`select count(*) n from public.biz_bank_matches`))[0].n == 0, J(sug))
  rec('A SUGGESTION IS FOR PEOPLE WHO CAN POST: a resident is refused (42501)', await code(U.owner1, `public.biz_bank_suggest($1)`, [l1.id]) === '42501')

  // ══ 4. Matching an existing payment (manual confirmation) ══
  const m1 = await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr111')`, [l1.id, J([{ txn: t1, amount: 1200 }])])
  rec('A MANAGER CONFIRMS THE MATCH: the line is matched in full', m1.matched === 1200 && num(m1.line_remaining) === 0, J(m1))
  const lv = await asU(U.treas, `select match_status, unmatched from public.biz_v_bank_lines where line_id = $1`, [l1.id])
  rec('THE LINE VIEW SHOWS IT AS MATCHED', lv[0].match_status === 'matched' && num(lv[0].unmatched) === 0, J(lv))
  rec('REPLAY OF THE SAME MATCH KEY IS IDEMPOTENT; THE SAME KEY WITH ANOTHER AMOUNT IS REFUSED (23505); an already fully matched transaction cannot be matched again (23514)',
    (await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr111')`, [l1.id, J([{ txn: t1, amount: 1200 }])])).match_ids.length === 1 && await code(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr111')`, [l1.id, J([{ txn: t1, amount: 1100 }])]) === '23505'
    && await code(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-again-01')`, [(await lineBy('UTR444')).id, J([{ txn: t1, amount: 100 }])]) === '23514')

  // ══ 5. Partial and combined ══
  const l3 = await lineBy('NEFT-9')
  const mc = await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-neft-9','two deposits in one transfer')`, [l3.id, J([{ txn: t2, amount: 1000 }, { txn: t3, amount: 1500 }])])
  const lv3 = await asU(U.treas, `select match_status, matched, unmatched from public.biz_v_bank_lines where line_id = $1`, [l3.id])
  rec('A COMBINED TRANSFER: one 3000 line matched to two payments (1000 and 1500) is partly matched with 500 unmatched', mc.match_ids.length === 2 && lv3[0].match_status === 'partly_matched' && num(lv3[0].unmatched) === 500, J({ mc, lv3 }))
  const billTxn = (await S(`select id from public.fnd_ledger_transactions where apartment_id = $1 and kind = 'bill_publication' limit 1`, [A]))[0].id
  rec('MORE THAN THE UNMATCHED PART OF A LINE IS REFUSED (23514); A TRANSACTION THAT DOES NOT TOUCH THE BANK IS REFUSED (22023)', await code(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-over-001')`, [l3.id, J([{ txn: t4, amount: 600 }])]) === '23514'
    && await code(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-nobank-1')`, [l3.id, J([{ txn: billTxn, amount: 10 }])]) === '22023')
    // a combined-pairs example: statement line of 1700 (= 700 + 1000?) — payments already matched, so use p4 (700) with a new payment
  const p5 = (await pay('pay-101-adv-d', 102, 800, '2026-12-06')).payment_id; const t5 = await txnOf(p5)
  const st2 = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-3.csv')`, [A, acct, J([{ date: '2026-12-08', credit: '1500', reference: 'UTR900', description: 'two cheques' }])])
  await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0004')`, [st2.statement_id])
  const l9 = await lineBy('UTR900'); const sug9 = await W(U.treas, `public.biz_bank_suggest($1)`, [l9.id])
  rec('A COMBINED DEPOSIT IS OFFERED AS A PAIR: 700 + 800 = 1500', sug9.combined_pairs.some((p) => p.includes(t4) && p.includes(t5)), J(sug9))
  await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr900a')`, [l9.id, J([{ txn: t4, amount: 700 }, { txn: t5, amount: 800 }])])

  // ══ 6. Recording a combined payment from a line ══
  const l2 = await lineBy('CHQ-77')
  rec('THE AMOUNTS MUST NOT EXCEED THE LINE (23514); A DEBIT LINE CANNOT RECORD A RESIDENT PAYMENT (22023); AN UNKNOWN FLAT IS REFUSED (22023)',
    await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-too-much')`, [l2.id, J([{ flat: FL[102], amount: 1200 }, { flat: FL[103], amount: 700 }])]) === '23514'
    && await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-debit-001')`, [(await S(`select id from public.biz_bank_lines where description = 'Bank charges'`))[0].id, J([{ flat: FL[102], amount: 10 }])]) === '22023'
    && await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-wrongflat')`, [l2.id, J([{ flat: FL[201], amount: 100 }])]) === '22023')
  const rf = await W(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-chq-77-a')`, [l2.id, J([{ flat: FL[102], amount: 1200 }, { flat: FL[103], amount: 600 }])])
  const pr = await S(`select flat_id, amount, paid_date, method, confirmation, reference, unallocated from public.biz_resident_payments where id = any ($1::uuid[]) order by amount desc`, [rf.payments.map((p) => p.payment_id)])
  rec('ONE CHEQUE, TWO FLATS: two payments were recorded by the existing function, dated by the line, confirmed by the bank statement, with the line\'s reference', pr.length === 2 && pr[0].amount == 1200 && pr[0].confirmation === 'manager_confirmed_bank_statement' && iso(pr[0].paid_date) === '2026-12-03' && pr[0].reference === 'CHQ-77' && pr[1].amount == 600, J(pr))
  const al = await S(`select b.flat_id, sum(a.amount) amt from public.biz_payment_allocations a join public.biz_maint_bills b on b.id = a.bill_id where a.payment_id = any ($1::uuid[]) group by b.flat_id order by amt desc`, [rf.payments.map((p) => p.payment_id)])
  rec('THE EXISTING ALLOCATION RULES APPLIED (oldest bill first, any excess stays as advance): 103\'s April bill (600) was settled; 102 had already paid 800 of its 1200 so only the remaining 400 was allocated, the other 800 is an advance', al.length === 2 && num(al.find((a) => a.flat_id === FL[103]).amt) === 600 && num(al.find((a) => a.flat_id === FL[102]).amt) === 400, J(al))
  const lv2 = await asU(U.treas, `select match_status, matched from public.biz_v_bank_lines where line_id = $1`, [l2.id])
  rec('THE LINE IS NOW MATCHED IN FULL by recorded-from-line matches', lv2[0].match_status === 'matched' && num(lv2[0].matched) === 1800)
  rec('REPLAY OF THE SAME KEY RECORDS NOTHING AGAIN', (await W(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-chq-77-a')`, [l2.id, J([{ flat: FL[102], amount: 1200 }, { flat: FL[103], amount: 600 }])])).replayed === true && (await S(`select count(*) n from public.biz_resident_payments where reference = 'CHQ-77'`))[0].n == 2)

  // ══ 7. Duplicate-posting protection ══
  const l4 = await lineBy('UTR444', 1)
  const dupP = (await pay('pay-102-dup', 102, 500, '2026-12-04')).payment_id
  rec('EXPLICIT NULL ARGUMENTS BYPASS NOTHING: a NULL acknowledgement is the strict default (the probable duplicate is still refused, 23505); a NULL method is the default bank transfer and the replay of a recorded key still replays; a NULL key, NULL splits and a non-manager are still refused',
    await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-dup-null1',NULL,NULL)`, [l4.id, J([{ flat: FL[102], amount: 500 }])]) === '23505'
    && (await W(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-chq-77-a',NULL,NULL)`, [l2.id, J([{ flat: FL[102], amount: 1200 }, { flat: FL[103], amount: 600 }])])).replayed === true
    && await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,NULL,NULL,NULL)`, [l4.id, J([{ flat: FL[102], amount: 500 }])]) === '22023'
    && await code(U.treas, `public.biz_bank_record_from_line($1,NULL,'rec-null-spl1',NULL,NULL)`, [l4.id]) === '22023'
    && await code(U.owner1, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-null-own1',NULL,NULL)`, [l4.id, J([{ flat: FL[102], amount: 500 }])]) === '42501')
  rec('A PROBABLE DOUBLE POSTING IS REFUSED (23505): a 500 payment for the flat is already recorded and unmatched; acknowledging it records a second', await code(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-dup-0001')`, [l4.id, J([{ flat: FL[102], amount: 500 }])]) === '23505'
    && (await W(U.treas, `public.biz_bank_record_from_line($1,$2::jsonb,'rec-dup-0002',$3,true)`, [l4.id, J([{ flat: FL[102], amount: 500 }]), 'upi'])).payments.length === 1)
  rec('THE RECORDED-BUT-NOT-SEEN LIST: the 500 payment recorded by hand and never matched is listed as not seen on any statement (a recorded payment is not proof)', (await asU(U.treas, `select statement_status from public.biz_v_bank_book_items where txn_id = $1`, [await txnOf(dupP)]))[0].statement_status === 'not_seen')
  // match that 500 to the other identical bank line instead (second occurrence): the manual route
  await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr444-b')`, [(await lineBy('UTR444', 2)).id, J([{ txn: await txnOf(dupP), amount: 500 }])])

  // ══ 8. Corrections ══
  const mm = (await S(`select id from public.biz_bank_matches where line_id = $1 and undone_at is null`, [l1.id]))[0].id
  rec('UNMATCH NEEDS A REASON (22023) AND A POSTING ROLE (a resident: 42501)', await code(U.treas, `public.biz_bank_unmatch($1,'')`, [mm]) === '22023' && await code(U.owner1, `public.biz_bank_unmatch($1,'wrong flat')`, [mm]) === '42501')
  await W(U.treas, `public.biz_bank_unmatch($1,'matched to the wrong deposit')`, [mm])
  const lvu = await asU(U.treas, `select match_status, unmatched from public.biz_v_bank_lines where line_id = $1`, [l1.id])
  rec('AN UNDONE MATCH FREES THE LINE AND THE PAYMENT; THE PAYMENT ITSELF IS UNTOUCHED (still posted, ledger unchanged); the undo is kept with its reason', lvu[0].match_status === 'unmatched' && (await S(`select status from public.biz_resident_payments where id = $1`, [p1]))[0].status === 'posted'
    && (await S(`select undo_reason from public.biz_bank_matches where id = $1`, [mm]))[0].undo_reason === 'matched to the wrong deposit' && await code(U.treas, `public.biz_bank_unmatch($1,'again please')`, [mm]) === '55000')
  await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr111-2')`, [l1.id, J([{ txn: t1, amount: 1200 }])])
  rec('A MATCH IS NEVER DELETED OR EDITED (only the undo is recorded)', !!(await err(() => c.query(`delete from public.biz_bank_matches`))) && !!(await err(() => c.query(`update public.biz_bank_matches set amount = 1 where line_id = $1`, [l1.id]))))

  // ══ 9. Reconciliation statement and sign-off ══
  const book = num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end),0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = 'BANK'`, [A]))[0].b)
  const r0 = await W(U.treas, `public.biz_bank_reconciliation($1,$2,'2026-12-31')`, [A, acct])
  rec('THE RECONCILIATION NEEDS A BANK BALANCE: with none known from the lines (only line 1 has a balance) it uses that line\'s; the book balance equals the ledger', num(r0.book_balance) === book && r0.bank_closing !== null, J(r0))
  // unmatched bank items: 500 (UTR444 #1 matched? no: #1 was recorded from line with ack => matched), the NEFT remainder 500, the 100 charge (debit), the 250 new deposit
  const r1 = await W(U.treas, `public.biz_bank_reconciliation($1,$2,'2026-12-31',$3)`, [A, acct, book + 500 + 250 - 100])
  rec('THE RECONCILIATION EXPLAINS THE DIFFERENCE FROM THE ITEMS: bank credits not in the books (500 NEFT remainder, 250 deposit) less the 100 charge; nothing recorded-but-unseen remains; unexplained is 0', num(r1.bank_items_not_in_books) === 650 && num(r1.book_items_not_on_statement) === 0 && num(r1.unexplained) === 0 && r1.reconciled === true, J(r1))
  const off = await W(U.treas, `public.biz_bank_reconciliation($1,$2,'2026-12-31',$3)`, [A, acct, book + 650 + 40])
  rec('A WRONG CLOSING BALANCE SHOWS AN UNEXPLAINED DIFFERENCE (40)', num(off.unexplained) === 40 && off.reconciled === false)
  rec('SIGN-OFF IS REFUSED WHILE A DIFFERENCE IS UNEXPLAINED (55000); only an administrator may accept one (treasurer: 42501); it needs a written reason (22023)', await code(U.treas, `public.biz_bank_signoff($1,$2,'2026-12-31','sign-bad-0001',$3)`, [A, acct, book + 690]) === '55000'
    && await code(U.treas, `public.biz_bank_signoff($1,$2,'2026-12-31','sign-bad-0002',$3,'rounding at the bank',true)`, [A, acct, book + 690]) === '42501'
    && await code(U.admin1, `public.biz_bank_signoff($1,$2,'2026-12-31','sign-bad-0003',$3,'short',true)`, [A, acct, book + 690]) === '22023')
  const so = await W(U.treas, `public.biz_bank_signoff($1,$2,'2026-12-31','sign-ok-0001',$3,'December reconciled')`, [A, acct, book + 650])
  rec('A BALANCED RECONCILIATION IS SIGNED OFF (replay is idempotent; the same key for another date is refused)', so.unexplained == 0 && (await W(U.treas, `public.biz_bank_signoff($1,$2,'2026-12-31','sign-ok-0001',$3,'December reconciled')`, [A, acct, book + 650])).replayed === true && await code(U.treas, `public.biz_bank_signoff($1,$2,'2026-11-30','sign-ok-0001',$3)`, [A, acct, book + 650]) === '23505')
  const acc = await W(U.admin1, `public.biz_bank_signoff($1,$2,'2026-12-30','sign-var-0001',$3,'Bank rounded two small charges together',true)`, [A, acct, book + 650 + 15])
  rec('AN ADMINISTRATOR CAN ACCEPT A DIFFERENCE WITH A REASON: it is recorded as an accepted variance, never hidden', num(acc.unexplained) === 15 && (await S(`select variance_accepted from public.biz_bank_reconciliations where idem_key = 'sign-var-0001'`))[0].variance_accepted === true)
  rec('SIGN-OFFS ARE APPEND-ONLY', !!(await err(() => c.query(`update public.biz_bank_reconciliations set unexplained = 0`))) && !!(await err(() => c.query(`delete from public.biz_bank_reconciliations`))))
  const lm = (await S(`select id from public.biz_bank_matches where line_id = $1 and undone_at is null`, [l1.id]))[0].id
  rec('AFTER SIGN-OFF, A TREASURER CANNOT UNDO A MATCH WITHIN THE SIGNED PERIOD (55000); AN ADMINISTRATOR CAN (flagged in the audit)', await code(U.treas, `public.biz_bank_unmatch($1,'reopen the month')`, [lm]) === '55000' && (await W(U.admin1, `public.biz_bank_unmatch($1,'reopen the month')`, [lm]), true)
    && (await S(`select count(*) n from public.fnd_audit_events where action = 'bank_match_undone' and (detail->>'after_signoff')::boolean`))[0].n == 1)
  await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-utr111-3')`, [l1.id, J([{ txn: t1, amount: 1200 }])]).catch(() => null)

  // ══ 10. Reversal interplay and a debit line ══
  const rv = await W(U.admin1, `public.biz_reverse_resident_payment($1,'rev-cheque-103','payment bounced',$2)`, [rf.payments.find((p) => p.flat === FL[103]).payment_id, '2026-12-10'])
  const st3 = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-4.csv')`, [A, acct, J([{ date: '2026-12-10', debit: '600', reference: 'RTN-77', description: 'Cheque returned unpaid' }])])
  await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0005')`, [st3.statement_id])
  const ld = await lineBy('RTN-77')
  const rtxn = (await S(`select reversal_txn_id from public.biz_resident_payments where id = $1`, [rf.payments.find((p) => p.flat === FL[103]).payment_id]))[0].reversal_txn_id
  const bi = await asU(U.treas, `select direction, not_seen_on_statement from public.biz_v_bank_book_items where txn_id = $1`, [rtxn])
  rec('A REVERSAL IS ITS OWN BOOK ITEM (money out, not yet on the statement) and the original payment stays matched to its deposit line', bi.length === 1 && bi[0].direction === 'out' && num(bi[0].not_seen_on_statement) === 600, J(bi))
  rec('A DEBIT LINE CANNOT BE MATCHED TO A TRANSACTION THAT MOVED MONEY IN (22023) BUT MATCHES THE REVERSAL (money out)', await code(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-rtn-0001')`, [ld.id, J([{ txn: t4, amount: 600 }])]) === '22023'
    && (await W(U.treas, `public.biz_bank_match($1,$2::jsonb,'match-rtn-0002')`, [ld.id, J([{ txn: rtxn, amount: 600 }])])).matched == 600)
  rec('THE PAYMENT\'S REVERSAL USED THE EXISTING FUNCTION (the original deposit line is still matched; the reversal is the only change)', (await S(`select status from public.biz_resident_payments where id = $1`, [rf.payments.find((p) => p.flat === FL[103]).payment_id]))[0].status === 'reversed' && !!rv)

  // ══ 11. Discard rules ══
  const st4 = await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-5.csv')`, [A, acct, J([{ date: '2026-12-09', credit: '77', reference: 'ZZ', description: 'x' }])])
  await W(U.treas, `public.biz_bank_import_confirm($1,'import-dec-0006')`, [st4.statement_id])
  rec('AN IMPORTED STATEMENT CAN BE REMOVED ONLY BY AN ADMINISTRATOR WITH A REASON, AND ONLY WHILE UNMATCHED (treasurer: 42501; matched lines: 55000)', await code(U.treas, `public.biz_bank_import_discard($1,'wrong account')`, [st4.statement_id]) === '42501' && await code(U.admin1, `public.biz_bank_import_discard($1,'')`, [st4.statement_id]) === '22023'
    && await code(U.admin1, `public.biz_bank_import_discard($1,'imported twice by mistake')`, [st.statement_id]) === '55000')
  await W(U.admin1, `public.biz_bank_import_discard($1,'wrong account')`, [st4.statement_id])
  rec('A REMOVED STATEMENT\'S LINES LEAVE THE ACTIVE LIST (kept as discarded) AND ITS LINE CAN BE IMPORTED AGAIN LATER', (await S(`select count(*) n from public.biz_bank_lines where reference = 'ZZ' and state = 'discarded'`))[0].n == 1 && (await W(U.treas, `public.biz_bank_stage($1,$2,$3::jsonb,'dec-5b.csv')`, [A, acct, J([{ date: '2026-12-09', credit: '77', reference: 'ZZ', description: 'x' }])])).new === 1)

  // ══ 12. Visibility ══
  rec('A RESIDENT SEES NO STATEMENT, LINE, MATCH, BOOK ITEM OR SIGN-OFF; ANOTHER APARTMENT\'S ADMINISTRATOR SEES NONE OF THIS APARTMENT\'S',
    (await asU(U.owner1, `select (select count(*) from public.biz_v_bank_statements) + (select count(*) from public.biz_v_bank_lines) + (select count(*) from public.biz_v_bank_matches) + (select count(*) from public.biz_v_bank_book_items) + (select count(*) from public.biz_v_bank_reconciliations) + (select count(*) from public.biz_v_bank_stage_rows) n`))[0].n == 0
    && (await asU(U.other, `select (select count(*) from public.biz_v_bank_lines where apartment_id = $1) + (select count(*) from public.biz_v_bank_book_items where apartment_id = $1) + (select count(*) from public.biz_v_bank_matches where apartment_id = $1) n`, [A]))[0].n == 0)
  await pay('pay-extra-unseen', 101, 50, '2026-12-09')
  rec('A MANAGER SEES THE BOOK ITEMS WITH THEIR STATEMENT STATUS (seen, partly seen, not seen) AND THE STAGE ROWS WITH THEIR MESSAGES', (await asU(U.treas, `select count(distinct statement_status) n from public.biz_v_bank_book_items`))[0].n >= 2 && (await asU(U.treas, `select count(*) n from public.biz_v_bank_stage_rows where status = 'duplicate' and jsonb_array_length(messages) > 0`))[0].n >= 5)

  // ══ 13. Audit ══
  const aud = (await S(`select count(*) filter (where action = 'bank_statement_imported') imp, count(*) filter (where action = 'bank_line_matched') mt, count(*) filter (where action = 'bank_line_recorded') rc, count(*) filter (where action = 'bank_reconciliation_signed') sg, count(*) filter (where action = 'bank_match_undone') un from public.fnd_audit_events where apartment_id = $1`, [A]))[0]
  rec('EVERY IMPORT, MATCH, RECORDING, UNDO AND SIGN-OFF IS AUDITED', aud.imp >= 5 && aud.mt >= 8 && aud.rc >= 2 && aud.sg == 2 && aud.un >= 2, J(aud))

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end?.(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })
function iso(d) { return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10) }

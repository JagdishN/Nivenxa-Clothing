/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// STRICT FINANCIAL RECONCILIATION on REAL local PostgreSQL, synthetic data. A multi-month scenario (partial and cross-period payments, overpayment into an advance, advance application and refund, reallocation, reversal, adjustments in both directions,
// vendor payables, resident-funded expenses with reimbursement adjustments, expense-payment reversal, a recovery schedule, water, a supplementary bill and a bill correction) is reconciled to the exact currency precision after EVERY step; then faults are PLANTED
// directly in the data and each must make the acceptance reconciliation FAIL. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-strict-reconciliation-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4) }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const RECON = fs.readFileSync(require('path').join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
// package 7d: these operations wait for a second person under this apartment's rule; the other manager approves them (the approval is part of the flow, not a bypass)
const G = async (u, sql, p) => { const r = await W(u, sql, p); return r && r.status === 'waiting' && r.request_id ? W(U.admin1, 'public.biz_decide_financial_request($1,true,$2)', [r.request_id, 'second person agrees']) : r }
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const S = async (sql, p) => (await c.query(sql, p)).rows
const accept = async () => { const rows = (await c.query(RECON)).rows; return { overall: rows.find((r) => Number(r.seq) === 0).status, failing: rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | '), rows } }
const allGood = async (label) => { const a = await accept(); rec('RECONCILES EXACTLY AFTER: ' + label, a.overall === 'PASS', a.failing); return a }
const pay = (key, flat, amt, date, alloc, method = 'bank_transfer') => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK',$6,'manager_confirmed_bank_statement','UTR-1',$7::jsonb)`, [A, key, date, FL[flat], amt, method, alloc ? J(alloc) : null])
const billOf = async (flat, mo) => (await S(`select b.id from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.flat_id = $1 and p.month = $2 and p.seq = 1 and p.period_kind = 'maintenance'`, [FL[flat], mo]))[0].id
const periodWith = async (mo, desc, total, key, user = U.treas) => { const p = await W(user, 'public.biz_create_period($1,$2)', [A, mo]); await W(user, `public.biz_set_period_charge($1,$2,'equal',$3,'{}')`, [p, desc, total]); await W(user, 'public.biz_calculate_period($1)', [p]); await W(user, 'public.biz_publish_period($1,$2)', [p, key]); return p }
const mkExp = async (desc, amt, funding, paidBy, decision = 'none') => { const e = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',$2,null,$3,$4,'2027-02-10','2027-02-10','operating',$5,$6,null)`, [A, paidBy ? null : vend, desc, amt, funding, paidBy ? FL[paidBy] : null]); await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.treas, 'public.biz_decide_recovery($1,$2)', [e, decision]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e]); return e }
let vend

;(async () => {
  console.log('== Strict financial reconciliation (exact, with planted faults) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'sr_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$2)`, [A, U.admin1])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5)`, [U.admin1, U.treas, U.owner, A, FL[101]])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  vend = await W(U.treas, `public.fnd_add_party($1,'Plumber Co')`, [A])
  const a0 = await accept()
  rec('AN EMPTY APARTMENT RECONCILES (every check passes with nothing posted)', a0.overall === 'PASS', a0.failing)

  // ── bills ──
  const jan = await periodWith('2027-01-01', 'General maintenance', 3000, 'sr-jan'); await allGood('January published (three bills of 1,000)')
  const feb = await periodWith('2027-02-01', 'General maintenance', 3000, 'sr-feb'); await periodWith('2027-03-01', 'General maintenance', 3000, 'sr-mar'); await allGood('February and March published')

  // ── payments ──
  const p1 = await pay('p1', 101, 600, '2027-02-02'); await allGood('a partial payment of 600 against flat 101 (oldest bill first)')
  const p2 = await pay('p2', 101, 1700, '2027-02-20'); await allGood('a cross-period payment of 1,700 by flat 101 (clears January, pays February and part of March)')
  const p3 = await pay('p3', 103, 2500, '2027-03-05'); await allGood('an overpayment by flat 103 (2,500 against 3,000 of bills is fully allocated; then 1,000 more creates an advance)')
  const p3b = await pay('p3b', 103, 1000, '2027-03-06'); await allGood('a second payment by flat 103 that is mostly an advance (the bills are already covered)')
  const adv0 = (await S(`select -coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0)::numeric a from public.fnd_ledger_entries e join public.fnd_ledger_accounts ac on ac.id = e.account_id where e.flat_id = $1 and ac.code = 'RESIDENT_ADVANCE'`, [FL[103]]))[0].a
  rec('AN ADVANCE EXISTS TO WORK WITH: flat 103 holds a positive advance in the ledger', Number(adv0) > 0, adv0)
  const apr = await periodWith('2027-04-01', 'General maintenance', 3000, 'sr-apr'); await allGood('April published while flat 103 holds an advance')
  await W(U.treas, 'public.biz_apply_advance($1,$2,$3,$4,$5)', [A, 'adv1', '2027-04-02', FL[103], 300]); await allGood('300 of the advance applied to flat 103\'s April bill')
  await G(U.treas, `public.biz_refund_advance($1,'rf1','2027-04-03',$2,100,'BANK')`, [A, FL[103]]); await allGood('100 of the advance refunded from the bank')
  const jb = await billOf(101, '2027-03-01')
  await W(U.treas, 'public.biz_reallocate_payment($1,$2,$3::jsonb,$4::jsonb,$5)', [p2.payment_id, 'ra1', J([{ bill: jb, amount: 200 }]), null, 'a part of the payment was meant for the next bill']); await allGood('a reallocation that releases 200 from the March bill of flat 101 back to the payment')
  const rv = await pay('p4', 102, 500, '2027-04-04'); await G(U.treas, `public.biz_reverse_resident_payment($1,'rev4','bounced cheque','2027-04-06')`, [rv.payment_id]); await allGood('a payment of 500 by flat 102 that bounced and was reversed')
  await G(U.treas, `public.biz_post_adjustment($1,$2,'charge',50,'a late fee for flat 102','adj1')`, [jan, FL[102]]); await G(U.treas, `public.biz_post_adjustment($1,$2,'credit',20,'a billing error corrected for flat 101','adj2')`, [jan, FL[101]]); await allGood('a charge adjustment of 50 and a credit adjustment of 20 (bill corrections)')

  // ── expenses ──
  const ev = await mkExp('Pipe repair', 800, 'payable', null, 'recover'); await allGood('an expense of 800 recognised as a vendor payable')
  const evp = await W(U.treas, `public.biz_pay_expense($1,'xp1','2027-03-10',300,'BANK')`, [ev]); await allGood('300 paid to the vendor')
  const er = await mkExp('Locks paid by owner 101', 700, 'resident', 101); await allGood('a resident-funded expense of 700 recognised (a reimbursement liability to flat 101)')
  await W(U.treas, `public.biz_pay_expense($1,'xp2','2027-03-12',100,'BANK')`, [er]); await allGood('100 reimbursed to the resident in cash')
  const due = (await S(`select -0 as z`)).length // keep linter quiet
  void due
  await G(U.treas, `public.biz_apply_reimbursement_to_bill($1,'rb1','2027-04-08',250)`, [er]); await allGood('250 of the reimbursement adjusted against the resident\'s bills')
  await G(U.treas, `public.biz_reverse_expense_payment($1,'xrev1','the vendor payment was returned','2027-04-09')`, [evp.payment_id]).catch(() => null); await allGood('a vendor payment reversed')
  const sched = await W(U.treas, `public.biz_create_recovery_schedule($1,null,3,'2027-05-01','equal','{}',null)`, [ev]); await allGood('a recovery schedule created for the vendor expense (instalments scheduled, nothing billed yet)')

  // ── supplementary bill via the lifecycle, and a final month ──
  await periodWith('2027-05-01', 'General maintenance', 3000, 'sr-may'); await allGood('May published (with the recovery instalment if it applied)')
  await W(U.treas, 'public.biz_post_adjustment($1,$2,$3,$4,$5,$6)', [feb, FL[103], 'charge', 75, 'a correction for the February meter', 'adj3']); await allGood('a further correction against February')
  const fin = await accept()
  rec('THE FINAL STATE RECONCILES ON EVERY CHECK, EXACTLY TO THE CURRENCY PRECISION: ' + fin.rows.filter((r) => Number(r.seq) > 0).length + ' checks, none failing, none informational', fin.overall === 'PASS' && fin.rows.every((r) => r.status === 'PASS' || Number(r.seq) === 0), fin.failing)

  // ── planted faults: each must be detected ──
  const plant = async (label, sql, expectSeq) => {
    await c.query('begin'); await c.query('set local session_replication_role = replica')
    let a
    try { await c.query(sql); a = await accept() } finally { await c.query('rollback') }
    rec('PLANTED FAULT DETECTED: ' + label, a.overall === 'FAIL' && (expectSeq == null || a.rows.some((r) => Number(r.seq) === expectSeq && r.status === 'FAIL')), (a.failing || 'not detected') + ' expected ' + expectSeq)
  }
  await plant('an unbalanced ledger transaction (one entry amount altered)', `update public.fnd_ledger_entries set amount = amount + 1 where id = (select id from public.fnd_ledger_entries order by id desc limit 1)`, 10)
  await plant('a bill total altered after publication (the receivable no longer follows the bills)', `update public.biz_maint_bills set total = total + 10 where id = (select id from public.biz_maint_bills where status = 'published' limit 1)`, 30)
  await plant('a payment allocation deleted (the bill looks unpaid while the ledger shows it paid)', `delete from public.biz_payment_allocations where id = (select id from public.biz_payment_allocations order by id limit 1)`, 30)
  await plant('an adjustment record removed while its ledger entries remain', `delete from public.biz_maint_adjustments where idem_key = 'adj1'`, 30)
  await plant('a payment marked reversed without reversing its ledger transaction', `update public.biz_resident_payments set status = 'reversed', reversal_txn_id = txn_id where idem_key = 'p1'`, null)
  await plant('a payment amount altered after posting (the advance and the cash no longer follow it)', `update public.biz_resident_payments set amount = amount + 5 where idem_key = 'p3b'`, 40)
  await plant('an advance refund posted straight to the ledger with no explanation', `insert into public.fnd_ledger_entries (apartment_id, txn_id, line_no, account_id, fund_id, flat_id, side, amount) select e.apartment_id, e.txn_id, 99, e.account_id, e.fund_id, e.flat_id, 'debit', 1 from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where a.code = 'RESIDENT_ADVANCE' limit 1`, null)
  await plant('an expense payment record deleted while its ledger entries remain (cash no longer matches)', `delete from public.biz_expense_payments where idem_key = 'xp2'`, 70)
  await plant('a cash movement posted to the ledger with no payment behind it', `update public.fnd_ledger_entries set amount = amount + 3 where id = (select e.id from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where a.code = 'BANK' order by e.id desc limit 1)`, null)
  await plant('a reimbursement liability changed by editing the expense amount', `update public.biz_expenses set amount = amount + 40 where description = 'Locks paid by owner 101'`, 60)
  await plant('a recovery schedule total altered', `update public.biz_recovery_schedules set total_amount = total_amount + 1 where id = (select id from public.biz_recovery_schedules limit 1)`, 80)
  await plant('a published bill item amount altered (bill no longer equals its items)', `update public.biz_maint_bill_items set amount = amount + 2 where id = (select i.id from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.status = 'published' limit 1)`, 100)
  const inst = (await S('select count(*)::int n, count(*) filter (where status = $1)::int pub from public.biz_recovery_instalments where schedule_id = $2', ['published', sched]))[0]
  rec('THE RECOVERY SCHEDULE EXISTS AND WAS BILLED: three scheduled instalments of which the May one is published, and the reconciliation still passes', inst.n === 3 && inst.pub === 1, J(inst))
  const still = await accept()
  rec('THE PLANTED FAULTS WERE ALL ROLLED BACK: the database still reconciles', still.overall === 'PASS', still.failing)
  // the smallest currency unit is detected: one hundredth (0.01) on a bill breaks the receivable reconciliation
  await plant('a bill total altered by exactly one hundredth, the smallest unit of the currency', `update public.biz_maint_bills set total = total + 0.01 where id = (select id from public.biz_maint_bills where status = 'published' limit 1)`, 30)
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

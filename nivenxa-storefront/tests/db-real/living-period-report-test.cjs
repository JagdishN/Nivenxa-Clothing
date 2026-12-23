/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Combined financial period report (package 6e) on REAL local PostgreSQL, synthetic data: billing, recovery instalments, collections, expenses, a vendor-funded and a resident-funded expense, a capital purchase, common water and the bridge from the operating
// surplus to cash. The report is READ-ONLY and the surplus is never presented as cash. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-period-report-test.cjs [results.json]
const fs = require('fs')
const { WATER6, REPORT, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 104: 'f4000000-0000-4000-8000-000000000004', 105: 'f5000000-0000-4000-8000-000000000005' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const J = JSON.stringify, near = (a, b, t = 0.006) => Math.abs(Number(a) - Number(b)) <= t
const dr = (account, amount, extra = {}) => ({ account, side: 'debit', amount, ...extra }), cr = (account, amount, extra = {}) => ({ account, side: 'credit', amount, ...extra })
const report = (apt, mo, u = U.treas) => W(u, 'public.biz_period_financial_report($1,$2)', [apt, mo])
const expense = async (o) => {
  const e = await W(U.treas, `public.biz_create_expense($1,$2,$3,'Synthetic Co',$4,$5,$6,$6,$7,$8,$9,null)`, [A, o.cat || 'LIFT', o.party || null, o.desc, o.amount, o.date, o.treatment || 'operating', o.funding || 'bank', o.flat || null])
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, `public.biz_decide_recovery($1,$2)`, [e, o.decision || 'none']); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e]); return e
}

;(async () => {
  console.log('== Combined financial period report (package 6e) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'rp_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); const e = await err(() => x.query(readMigration(REPORT))); rec('MIGRATION: refuses to run before the water extensions package (6)', e && /20261215/.test(e.message), e && e.message); await x.end() }
  c = await createDb(BASE, 'rp_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  const areas = { 101: 1000, 102: 1000, 103: 1500, 104: 1500, 105: 500 }
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, A, no, areas[no]])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'201',900)`, [FB, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(readMigration(WATER6)); await c.query(readMigration(REPORT))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(REPORT)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select has_function_privilege('authenticated','public.biz_period_financial_report(uuid,date)','EXECUTE') a, has_function_privilege('anon','public.biz_period_financial_report(uuid,date)','EXECUTE') n,
     has_function_privilege('authenticated','public.biz_i_period_financial_report(uuid,date)','EXECUTE') i, has_function_privilege('authenticated','public.biz_i_ledger_balance(uuid,text,text,date)','EXECUTE') h, has_table_privilege('anon','public.biz_v_period_financial_report','SELECT') v`))[0]
  rec('SECURITY: the report is for signed-in users, never anonymous; the internal report and the ledger helpers are not callable by clients; the view is not readable anonymously', sec.a && !sec.n && !sec.i && !sec.h && !sec.v, J(sec))
  rec('PERMISSIONS: a resident (42501) and another apartment\'s administrator (42501) cannot read the report; a treasurer can', (await code(U.owner, 'public.biz_period_financial_report($1,$2)', [A, '2027-01-01'])) === '42501' && (await code(U.adminB, 'public.biz_period_financial_report($1,$2)', [A, '2027-01-01'])) === '42501' && (await code(U.treas, 'public.biz_period_financial_report($1,$2)', [A, '2027-01-01'])) === null)

  // ── a month with nothing in it ──
  let r = await report(A, '2026-06-01')
  rec('AN EMPTY MONTH reports zeros everywhere, no common water, and all checks pass', near(r.cash.total.closing, 0) && near(r.billed.total, 0) && r.common_water.present === false && r.all_checks_pass === true, J(r))

  // ── December 2026: opening balances ──
  await W(U.admin1, `public.fnd_post_transaction($1,'open-1','2026-12-31','opening','Opening balances',null,null,$2::jsonb)`, [A, J([dr('BANK', 100000), dr('CASH', 5000), cr('OPENING_BALANCE', 105000)])])
  r = await report(A, '2026-12-01')
  rec('OPENING BALANCES: the month in which they were posted shows them as money in; the bank and the cash in hand are reported separately and together (100,000.00 + 5,000.00); the next month opens with them', near(r.cash.by_account.BANK.closing, 100000) && near(r.cash.by_account.CASH.closing, 5000) && near(r.cash.total.closing, 105000) && near((await report(A, '2027-01-01')).cash.total.opening, 105000), J(r.cash))

  // ── January 2027: billing, recovery, collections, expenses ──
  const party = await W(U.admin1, `public.fnd_add_party($1,'Lift Co')`, [A])
  const e1 = await expense({ desc: 'Lift repair (vendor, unpaid)', amount: 6000, date: '2027-01-10', funding: 'payable', party, decision: 'recover' })
  const e2 = await expense({ desc: 'Pump paid by a resident', amount: 2000, date: '2027-01-12', funding: 'resident', flat: FL[103] })
  await expense({ desc: 'New generator (capital)', amount: 20000, date: '2027-01-14', cat: 'CAPITAL_ASSET', treatment: 'capital', funding: 'bank' })
  const e4 = await expense({ desc: 'Garden, decided recover but not planned yet', amount: 1500, date: '2027-01-15', cat: 'GARDEN', decision: 'recover' })
  await W(U.admin1, `public.biz_create_recovery_schedule($1,null,2,'2027-01-01','equal','{}',null)`, [e1])
  const mp = await W(U.treas, `public.biz_create_period($1,'2027-01-01')`, [A]); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',10000,'{}')`, [mp])
  await W(U.treas, 'public.biz_calculate_period($1)', [mp]); await W(U.treas, `public.biz_publish_period($1,'rp-jan')`, [mp])
  await W(U.treas, `public.biz_record_resident_payment($1,'rp-p1','2027-01-20',$2,5000,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1')`, [A, FL[101]])
  await W(U.treas, `public.biz_record_resident_payment($1,'rp-p2','2027-01-22',$2,2600,'CASH','cash','manager_confirmed_cash_receipt',null)`, [A, FL[102]])
  r = await report(A, '2027-01-01')
  rec('BILLED, kept as separate lines: maintenance 10,000.00 (the regular charge) + 3,000.00 (the first of two recovery instalments of the 6,000.00 lift repair) = 13,000.00; no water, no common-water component', near(r.billed.maintenance_regular, 10000) && near(r.billed.recovery_instalments, 3000) && near(r.billed.maintenance_total, 13000) && near(r.billed.water, 0) && near(r.billed.common_water_component, 0), J(r.billed))
  rec('COLLECTED: 7,600.00 received in the month (5,000.00 by bank and 2,600.00 in cash) and the receivable at month end is the 13,000.00 billed less the 5,200.00 settled, 7,800.00', near(r.collections_and_balances.collected_cash, 7600) && near(r.collections_and_balances.receivable_closing, 7800) && near(r.collections_and_balances.ledger_collected, 7600), J(r.collections_and_balances))
  rec('EXPENSES RECOGNISED are kept apart by treatment: operating 9,500.00 (6,000.00 + 2,000.00 + the 1,500.00 garden bill), capital 20,000.00 (never in the operating result); PAID OUT of bank and cash is only what was actually paid (the capital purchase and the garden bill = 21,500.00), not what is merely owed (the vendor and resident amounts)', near(r.expenses.recognised.operating, 9500) && near(r.expenses.recognised.capital, 20000) && near(Object.values(r.expenses.paid_out_by_kind).reduce((s, x) => s + Number(x), 0), 21500), J(r.expenses))
  rec('PAYABLES: the vendor payable (6,000.00) and the resident reimbursement owed (2,000.00) are reported separately; neither is cash that has left', near(r.collections_and_balances.vendor_payables_closing, 6000) && near(r.collections_and_balances.reimbursements_payable_closing, 2000), J(r.collections_and_balances))
  rec('OPERATING RESULT: income 13,000.00 less operating expense 9,500.00 = a SURPLUS of 3,500.00, flagged as not cash; the movement in cash is a different figure (-13,900.00): the surplus is not available cash', near(r.operating_result.surplus, 3500) && r.operating_result.surplus_is_not_cash === true && near(r.operating_result.bridge_to_cash.movement_in_cash, -13900) && !near(r.operating_result.surplus, r.operating_result.bridge_to_cash.movement_in_cash), J(r.operating_result))
  rec('THE BRIDGE CLOSES: surplus 3,500.00 - receivable 7,800.00 - capital purchase 20,000.00 + vendor payable 6,000.00 + reimbursement payable 2,000.00 + resident advances 2,400.00 = the movement in cash exactly (-13,900.00) (nothing unexplained)', near(r.operating_result.bridge_to_cash.unexplained, 0) && r.checks.bridge_closes === true, J(r.operating_result.bridge_to_cash))
  rec('PENDING RECOVERIES: the second instalment (3,000.00) is future, not delayed; the garden expense decided "recover" has no recovery path yet (1,500.00): it is neither billed nor scheduled', near(r.pending_recoveries.instalments_future, 3000) && near(r.pending_recoveries.instalments_delayed, 0) && near(r.pending_recoveries.recover_decided_without_a_recovery_path, 1500), J(r.pending_recoveries))
  rec('THE CHECKS: billing equals the ledger, collections equal the ledger, the bridge closes: all pass', r.all_checks_pass === true && r.checks.billing_equals_ledger && r.checks.collections_equal_ledger, J(r.checks))
  rec('DUES, CURRENT AND PREVIOUS: as of today the January outstanding of 7,800.00 is the CURRENT billing month for the January report, and is PREVIOUS (not current) from the March report; advances received (2,400.00) are shown with their utilisation (none yet) apart from the balance', near(r.collections_and_balances.dues_as_of_today.current_billing_month, 7800) && near(r.collections_and_balances.dues_as_of_today.previous_billing_months, 0) && near(r.collections_and_balances.advances_received, 2400) && near(r.collections_and_balances.advances_utilised, 0) && near(r.collections_and_balances.resident_advances_closing, 2400), J(r.collections_and_balances))
  rec('RECONCILED TO THE SUB-LEDGERS: the vendor payable and the reimbursement liability agree with the expense records (checks pass), and the receivable and the advance balances agree with the bills, adjustments and unallocated payments (informational differences are zero)', r.checks.vendor_payables_match_subledger === true && r.checks.reimbursements_match_subledger === true && near(r.checks.informational_receivable_subledger_difference, 0) && near(r.checks.informational_advances_subledger_difference, 0), J(r.checks))
  // ── February: delayed billing makes the pending instalment "delayed" ──
  const feb = await report(A, '2027-03-01')
  rec('A LATER MONTH: the unbilled February instalment is now DELAYED (3,000.00), the vendor payable carries forward, the cash position carries forward, and the checks still pass', near(feb.pending_recoveries.instalments_delayed, 3000) && near(feb.collections_and_balances.vendor_payables_closing, 6000) && near(feb.cash.total.opening, near(r.cash.total.closing, 0) ? 0 : r.cash.total.closing) && feb.all_checks_pass === true && near(feb.collections_and_balances.dues_as_of_today.previous_billing_months, 7800) && near(feb.collections_and_balances.dues_as_of_today.current_billing_month, 0), J(feb.pending_recoveries))

  // ── common water (apartment B) ──
  const wt = (o) => W(U.adminB, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-03-01', p_method => 'slab', p_slab_mode => 'progressive', p_slabs => $2::jsonb, p_common_treatment => $3)`, [B, J([{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }]), o])
  await wt('recover')
  const m1 = await W(U.adminB, `public.biz_water_add_meter($1,'flat',$2,null,'B-1','2026-04-01')`, [B, FB]); await W(U.adminB, `public.biz_water_enter_reading($1,'2027-03-01',20,'2027-03-31',0,false,null)`, [m1])
  await W(U.adminB, `public.biz_water_set_common_estimate($1,'2027-03-01',120,'pump hours')`, [B])
  const src = await W(U.adminB, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [B]); await W(U.adminB, `public.biz_water_add_supply($1,'2027-03-01',$2,100,400,null,null)`, [B, src])
  const wp = await W(U.adminB, `public.biz_create_water_period($1,'2027-03-01')`, [B]); await W(U.adminB, 'public.biz_water_prepare_period($1)', [wp]); await W(U.adminB, `public.biz_publish_period($1,'rp-water')`, [wp])
  const bm = await W(U.adminB, `public.biz_create_period($1,'2027-03-01')`, [B]); await W(U.adminB, `public.biz_set_period_charge($1,'General maintenance','equal',1000,'{}')`, [bm])
  const early = await report(B, '2027-03-01', U.adminB)
  rec('BEFORE the maintenance period is published, the common-water recovery is reported as due (120.00) but not yet billed, and the component check does not apply', near(early.common_water.common_recovered, 120) && near(early.billed.common_water_component, 0) && early.checks.common_water_component_matches === null, J(early.checks))
  await W(U.adminB, 'public.biz_calculate_period($1)', [bm]); await W(U.adminB, `public.biz_publish_period($1,'rp-bm')`, [bm])
  const rb = await report(B, '2027-03-01', U.adminB)
  rec('COMMON WATER IS ITS OWN SECTION: cost 400.00, individual charges 100.00, common-area water 120.00 (estimated) recovered, the association funds 0.00 and the gap is 180.00 (= 400 - 100 - 120); the water billed to residents is the individual charge only (100.00); the 120.00 common water appears in the MAINTENANCE bills as the read-only component next to the 1,000.00 regular charge (1,120.00), and the two agree', rb.common_water.present === true && near(rb.common_water.cost, 400) && near(rb.common_water.individual_charges, 100) && near(rb.common_water.common_recovered, 120) && near(rb.common_water.gap, 180) && rb.common_water.estimated === true && near(rb.billed.water, 100) && near(rb.billed.common_water_component, 120) && near(rb.billed.maintenance_regular, 1000) && near(rb.billed.maintenance_total, 1120) && rb.checks.common_water_component_matches === true && rb.checks.water_gap_identity === true && rb.all_checks_pass === true, J({ w: rb.common_water, b: rb.billed, c: rb.checks }))

  // ── the view ──
  const v = await AS(U.treas, 'select month::text m, checks_pass, cash_closing::text cc, maintenance_billed::text mb from public.biz_v_period_financial_report where apartment_id = $1 order by month', [A])
  rec('THE VIEW lists every month with ledger activity (December and January) with the headline figures and the checks; a resident and another apartment\'s administrator see no row', v.length >= 2 && v.every((x) => x.checks_pass) && near(v.find((x) => x.m === '2027-01-01').mb, 13000) && (await AS(U.owner, 'select count(*)::int n from public.biz_v_period_financial_report where apartment_id = $1', [A]))[0].n === 0 && (await AS(U.adminB, 'select count(*)::int n from public.biz_v_period_financial_report where apartment_id = $1', [A]))[0].n === 0, J(v))
  rec('THE REPORT IS READ-ONLY: running it changed no ledger entry, bill, expense or payment', await (async () => { const q = `select (select count(*) from public.fnd_ledger_entries)::int a, (select count(*) from public.biz_maint_bills)::int b, (select count(*) from public.biz_expenses)::int c, (select count(*) from public.biz_resident_payments)::int d`; const b4 = (await S(q))[0]; await report(A, '2027-01-01'); await report(B, '2027-03-01', U.adminB); return J(b4) === J((await S(q))[0]) })())

  // ── the reconciliation script catches a planted fault (a test-only edit of a database that holds no real data) ──
  const recon = fs.readFileSync(require('path').join(__dirname, '..', '..', 'supabase', 'proposed', 'period-report-reconciliation.sql'), 'utf8')
  let rows = (await c.query(recon)).rows
  rec('RECONCILIATION SCRIPT (read-only) passes on the consistent data', rows.find((x) => Number(x.seq) === 0).status === 'PASS', J(rows.filter((x) => x.status === 'FAIL')))
  await c.query('set session_replication_role = replica'); await c.query(`update public.biz_maint_bill_items set amount = amount + 5 where id = (select id from public.biz_maint_bill_items where kind = 'regular' limit 1)`); await c.query('set session_replication_role = default')
  const bad = await report(A, '2027-01-01')
  rows = (await c.query(recon)).rows
  rec('A PLANTED FAULT is caught: a bill item changed outside the ledger makes billing differ from the ledger by 5.00, the report\'s check fails and the reconciliation script says FAIL', bad.checks.billing_equals_ledger === false && near(bad.checks.billing_difference, 5) && bad.all_checks_pass === false && rows.find((x) => Number(x.seq) === 0).status === 'FAIL', J(bad.checks))
  void e2; void e4
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

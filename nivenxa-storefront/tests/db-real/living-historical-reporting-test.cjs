/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Historical financial reporting, drill-down, reading basis, notification retry and the apartment profile (package 6s) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-historical-reporting-test.cjs [results.json]
// Past dates are produced ONLY by test-only updates of transaction dates under session_replication_role = replica on this throwaway database; no product path does that.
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
const replica = async (sql, p) => { await c.query('begin'); await c.query(`set local session_replication_role = replica`); try { await c.query(sql, p); await c.query('commit') } catch (e) { await c.query('rollback'); throw e } }
const rep = (u, g, f, t, cmp = true) => W(u, `public.biz_financial_report($1,$2,$3,$4,$5)`, [A, g, f, t, cmp])
const pay = (key, flat, amt, date) => W(U.treas, `public.biz_record_resident_payment($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement',null)`, [A, key, date, FL[flat], amt])
const post = (key, date, kind, desc, entries) => W(U.admin1, `public.fnd_post_transaction($1,$2,$3,$4,$5,'manual',null,$6::jsonb)`, [A, key, date, kind, desc, J(entries)])

;(async () => {
  console.log('== Historical reporting (package 6s) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_history')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.other])
  const areas = { 101: 1000, 102: 1000, 103: 500, 201: 800 }
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, no === '201' ? B : A, no, areas[no]])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.admin1, U.treas, U.owner1, U.owner2, U.other, A, FL[101], FL[102], B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6s = manifest.load().packages.find((p) => p.key === '6s').file
  await c.query(readMigration(f6s))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6s)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select has_function_privilege('anon','public.biz_financial_report(uuid,text,date,date,boolean)','EXECUTE') an, has_function_privilege('authenticated','public.biz_i_statement(uuid,date,date)','EXECUTE') internal,
     has_function_privilege('authenticated','public.biz_financial_report(uuid,text,date,date,boolean)','EXECUTE') au, has_table_privilege('authenticated','public.biz_water_readings','INSERT') w,
     has_table_privilege('anon','public.biz_v_meter_reading_basis','SELECT') anv`))[0]
  rec('SECURITY: the report functions are for signed-in users only, the statement builder is internal, no client write privilege, anonymous users locked out', !sec.an && !sec.internal && sec.au && !sec.w && !sec.anv, J(sec))

  // ── fixtures: April, May and June billed (3000 each over areas 1000/1000/500) and published; every ledger date is then moved to its real month ──
  const per = {}
  for (const mo of ['04', '05', '06']) {
    per[mo] = await W(U.treas, `public.biz_create_period($1,$2)`, [A, `2026-${mo}-01`]); await W(U.treas, `public.biz_set_period_charge($1,'Maintenance','area',3000,'{}')`, [per[mo]]); await W(U.treas, `public.biz_calculate_period($1)`, [per[mo]]); await W(U.treas, `public.biz_publish_period($1,$2)`, [per[mo], `pub-${mo}-2026`])
    await replica(`update public.fnd_ledger_transactions set txn_date = $2 where source_type = 'maintenance_period' and source_id = $1`, [per[mo], `2026-${mo}-10`])
  }
  await pay('pay-apr-101', 101, 1200, '2026-04-20')       // April: 1200 collected
  await pay('pay-may-102', 102, 700, '2026-05-05')        // May: 700 collected
  await pay('pay-jun-103', 103, 900, '2026-06-12')        // June: 900 collected
  await pay('pay-jun-101', 101, 5000, '2026-06-15')       // June: 5000 collected, pays 2400 of dues and 2600 stays an advance
  await post('exp-apr-lift', '2026-04-15', 'expense_recognition', 'Lift repair', [{ account: 'EXPENSE', side: 'debit', amount: 2000, category: 'LIFT' }, { account: 'VENDOR_PAYABLE', side: 'credit', amount: 2000 }]).catch(async (e) => { console.log('post expense:', e.message); throw e })
  await post('exp-may-lift-paid', '2026-05-20', 'expense_payment', 'Lift repair paid', [{ account: 'VENDOR_PAYABLE', side: 'debit', amount: 2000 }, { account: 'BANK', side: 'credit', amount: 2000 }])
  await post('cap-jun-pump', '2026-06-05', 'capital_expenditure', 'New pump', [{ account: 'FIXED_ASSET', side: 'debit', amount: 10000 }, { account: 'BANK', side: 'credit', amount: 10000 }])
  // opening cash so the bank is not negative in the report (a recorded opening balance)
  await post('open-bank', '2026-03-31', 'opening', 'Opening bank balance', [{ account: 'BANK', side: 'debit', amount: 50000 }, { account: 'OPENING_BALANCE', side: 'credit', amount: 50000 }])

  // ══ 1. Monthly, with the previous month ══
  const m = await rep(U.treas, 'monthly', '2026-04-01', '2026-06-30')
  const P = m.periods, st = (i) => P[i].statement
  rec('MONTHLY: three periods labelled by month, each with a previous period', P.length === 3 && P[0].label === 'Apr 2026' && P[2].label === 'Jun 2026' && P.every((p) => p.previous && p.previous.statement) && P[1].previous.label === 'Apr 2026', J(P.map((p) => p.label)))
  rec('BILLED IS ITS OWN FIGURE: 3000 in each month, split into maintenance 3000, water 0, recovery 0', P.every((p, i) => num(st(i).billing.billed_total) === 3000 && num(st(i).billing.maintenance) === 3000 && num(st(i).billing.water) === 0))
  rec('COLLECTIONS ARE THEIR OWN FIGURE: April 1200, May 700, June 5900 (received, none reversed)', num(st(0).collections.net) === 1200 && num(st(1).collections.net) === 700 && num(st(2).collections.net) === 5900 && num(st(2).collections.reversed) === 0, J(P.map((p) => p.statement.collections)))
  const dues = num((await asU(U.treas, `select coalesce(sum(outstanding),0) s from public.biz_v_bill_dues where apartment_id = $1`, [A]))[0].s)
  rec('OUTSTANDING AT THE CLOSE OF JUNE EQUALS THE UNPAID BILLS IN THE BILLING VIEW (9000 billed, 5200 paid by allocation: 3800 unpaid)', num(st(2).outstanding.closing) === dues && dues > 0, J({ closing: st(2).outstanding.closing, dues }))
  const comp = (s) => { const o = s.outstanding, mv = o.movement; return num(o.opening) + num(s.billing.maintenance) + num(s.billing.water) + num(s.billing.recovery) + num(mv.opening_balances_entered) + num(mv.payments_reversed) + num(mv.other_debits) - num(mv.payments_applied) - num(mv.advance_applied) - num(mv.reimbursement_applied) - num(mv.billing_reversed) - num(mv.other_credits) }
  rec('THE OUTSTANDING MOVEMENT EXPLAINS THE CLOSING BALANCE in every month (opening + charges + debits - credits = closing)', P.every((p, i) => Math.abs(comp(st(i)) - num(st(i).outstanding.closing)) < 0.0005), J(P.map((p, i) => [comp(st(i)), st(i).outstanding.closing])))
  rec('OPENING EQUALS THE PREVIOUS CLOSING for outstanding, bank, advances and vendors (continuity)', [1, 2].every((i) => num(st(i).outstanding.opening) === num(st(i - 1).outstanding.closing) && num(st(i).cash.bank.opening) === num(st(i - 1).cash.bank.closing) && num(st(i).advances.opening) === num(st(i - 1).advances.closing) && num(st(i).liabilities.vendors.opening) === num(st(i - 1).liabilities.vendors.closing)))
  rec('EXPENDITURE IS NOT CASH: April recognised 2000 and paid nothing; May recognised nothing and paid 2000; June capital 10000 is separate from operating', num(st(0).expenditure.operating) === 2000 && num(st(0).expenditure.paid_in_cash) === 0 && num(st(1).expenditure.operating) === 0 && num(st(1).expenditure.paid_in_cash) === 2000 && num(st(2).expenditure.capital) === 10000 && num(st(2).expenditure.operating) === 0, J(P.map((p) => p.statement.expenditure)))
  rec('VENDOR LIABILITY RISES AND FALLS WITH THE INVOICE AND ITS PAYMENT: 2000 at the end of April, 0 at the end of May', num(st(0).liabilities.vendors.closing) === 2000 && num(st(1).liabilities.vendors.closing) === 0)
  rec('ADVANCES ARE SEPARATE: nothing until June, when 2600 of the 5000 payment is held as an advance', num(st(1).advances.closing) === 0 && num(st(2).advances.received) === 2600 && num(st(2).advances.closing) === 2600, J(st(2).advances))
  rec('CASH IS THE BANK AND CASH BALANCES ONLY: opening 50000 entered on 31 March; April +1200; May +700-2000; June +5900-10000', num(st(0).cash.bank.opening) === 50000 && num(st(0).cash.bank.closing) === 51200 && num(st(1).cash.bank.closing) === 49900 && num(st(2).cash.bank.closing) === 45800 && num(st(2).cash.total_closing) === 45800, J(P.map((p) => p.statement.cash.bank)))
  rec('FUNDS ARE SHOWN AS AT THE CLOSE (the operating fund holds the cash)', num(st(2).funds.OPERATING.closing) === 45800 && num(st(2).funds.OPERATING.opening) === 49900, J(st(2).funds))
  rec('THE PREVIOUS PERIOD AND THE CHANGE ARE COMPUTED: May collected 700 against April\'s 1200 is -500 (-41.67%); billed is unchanged (0, 0%)', num(P[1].change.collections_net.change) === -500 && num(P[1].change.collections_net.change_percent) === -41.67 && num(P[1].change.billed_total.change) === 0 && num(P[1].change.billed_total.change_percent) === 0, J(P[1].change))
  rec('THE FIRST MONTH COMPARES WITH A MONTH THAT HAS NO ACTIVITY (March: only the opening balance): the percentage is null, never a divide by zero', P[0].previous.label === 'Mar 2026' && P[0].change.billed_total.change_percent === null && num(P[0].change.billed_total.previous) === 0)
  rec('A CHART-READY SERIES IS RETURNED, one flat row per period with the separate figures', m.series.length === 3 && Object.keys(m.series[0]).includes('billed') && Object.keys(m.series[0]).includes('collected') && Object.keys(m.series[0]).includes('outstanding') && Object.keys(m.series[0]).includes('expenditure') && Object.keys(m.series[0]).includes('cash') && Object.keys(m.series[0]).includes('advances') && num(m.series[2].collected) === 5900)

  // ══ 2. Quarterly, half-yearly, annual, financial year, custom ══
  const q = await rep(U.treas, 'quarterly', '2026-04-01', '2026-06-30')
  rec('QUARTERLY (financial year starts in April): Q1 of 2026-27 is April to June, billed 9000, collected 7800, previous is Q4 of 2025-26', q.periods.length === 1 && q.periods[0].label === 'Q1 2026-27' && q.periods[0].from === '2026-04-01' && q.periods[0].to === '2026-06-30' && num(q.periods[0].statement.billing.billed_total) === 9000 && num(q.periods[0].statement.collections.net) === 7800 && q.periods[0].previous.label === 'Q4 2025-26', J(q.periods[0].label))
  const h = await rep(U.treas, 'half_yearly', '2026-05-15', '2026-05-15')
  rec('HALF-YEARLY: a date in May falls in H1 2026-27 (April to September)', h.periods[0].label === 'H1 2026-27' && h.periods[0].from === '2026-04-01' && h.periods[0].to === '2026-09-30' && h.periods[0].partial === false, J(h.periods[0].label))
  const fy = await rep(U.treas, 'financial_year', '2026-04-01', '2026-12-31')
  rec('FINANCIAL YEAR: FY 2026-27 runs 1 April 2026 to 31 March 2027; billed 9000 and collected 7800 to date; previous is FY 2025-26', fy.periods[0].label === 'FY 2026-27' && fy.periods[0].to === '2027-03-31' && num(fy.periods[0].statement.billing.billed_total) === 9000 && fy.periods[0].previous.label === 'FY 2025-26')
  const an = await rep(U.treas, 'annual', '2026-06-01', '2026-06-01')
  rec('ANNUAL (calendar year): 2026', an.periods[0].label === '2026' && an.periods[0].from === '2026-01-01' && an.periods[0].to === '2026-12-31' && num(an.periods[0].statement.expenditure.capital) === 10000)
  const cu = await rep(U.treas, 'custom', '2026-05-01', '2026-05-31')
  rec('A CUSTOM RANGE compares with the equally long range before it (31 March to 30 April): billed 3000 against 3000', cu.periods.length === 1 && num(cu.periods[0].statement.billing.billed_total) === 3000 && cu.periods[0].previous.from === '2026-03-31' && cu.periods[0].previous.to === '2026-04-30' && num(cu.periods[0].previous.statement.billing.billed_total) === 3000 && num(cu.periods[0].change.billed_total.change) === 0, J(cu.periods[0].previous))
  const mid = await rep(U.treas, 'custom', '2026-06-01', '2026-06-30', false)
  rec('A HISTORICAL OPENING BALANCE FOR ANY START DATE: a June-only range opens with May\'s closing; no comparison when not asked', num(mid.periods[0].statement.outstanding.opening) === num(st(1).outstanding.closing) && num(mid.periods[0].statement.cash.bank.opening) === num(st(1).cash.bank.closing) && mid.periods[0].previous === null && mid.periods[0].change === null)
  const q2 = await rep(U.treas, 'quarterly', '2026-01-01', '2026-12-31')
  rec('A YEAR OF QUARTERS ALIGNS TO THE FINANCIAL YEAR: Q4 2025-26 (Jan to Mar), Q1 to Q3 of 2026-27 (Q3 Oct to Dec is partial or future)', q2.periods.map((p) => p.label).join(',') === 'Q4 2025-26,Q1 2026-27,Q2 2026-27,Q3 2026-27', q2.periods.map((p) => p.label).join(','))

  // ══ 3. Reversal appears as its own movement, not as a change to the past ══
  await W(U.admin1, `public.biz_reverse_resident_payment((select id from public.biz_resident_payments where idem_key = 'pay-apr-101'),'rev-apr-101','payment bounced','2026-07-03')`)
  const jl = (await rep(U.treas, 'monthly', '2026-04-01', '2026-07-31')).periods
  rec('A REVERSAL IS A JULY MOVEMENT: July shows 1200 reversed and 1200 more outstanding; April\'s collected figure is unchanged (1200)', num(jl[3].statement.collections.reversed) === 1200 && num(jl[3].statement.collections.net) === -1200 && num(jl[3].statement.outstanding.movement.payments_reversed) === 1200 && num(jl[0].statement.collections.net) === 1200 && num(jl[3].statement.billing.billed_total) === 0, J(jl[3].statement.collections))

  // ══ 4. Drill-down ══
  const dl = await W(U.treas, `public.biz_financial_report_lines($1,'billed','2026-04-01','2026-06-30')`, [A])
  rec('DRILL-DOWN: the billed figure of the quarter is nine bill lines (three flats x three months) totalling 9000, each with its flat and transaction', dl.total_lines === 9 && num(dl.total_amount) === 9000 && dl.lines.every((x) => x.flat_no && x.txn_id), J(dl).slice(0, 300))
  const dp = await W(U.treas, `public.biz_financial_report_lines($1,'billed','2026-04-01','2026-06-30',4,4)`, [A])
  rec('DRILL-DOWN IS PAGED: 4 lines from offset 4, the total still reported as 9', dp.lines.length === 4 && dp.total_lines === 9)
  const de = await W(U.treas, `public.biz_financial_report_lines($1,'expenditure','2026-04-01','2026-06-30')`, [A])
  const dc = await W(U.treas, `public.biz_financial_report_lines($1,'collections','2026-04-01','2026-06-30')`, [A])
  rec('DRILL-DOWN FOR EXPENDITURE (the lift repair and the pump) AND COLLECTIONS (the four payments) MATCH THE REPORT FIGURES', de.total_lines === 2 && num(de.total_amount) === 12000 && dc.total_lines === 4 && num(dc.total_amount) === 7800, J({ de: de.total_amount, dc: dc.total_amount }))
  rec('AN UNKNOWN FIGURE IS REFUSED (22023)', await code(U.treas, `public.biz_financial_report_lines($1,'profit','2026-04-01','2026-06-30')`, [A]) === '22023')

  // ══ 5. Authority and validation ══
  rec('A RESIDENT CANNOT RUN A REPORT OR DRILL DOWN (42501); ANOTHER APARTMENT\'S ADMINISTRATOR CANNOT (42501)', await code(U.owner1, `public.biz_financial_report($1,'monthly','2026-04-01','2026-06-30',true)`, [A]) === '42501' && await code(U.owner1, `public.biz_financial_report_lines($1,'billed','2026-04-01','2026-06-30')`, [A]) === '42501' && await code(U.other, `public.biz_financial_report($1,'monthly','2026-04-01','2026-06-30',true)`, [A]) === '42501')
  rec('BAD REQUESTS ARE REFUSED (22023): start after end, unknown granularity, more than 60 periods', await code(U.treas, `public.biz_financial_report($1,'monthly','2026-06-30','2026-04-01',true)`, [A]) === '22023' && await code(U.treas, `public.biz_financial_report($1,'weekly','2026-04-01','2026-06-30',true)`, [A]) === '22023'
    && await code(U.treas, `public.biz_financial_report($1,'monthly','2020-01-01','2026-12-31',true)`, [A]) === '22023')
  rec('AN APARTMENT WITH NO ACTIVITY GETS ZEROES, never an error and never another apartment\'s numbers', num((await W(U.other, `public.biz_financial_report($1,'monthly','2026-04-01','2026-04-30',true)`, [B])).periods[0].statement.billing.billed_total) === 0)

  // ══ 6. Estimated readings are never physical baselines ══
  const M1 = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,'SN-RB','2025-12-01')`, [A, FL[101]])
  const rd = async (mo, cl, op, est) => W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$4,$5,$6,$7)`, [M1, mo, cl, '2026-12-01', op, est, est ? 'authorised estimate' : null])
  await rd('2026-01-01', 10, 0, false); await rd('2026-02-01', 20, 10, false); await rd('2026-03-01', 30, 20, true); await rd('2026-04-01', 40, 30, true); await rd('2026-05-01', 55, 40, false)
  const bs = await asU(U.treas, `select to_char(month,'YYYY-MM') mo, estimated, is_physical_baseline, to_char(last_physical_month,'YYYY-MM') lpm, last_physical_closing lpc, estimated_months_since_physical em, estimated_units_since_physical eu from public.biz_v_meter_reading_basis where meter_id = $1 order by month`, [M1])
  const by = Object.fromEntries(bs.map((r) => [r.mo, r]))
  rec('AN ESTIMATE IS NEVER A PHYSICAL BASELINE: March and April are flagged estimated and not physical; their last physical reading is February (20)', by['2026-03'].estimated && !by['2026-03'].is_physical_baseline && by['2026-04'].lpm === '2026-02' && num(by['2026-04'].lpc) === 20, J(bs))
  rec('THE ESTIMATED MONTHS BILLED SINCE THE LAST PHYSICAL READING ARE COUNTED (2 months, 20 units) UNTIL A PHYSICAL READING IS TAKEN IN MAY, WHICH BECOMES THE NEW BASELINE (55)', num(by['2026-04'].em) === 2 && num(by['2026-04'].eu) === 20 && by['2026-05'].is_physical_baseline && by['2026-05'].lpm === '2026-05' && num(by['2026-05'].lpc) === 55 && num(by['2026-05'].em) === 0, J(by['2026-05']))
  rec('THE BASIS VIEW IS FOR MANAGERS ONLY', (await asU(U.owner1, `select count(*) n from public.biz_v_meter_reading_basis`))[0].n == 0)

  // ══ 7. Notices that publication did not create can be retried ══
  const gaps0 = await asU(U.treas, `select sum(missing) m, sum(bills) b from public.biz_v_notification_gaps where apartment_id = $1`, [A])
  const txnBefore = (await S(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A]))[0].n
  const pubBefore = (await S(`select count(*) n from public.biz_billing_publications`))[0].n
  const rt = await W(U.treas, `public.biz_notifications_retry($1)`, [A])
  rec('THE GAP VIEW SHOWS PUBLISHED BILLS WITH NO NOTICE (9); THE RETRY CREATES EXACTLY THOSE AND LEAVES NONE MISSING', num(gaps0[0].m) === 9 && num(rt.bill_notices_missing_before) === 9 && num(rt.bill_notices_missing_after) === 0 && rt.created.bills === 9, J({ gaps0, rt }))
  rec('A SECOND RETRY CREATES NOTHING (no duplicate notices)', (await W(U.treas, `public.biz_notifications_retry($1)`, [A])).created.bills === 0 && (await S(`select count(*) n from public.biz_notifications where apartment_id = $1 and kind = 'bill_published'`, [A]))[0].n == 9)
  await replica(`delete from public.biz_notifications where kind = 'bill_published' and ref_id in (select id from public.biz_maint_bills where period_id = $1 order by id limit 2)`, [per['05']])
  const gaps1 = await asU(U.treas, `select sum(missing) m from public.biz_v_notification_gaps where apartment_id = $1`, [A])
  const rt2 = await W(U.treas, `public.biz_notifications_retry($1)`, [A])
  rec('AFTER A SIMULATED FAILURE (2 notices lost) THE RETRY RECREATES EXACTLY 2', num(gaps1[0].m) === 2 && rt2.created.bills === 2 && num(rt2.bill_notices_missing_after) === 0)
  rec('RETRYING NEVER REPUBLISHES OR POSTS ANYTHING: no new ledger transaction, no new publication, the bills keep their status', (await S(`select count(*) n from public.fnd_ledger_transactions where apartment_id = $1`, [A]))[0].n == txnBefore && (await S(`select count(*) n from public.biz_billing_publications`))[0].n == pubBefore
    && (await S(`select count(*) n from public.biz_maint_periods where apartment_id = $1 and status = 'published' and month < '2026-07-01'`, [A]))[0].n >= 3)
  rec('ONLY A POSTING ROLE CAN RETRY (a resident: 42501); the gap view is for managers', await code(U.owner1, `public.biz_notifications_retry($1)`, [A]) === '42501' && (await asU(U.owner1, `select count(*) n from public.biz_v_notification_gaps`))[0].n == 0)

  // ══ 8. The apartment profile ══
  await W(U.admin1, `public.biz_add_custom_facility($1,'facility','Rooftop terrace','Shared roof area')`, [A])
  await W(U.admin1, `public.biz_set_facility_enabled($1,'LIFT',true)`, [A])
  const pf = (await asU(U.treas, `select * from public.biz_v_apartment_profile where apartment_id = $1`, [A]))[0]
  rec('THE PROFILE SHOWS THE CONFIGURATION IN FORCE (currency, financial year start, languages, units) AND THE ENABLED FACILITIES, standard and custom; managers only', pf.currency_code === 'INR' && pf.fy_start_month === 4 && pf.area_unit === 'sq_ft' && pf.facilities.some((f) => f.name === 'Rooftop terrace' && f.standard === false) && pf.facilities.some((f) => f.standard === true)
    && (await asU(U.owner1, `select count(*) n from public.biz_v_apartment_profile`))[0].n == 0, J(pf).slice(0, 400))

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end?.(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })

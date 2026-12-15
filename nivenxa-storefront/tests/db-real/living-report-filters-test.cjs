/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Package 7j: report filters, source records and budget against actual. The filtered entries must agree with the unfiltered report lines and with the spending
// view, a flat or block of another apartment must be refused, residents and other apartments' managers must be refused by all three functions, every source link
// must be an authoritative one, and the budget comparison must use the approved budget only, spread with the 6l cumulative rounding, against recognised operating
// spending (capital, drafts, advances and deposits apart). LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-report-filters-test.cjs [results.json]
const fs = require('fs')
const path = require('path')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const BLK = { T1: 'b1000000-0000-4000-8000-000000000001', T2: 'b2000000-0000-4000-8000-000000000002', BX: 'b3000000-0000-4000-8000-000000000003' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const R = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const S = async (sql, p) => (await c.query(sql, p)).rows
const code = async (u, sql, p) => { try { await W(u, sql, p); return null } catch (e) { return e.code } }
const ENT = 'public.biz_report_entries($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)'
const ent = (u, ap, metric, from, to, o = {}) => W(u, ENT, [ap, metric, from, to, o.flat ?? null, o.block ?? null, o.category ?? null, o.status ?? null, o.limit ?? 500, o.offset ?? 0])

;(async () => {
  c = await createDb(BASE, 'rf_reporting')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Filter Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 5).toUpperCase(), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7j')
  if (at < 0) throw new Error('package 7j is not in the manifest')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  // blocks: 101 in T1, 102 in T2 (apartment A); 201 in BX (apartment B)
  for (const [id, ap, cd] of [[BLK.T1, A, 'T1'], [BLK.T2, A, 'T2'], [BLK.BX, B, 'BX']]) await c.query('insert into public.fnd_blocks (id, apartment_id, code, name) values ($1,$2,$3,$3)', [id, ap, cd])
  for (const [f, ap, b] of [[FL[101], A, BLK.T1], [FL[102], A, BLK.T2], [FL[201], B, BLK.BX]]) await c.query('insert into public.fnd_flat_details (flat_id, apartment_id, block_id) values ($1,$2,$3) on conflict (flat_id) do update set block_id = excluded.block_id', [f, ap, b])
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])

  // An approved budget for July to September (Lift 10,000 and Electricity 6,000 over 3 months), and a draft for October that is never applied.
  const bud = await W(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-07-01', 3, 'monthly', 'equal', null, J([{ category: 'LIFT', amount: 10000 }, { category: 'ELECTRICITY', amount: 6000 }]), 'quarter budget', 'budget approved at the general meeting'])
  await W(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [bud, true, 'approved after review', true]); await W(U.admin1, 'public.biz_apply_change($1,$2)', [bud, true])
  const draft = await W(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-10-01', 3, 'monthly', 'equal', null, J([{ category: 'LIFT', amount: 99000 }]), 'next quarter', 'next quarter budget waiting for approval'])

  const spend = async (ap, who, cat, amt, on, treat = 'operating') => {
    const e = await W(who, `public.biz_create_expense($1,$2,null,'Vendor','${cat} work',$3,$4,$4,$5,'bank',null,null)`, [ap, cat, amt, on, treat])
    await W(who, 'public.biz_submit_expense($1)', [e]); await W(who, `public.biz_decide_recovery($1,'none')`, [e])
    await W(ap === A ? U.admin1 : U.other, 'public.biz_approve_expense($1)', [e]); await W(who, 'public.biz_recognise_expense($1)', [e]); return e }
  const lift1 = await spend(A, U.treas, 'LIFT', 9000, '2026-07-10'); await spend(A, U.treas, 'LIFT', 1000, '2026-07-20'); await spend(A, U.treas, 'ELECTRICITY', 6400, '2026-07-25')
  const hk = await spend(A, U.treas, 'HOUSEKEEPING', 1800, '2026-08-03'); await spend(A, U.treas, 'MAINTENANCE_REPAIR', 42000, '2026-09-02', 'capital')
  await W(U.treas, `public.biz_void_expense($1,'entered twice','2026-09-05')`, [hk])
  await spend(B, U.other, 'LIFT', 777, '2026-07-11')
  const pay = (ap, who, key, flat, amt, date) => W(who, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null)`, [ap, key, date, FL[flat], amt])
  await pay(A, U.treas, 'p-101', 101, 5000, '2026-07-15'); await pay(A, U.treas, 'p-102', 102, 3000, '2026-07-16'); await pay(B, U.other, 'p-201', 201, 777, '2026-07-17')
  rec('SETUP: an approved quarter budget, a draft budget, six expenses (one capital, one voided), three payments, two apartments with blocks', true)

  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE creates no table and changes no financial record', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0)
  let again = null; try { await c.query(readMigration(pk[at].file)) } catch (e) { again = e.message }
  rec('A SECOND RUN is refused', /already been applied/.test(String(again)), again)
  const FN = ['public.biz_report_entries(uuid,text,date,date,uuid,uuid,text,text,integer,integer)', 'public.biz_report_source(uuid,uuid)', 'public.biz_report_budget(uuid,date,date)']
  const pv = await S(`select f, has_function_privilege('anon', f, 'EXECUTE') a, has_function_privilege('authenticated', f, 'EXECUTE') g from unnest($1::text[]) f`, [FN])
  rec('PRIVILEGES: signed-in users may call the three functions; anonymous users may not', pv.every((x) => !x.a && x.g), J(pv))

  // ── 1. Filters ──
  const all = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30')
  const old = await W(U.treas, `public.biz_financial_report_lines($1,'expenditure','2026-07-01','2026-09-30',500,0)`, [A])
  rec('NO FILTER = THE EXISTING REPORT LINES: same number of lines, same total, same transactions', num(all.total_lines) === num(old.total_lines) && num(all.total_amount) === num(old.total_amount)
    && J(all.lines.map((l) => l.txn_id + l.amount).sort()) === J(old.lines.map((l) => l.txn_id + l.amount).sort()), J({ n: [all.total_lines, old.total_lines], t: [all.total_amount, old.total_amount] }))
  const spendRows = await R(U.treas, `select coalesce(sum(amount), 0)::numeric s from public.biz_v_report_spending where apartment_id = $1 and month between '2026-07-01' and '2026-09-01'`, [A])
  rec('AGREEMENT WITH THE SPENDING VIEW: the unfiltered expenditure total equals the view\'s total for the same months', num(all.total_amount) === num(spendRows[0].s), J([all.total_amount, spendRows[0].s]))
  const sumBy = (arr) => arr.reduce((s, x) => s + num(x.amount), 0)
  rec('TOTALS AGREE: by month and by category each add up to the filtered total', sumBy(all.by_month) === num(all.total_amount) && sumBy(all.by_category) === num(all.total_amount), J(all.by_month) + J(all.by_category))
  const lift = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { category: 'LIFT' })
  rec('CATEGORY FILTER: Lift shows the two Lift expenses, 10,000, and nothing from the other apartment', num(lift.total_amount) === 10000 && lift.lines.every((l) => l.category === 'LIFT') && !lift.lines.some((l) => num(l.amount) === 777), J(lift))
  const rev = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { status: 'reversed' }), act = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { status: 'active' })
  rec('STATUS FILTER: "reversed" shows the voided housekeeping expense and its void (net 0); "active" leaves both out; together they make the whole',
    rev.lines.every((l) => l.category === 'HOUSEKEEPING') && rev.lines.length === 2 && num(rev.total_amount) === 0 && !act.lines.some((l) => l.category === 'HOUSEKEEPING') && num(act.total_lines) + num(rev.total_lines) === num(all.total_lines), J(rev) + J(act.total_lines))
  const adv = await ent(U.treas, A, 'advances_received', '2026-07-01', '2026-09-30'), f101 = await ent(U.treas, A, 'advances_received', '2026-07-01', '2026-09-30', { flat: FL[101] })
  const t2 = await ent(U.treas, A, 'advances_received', '2026-07-01', '2026-09-30', { block: BLK.T2 })
  rec('FLAT AND BLOCK FILTERS: advances received are 8,000 for the apartment, 5,000 for flat 101 and 3,000 for block T2 (flat 102); by_flat adds up',
    num(adv.total_amount) === 8000 && num(f101.total_amount) === 5000 && f101.lines.every((l) => l.flat_no === '101') && num(t2.total_amount) === 3000 && t2.lines.every((l) => l.block === 'T2') && sumBy(adv.by_flat) === 8000, J([adv.total_amount, f101.total_amount, t2.total_amount, adv.by_flat]))
  const fexp = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { flat: FL[101] })
  rec('A FLAT FILTER ON APARTMENT-WIDE SPENDING returns no lines (expenses belong to no flat) rather than the whole apartment', num(fexp.total_lines) === 0, J(fexp.total_lines))
  rec('ANOTHER APARTMENT\'S FLAT OR BLOCK IS REFUSED (42501), not silently ignored',
    (await code(U.treas, ENT, [A, 'advances_received', '2026-07-01', '2026-09-30', FL[201], null, null, null, 50, 0])) === '42501' && (await code(U.treas, ENT, [A, 'advances_received', '2026-07-01', '2026-09-30', null, BLK.BX, null, null, 50, 0])) === '42501')
  rec('BAD INPUT IS REFUSED (22023): unknown figure, unknown status, lower-case category, dates the wrong way round',
    (await code(U.treas, ENT, [A, 'everything', '2026-07-01', '2026-09-30', null, null, null, null, 50, 0])) === '22023' && (await code(U.treas, ENT, [A, 'billed', '2026-07-01', '2026-09-30', null, null, null, 'some', 50, 0])) === '22023'
    && (await code(U.treas, ENT, [A, 'expenditure', '2026-07-01', '2026-09-30', null, null, 'lift', null, 50, 0])) === '22023' && (await code(U.treas, ENT, [A, 'billed', '2026-09-30', '2026-07-01', null, null, null, null, 50, 0])) === '22023')
  const p1 = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { limit: 2, offset: 0 }), p2 = await ent(U.treas, A, 'expenditure', '2026-07-01', '2026-09-30', { limit: 2, offset: 2 })
  rec('PAGES: totals describe the whole filtered set on every page; pages do not repeat lines', num(p1.total_amount) === num(all.total_amount) && p1.lines.length === 2 && J(p1.lines) !== J(p2.lines) && num(p2.total_lines) === num(all.total_lines))

  // ── 2. Who may ask ──
  for (const [label, u] of [['an owner (resident) of the apartment', U.owner1], ['the other apartment\'s administrator', U.other]]) {
    const codes = [await code(u, ENT, [A, 'advances_received', '2026-07-01', '2026-09-30', null, null, null, null, 50, 0]), await code(u, 'public.biz_report_source($1,$2)', [A, all.lines[0].txn_id]), await code(u, 'public.biz_report_budget($1,$2,$3)', [A, '2026-07-01', '2026-09-30'])]
    rec(`REFUSED: ${label} gets 42501 from all three functions`, codes.every((x) => x === '42501'), J(codes))
  }
  const bTxn = (await S(`select t.id from public.fnd_ledger_transactions t where t.apartment_id = $1 limit 1`, [B]))[0].id
  rec('A TRANSACTION OF ANOTHER APARTMENT is "not found" (P0002) to this apartment\'s manager, without revealing it', (await code(U.treas, 'public.biz_report_source($1,$2)', [A, bTxn])) === 'P0002')

  // ── 3. Source records ──
  const liftTx = (await S(`select recognised_txn_id id from public.biz_expenses where id = $1`, [lift1]))[0].id
  const s1 = await W(U.treas, 'public.biz_report_source($1,$2)', [A, liftTx])
  rec('SOURCE OF AN EXPENSE POSTING: the expense itself (category, amount, vendor), its approval history and its documents list, linked through its own source id',
    s1.source.available && s1.source.kind === 'expense' && s1.source.record.category === 'LIFT' && num(s1.source.record.amount) === 9000 && s1.source.record.id === lift1 && s1.source.approvals.length >= 1 && Array.isArray(s1.source.documents) && s1.entries.length >= 2, J(s1))
  rec('NO STORAGE PATH in the source record or its documents', !J(s1).includes('storage_path'))
  const voidTx = (await S(`select void_txn_id id, recognised_txn_id r from public.biz_expenses where id = $1`, [hk]))[0]
  const s2 = await W(U.treas, 'public.biz_report_source($1,$2)', [A, voidTx.id]), s2o = await W(U.treas, 'public.biz_report_source($1,$2)', [A, voidTx.r])
  rec('REVERSAL LINKS: the void names the posting it reverses and leads to the same expense; the original names the void that reversed it',
    s2.reverses && s2.reverses.txn_id === voidTx.r && s2.source.record.id === hk && s2o.reversed_by.some((z) => z.txn_id === voidTx.id), J({ s2: s2.reverses, by: s2o.reversed_by }))
  const payTx = (await S(`select txn_id from public.biz_resident_payments where apartment_id = $1 and flat_id = $2`, [A, FL[101]]))[0].txn_id
  const s3 = await W(U.treas, 'public.biz_report_source($1,$2)', [A, payTx])
  rec('SOURCE OF A PAYMENT: the resident payment of flat 101 (5,000), found through the payment\'s own link to the transaction', s3.source.available && s3.source.kind === 'resident_payment' && s3.source.record.flat === '101' && num(s3.source.record.amount) === 5000, J(s3.source))
  const anyNull = (await S(`select id from public.fnd_ledger_transactions where apartment_id = $1 and source_type is null limit 1`, [A]))[0]
  if (anyNull) { const s4 = await W(U.treas, 'public.biz_report_source($1,$2)', [A, anyNull.id]); rec('A POSTING THAT NAMES NO RECORD says so (not_linked) instead of guessing', !s4.source.available && s4.source.reason === 'not_linked', J(s4.source)) }
  // a posting whose kind keeps no record: simulate by reading the function's reason for prepaid release on a synthetic row is not possible without writing; the reason list is checked in the definition
  const def = (await S(`select pg_get_functiondef('public.biz_report_source(uuid,uuid)'::regprocedure) d`))[0].d
  rec('POSTINGS WITH NO SOURCE RECORD (advance applied, advance refund, prepaid release) are reported as "no_source_record"', /'advance_application', 'advance_refund', 'prepaid_release'\) then 'no_source_record'/.test(def))

  // ── 4. Budget against actual ──
  const b = await W(U.treas, 'public.biz_report_budget($1,$2,$3)', [A, '2026-06-01', '2026-09-30'])
  const cat = (k) => b.categories.find((x) => x.category === k), mon = (m) => b.by_month.find((x) => String(x.month).slice(0, 10) === m)
  rec('APPROVED BUDGET ONLY: one approved budget in range; the draft (99,000) is listed apart and counted nowhere',
    b.has_approved_budget && b.budgets.length === 1 && b.drafts.length === 1 && b.drafts[0].request_id === draft && num(b.overall.budget) === 16000, J({ budgets: b.budgets, drafts: b.drafts, overall: b.overall }))
  rec('CUMULATIVE ROUNDING: Lift 10,000 over 3 months is 3,333.33 + 3,333.34 + 3,333.33 and adds up exactly',
    num(mon('2026-07-01').budget) === 3333.33 + 2000 && num(mon('2026-08-01').budget) === 3333.34 + 2000 && num(mon('2026-09-01').budget) === 3333.33 + 2000 && num(cat('LIFT').budget) === 10000, J(b.by_month))
  rec('NO APPROVED BUDGET IS NOT ZERO: June has no budget (null), and is marked not covered', mon('2026-06-01').budget === null && mon('2026-06-01').covered === false, J(mon('2026-06-01')))
  rec('LIFT: budget 10,000, actual 10,000, remaining 0, utilisation 100%', num(cat('LIFT').actual_in_budget_months) === 10000 && num(cat('LIFT').remaining) === 0 && num(cat('LIFT').utilisation) === 100 && num(cat('LIFT').over_budget) === 0, J(cat('LIFT')))
  rec('ELECTRICITY: budget 6,000, actual 6,400, over budget by 400, remaining −400, utilisation 106.7%', num(cat('ELECTRICITY').over_budget) === 400 && num(cat('ELECTRICITY').remaining) === -400 && num(cat('ELECTRICITY').utilisation) === 106.7, J(cat('ELECTRICITY')))
  rec('UNBUDGETED HEADING: housekeeping is shown as not budgeted, with no budget figure (its 1,800 was voided, net 0)', !cat('HOUSEKEEPING') || (cat('HOUSEKEEPING').budgeted === false && cat('HOUSEKEEPING').budget === null), J(cat('HOUSEKEEPING')))
  rec('CAPITAL APART: the 42,000 capital repair is not in actual spending and is reported separately', num(b.capital) === 42000 && !b.categories.some((x) => x.category === 'MAINTENANCE_REPAIR' && num(x.actual) !== 0), J({ capital: b.capital, cats: b.categories }))
  rec('ACTUAL = RECOGNISED OPERATING SPENDING: the overall actual equals the spending view\'s operating total for the same months', num(b.overall.actual_all) === num((await R(U.treas, `select coalesce(sum(amount), 0)::numeric s from public.biz_v_report_spending where apartment_id = $1 and kind = 'operating' and month between '2026-06-01' and '2026-09-01'`, [A]))[0].s), J(b.overall))
  rec('OVERALL: budget 16,000, actual against it 16,400, over by 400, advances (8,000) not counted anywhere', num(b.overall.actual_budgeted) === 16400 && num(b.overall.over_budget) === 400 && num(b.overall.actual_all) === 16400, J(b.overall))
  rec('CASH PAID is a separate figure: the bank-funded expenses were paid when recorded (Lift 10,000 paid)', num(cat('LIFT').paid) === 10000, J(cat('LIFT')))
  const bB = await W(U.other, 'public.biz_report_budget($1,$2,$3)', [B, '2026-07-01', '2026-09-30'])
  rec('AN APARTMENT WITH NO BUDGET: "no approved budget" (null overall budget, every month uncovered), its spending still shown', !bB.has_approved_budget && bB.overall.budget === null && bB.by_month.every((m) => m.budget === null) && num(bB.overall.actual_all) === 777, J(bB.overall))

  // ── 5. Switches and verification ──
  const dir = path.join(__dirname, '../../supabase/proposed/')
  const ex = (f) => c.query(fs.readFileSync(dir + f, 'utf8'))
  await ex('report-filters-forward-recovery.sql'); await ex('report-filters-forward-recovery.sql')
  const off = await S(`select bool_or(has_function_privilege('authenticated', f, 'EXECUTE')) g from unnest($1::text[]) f`, [FN])
  await ex('report-filters-forward-recovery-reenable.sql')
  const on = await S(`select bool_and(has_function_privilege('authenticated', f, 'EXECUTE')) g from unnest($1::text[]) f`, [FN])
  rec('SWITCH: the forward recovery (run twice) closes the three functions and the re-enable opens them again', off[0].g === false && on[0].g === true, J({ off, on }))
  const post = await S(fs.readFileSync(dir + 'report-filters-post-deploy-verification.sql', 'utf8'))
  rec('POST-DEPLOYMENT VERIFICATION passes', post[0].status === 'PASS', J(post.filter((x) => x.status === 'FAIL')))
  const cum = await S(fs.readFileSync(dir + 'cumulative-verification.sql', 'utf8'))
  rec('CUMULATIVE VERIFICATION passes with 7j installed', cum[0].status === 'PASS', J(cum.filter((x) => x.status === 'FAIL')))
  const RECON = fs.readFileSync(dir + 'financial-acceptance-reconciliation.sql', 'utf8')
  const rc = await S(RECON)
  rec('FINANCIAL RECONCILIATION still passes', rc.filter((x) => x.status === 'FAIL').length === 0, J(rc.filter((x) => x.status === 'FAIL')))

  await c.end()
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ test: 'living-report-filters', passed: results.length - fails, total: results.length, results }, null, 2))
  process.exit(fails ? 1 : 0)
})().catch(async (e) => { console.error('ERROR', e); try { await c?.end() } catch { /* ignore */ } process.exit(2) })

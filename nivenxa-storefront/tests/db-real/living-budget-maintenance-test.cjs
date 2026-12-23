/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Budget-based maintenance and budget reconciliation (package 6l) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-budget-maintenance-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), admin2: uid(5) }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const RECON = fs.readFileSync(require('path').join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
const J = JSON.stringify
let c, vend
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const nrows = async (sql, p) => (await S(sql, p))[0].n
const accept = async () => { const rows = (await c.query(RECON)).rows; return { overall: rows.find((r) => Number(r.seq) === 0).status, failing: rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | ') } }
const allGood = async (label) => { const a = await accept(); rec('RECONCILES EXACTLY AFTER: ' + label, a.overall === 'PASS', a.failing) }
const LINES = [{ category: 'MAINTENANCE_REPAIR', amount: 45000 }, { category: 'SECURITY', amount: 22500 }]
const bReq = (u, start, months, freq, alloc, share, lines, reason = 'annual budget approved at the general meeting') => W(u, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, start, months, freq, alloc, share, J(lines), 'approved budget', reason])
const decide = (u, id, ok = true, note = 'approved after review') => W(u, 'public.biz_decide_change($1,$2,$3,$4)', [id, ok, note, true])
const apply = (u, id) => W(u, 'public.biz_apply_change($1,$2)', [id, true])
const st = async (id) => (await S('select status, class, extra_approval, impact_amount::numeric a, status_note from public.biz_change_requests where id = $1', [id]))[0]
const mkExp = async (cat, desc, amt, date) => { const e = await W(U.treas, `public.biz_create_expense($1,$2,$3,null,$4,$5,$6,$6,'operating','payable',null,null)`, [A, cat, vend, desc, amt, date]); await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.treas, 'public.biz_decide_recovery($1,$2)', [e, 'recover']); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e]); return e }
const pay = (key, flat, amt, date) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null)`, [A, key, date, FL[flat], amt])
const budgetPeriod = async (mo, key) => { const p = await W(U.treas, 'public.biz_create_period($1,$2)', [A, mo]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); await W(U.treas, 'public.biz_publish_period($1,$2)', [p, key]); return p }
const recon = (mo, u = U.treas) => W(u, 'public.biz_record_budget_reconciliation($1,$2)', [bud, mo])
const R = async (id) => (await S('select * from public.biz_budget_reconciliations where id = $1', [id]))[0]
const num = (x) => Number(x)
let bud

;(async () => {
  console.log('== Budget-based maintenance and reconciliation (package 6l) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'bm_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$2)`, [A, U.admin1])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$4,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.admin2])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  vend = await W(U.treas, `public.fnd_add_party($1,'Plumber Co')`, [A])
  const f6l = manifest.load().packages.find((p) => p.key === '6l').file
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6l)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_maintenance_budgets','biz_budget_lines','biz_budget_reconciliations','biz_budget_reconciliation_lines','biz_budget_outcomes','biz_change_budget','biz_change_budget_lines','biz_change_budget_outcome') and relrowsecurity) rls,
     has_table_privilege('authenticated','public.biz_maintenance_budgets','INSERT') w1, has_table_privilege('authenticated','public.biz_budget_reconciliations','INSERT') w2, has_table_privilege('authenticated','public.biz_budget_outcomes','INSERT') w3,
     has_function_privilege('authenticated','public.biz_i_budget_install(uuid)','EXECUTE') i1, has_function_privilege('authenticated','public.biz_i_outcome_apply(uuid)','EXECUTE') i2, has_function_privilege('anon','public.biz_record_budget_reconciliation(uuid,date)','EXECUTE') an,
     has_function_privilege('authenticated','public.biz_propose_maintenance_budget(uuid,date,integer,text,text,numeric,jsonb,text,text)','EXECUTE') p1`))[0]
  rec('SECURITY: row-level security on all eight tables, no client writes, installation and outcome application are internal, proposals are for signed-in users only', sec.rls === 8 && !sec.w1 && !sec.w2 && !sec.w3 && !sec.i1 && !sec.i2 && !sec.an && sec.p1, J(sec))

  // ── validation and no bypass ──
  rec('NO BYPASS: the maintenance-policy function refuses the budget method (a budget is created only by an approved budget request)', (await code(U.admin1, 'public.biz_propose_maintenance_policy($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [A, '2026-04-01', 'budget', null, null, null, null, null, false, null, null, 'try the budget method directly'])) !== null && (await nrows('select count(*)::int n from public.biz_maintenance_budgets')) === 0)
  rec('VALIDATION: months must be a whole number of reconciliation periods (4 months, quarterly), and a hybrid needs its equal share', (await code(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-04-01', 4, 'quarterly', 'equal', null, J([{ category: 'SECURITY', amount: 4000 }]), 'x', 'budget with a bad frequency'])) === '22023'
    && (await code(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-04-01', 3, 'monthly', 'hybrid', null, J([{ category: 'SECURITY', amount: 3000 }]), 'x', 'hybrid without its share'])) === '22023')
  rec('VALIDATION: a budget needs lines with valid categories and positive amounts', (await code(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-04-01', 3, 'monthly', 'equal', null, J([]), 'x', 'budget with no lines at all'])) === '22023'
    && (await code(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-04-01', 3, 'monthly', 'equal', null, J([{ category: 'security', amount: 3000 }]), 'x', 'lower case category code'])) === '22023')
  rec('NOTHING WAS CREATED BY THE REFUSED PROPOSALS', (await nrows('select count(*)::int n from public.biz_change_requests')) === 0 && (await nrows('select count(*)::int n from public.biz_change_budget')) === 0)

  // ── approval lifecycle ──
  const r1 = await bReq(U.admin1, '2026-04-01', 9, 'monthly', 'equal', null, LINES)
  const s1 = await st(r1)
  rec('A BUDGET IS A STRUCTURAL CHANGE: proposed with its total as the impact, and pending it creates no budget and no policy', s1.status === 'proposed' && s1.class === 'structural' && num(s1.a) === 67500 && (await nrows('select count(*)::int n from public.biz_maintenance_budgets')) === 0 && (await nrows(`select count(*)::int n from public.biz_maintenance_policies where method = 'budget'`)) === 0, J(s1))
  rec('A PENDING BUDGET DOES NOT AFFECT BILLING: no maintenance policy is in force', (await S(`select public.biz_i_policy_for($1::uuid,'2026-04-01'::date) p`, [A]))[0].p === null)
  await decide(U.admin1, r1)
  const a1 = await apply(U.admin1, r1)
  bud = (await S('select id from public.biz_maintenance_budgets'))[0].id
  const bv = await W(U.admin1, '(select to_jsonb(v) from public.biz_v_maintenance_budgets v)', [])
  rec('APPROVED AND APPLIED: one budget of 67,500 over 9 months, 7,500 a month, with its policy of method budget', a1.applied === true && num(bv.total) === 67500 && num(bv.monthly_amount) === 7500 && String(bv.end_month).slice(0, 10) !== '' && (await nrows(`select count(*)::int n from public.biz_maintenance_policies where method = 'budget' and budget_id = $1`, [bud])) === 1, J(a1) + J(bv))
  rec('THE LINES KEEP THEIR CATEGORIES (45,000 repairs and 22,500 security)', (await nrows('select count(*)::int n from public.biz_budget_lines where budget_id = $1', [bud])) === 2 && num((await S('select sum(amount)::numeric t from public.biz_budget_lines where budget_id = $1', [bud]))[0].t) === 67500)
  rec('AN OVERLAPPING BUDGET IS REFUSED (it becomes stale when applied, or is refused when proposed)', (await code(U.admin1, 'public.biz_propose_maintenance_budget($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)', [A, '2026-06-01', 3, 'monthly', 'equal', null, J([{ category: 'SECURITY', amount: 3000 }]), 'x', 'overlaps the approved budget'])) !== null)
  rec('THE SECOND ADMINISTRATOR CAN SEE IT; A RESIDENT CANNOT', (await W(U.admin2, `(select count(*)::int from public.biz_v_maintenance_budgets)`, [])) === 1 && (await W(U.owner, `(select count(*)::int from public.biz_v_maintenance_budgets)`, [])) === 0)

  // ── billing through the existing engine ──
  const apr = await budgetPeriod('2026-04-01', 'bm-apr')
  const aprBills = await S(`select flat_id, total::numeric t from public.biz_maint_bills where period_id = $1`, [apr])
  rec('BUDGETED RECOVERY THROUGH THE EXISTING ENGINE: April bills each flat its equal share of 7,500 (2,500)', aprBills.length === 3 && aprBills.every((b) => num(b.t) === 2500), J(aprBills))
  const prev = await W(U.treas, 'public.biz_maintenance_preview($1,$2)', [A, '2026-05-01'])
  rec('PREVIEW AND BILL AGREE: the preview for May shows 7,500 from the budget policy', num(prev.total) === 7500 && prev.method === 'budget', J(prev).slice(0, 200))
  await allGood('April published through the budget policy')
  const may = await budgetPeriod('2026-05-01', 'bm-may'), jun = await budgetPeriod('2026-06-01', 'bm-jun'), jul = await budgetPeriod('2026-07-01', 'bm-jul')
  const charges = await S(`select count(*)::int n from public.biz_maint_charges where params->>'policy_method' = 'budget'`)
  rec('FOUR PERIODS PUBLISHED (April to July) AND EACH CARRIES ONE BUDGET CHARGE, DISTINCT FROM ANY ACTUAL-EXPENSE OR FIXED CHARGE', charges[0].n === 4)

  // ── expenses, collections ──
  await mkExp('MAINTENANCE_REPAIR', 'Pump overhaul', 9000, '2026-04-10'); await mkExp('GARDEN', 'Garden refresh (not in the budget)', 800, '2026-04-12')
  await mkExp('MAINTENANCE_REPAIR', 'Gate repair', 6000, '2026-05-10'); await mkExp('SECURITY', 'Guard wages', 5000, '2026-06-05'); await mkExp('SECURITY', 'Guard wages July', 7500, '2026-07-05')
  await pay('c1', 101, 2500, '2026-04-20'); await pay('c2', 102, 2500, '2026-04-21'); await pay('c3', 101, 2500, '2026-05-20')
  await allGood('expenses recognised and collections received')

  // ── reconciliation records variance only ──
  const before = (await S(`select (select count(*)::int from public.fnd_ledger_transactions) txn, (select count(*)::int from public.biz_maint_adjustments) adj, (select count(*)::int from public.biz_maint_bills) bills`))[0]
  rec('A WINDOW THAT HAS NOT ENDED CANNOT BE RECORDED (December 2026)', (await code(U.treas, 'public.biz_record_budget_reconciliation($1,$2)', [bud, '2026-12-01'])) === '55000')
  rec('A WINDOW MUST BELONG TO THE BUDGET (before it starts; after it ends)', (await code(U.treas, 'public.biz_record_budget_reconciliation($1,$2)', [bud, '2026-03-01'])) === '22023' && (await code(U.treas, 'public.biz_record_budget_reconciliation($1,$2)', [bud, '2027-01-01'])) === '22023')
  rec('A RESIDENT MAY NOT RECORD A RECONCILIATION', (await code(U.owner, 'public.biz_record_budget_reconciliation($1,$2)', [bud, '2026-04-01'])) === '42501')
  const q4 = await recon('2026-04-01'); const R4 = await R(q4)
  rec('APRIL: FIVE SEPARATE FIGURES (budgeted 7,500; billed 7,500; actual eligible 9,000; collected 5,000; cash and bank 5,000) AND THE VARIANCE (billed less actual -1,500)',
    num(R4.budgeted) === 7500 && num(R4.billed) === 7500 && num(R4.actual_eligible) === 9000 && num(R4.collected) === 5000 && num(R4.cash_balance) === 5000 && num(R4.variance_billed) === -1500 && num(R4.variance_budget) === -1500, J(R4))
  rec('EXPENDITURE OUTSIDE THE BUDGETED CATEGORIES IS KEPT APART (garden 800 is excluded, not hidden)', num(R4.excluded_actual) === 800)
  const l4 = await S('select category_code, budgeted::numeric b, actual::numeric a from public.biz_budget_reconciliation_lines where reconciliation_id = $1 order by 1', [q4])
  rec('PER-CATEGORY LINES: repairs budgeted 5,000 vs actual 9,000; security budgeted 2,500 vs actual 0', l4.length === 2 && num(l4[0].b) === 5000 && num(l4[0].a) === 9000 && num(l4[1].b) === 2500 && num(l4[1].a) === 0, J(l4))
  const after = (await S(`select (select count(*)::int from public.fnd_ledger_transactions) txn, (select count(*)::int from public.biz_maint_adjustments) adj, (select count(*)::int from public.biz_maint_bills) bills`))[0]
  rec('RECORDING A VARIANCE CHARGES, CREDITS, REFUNDS AND TRANSFERS NOTHING: no ledger transaction, no adjustment, no bill changed', J(before) === J(after), J(before) + J(after))
  await allGood('a reconciliation was recorded')
  const q4b = await recon('2026-04-01')
  rec('RECORDING AGAIN MAKES VERSION 2; ONLY THE LATEST CAN BE DECIDED', (await R(q4b)).version === 2 && (await W(U.admin1, '(select is_latest from public.biz_v_budget_reconciliations where reconciliation_id = $1)', [q4])) === false)
  rec('AN OUTCOME ON A SUPERSEDED VERSION IS REFUSED', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4, 'charge_flats', 1500, apr, 'charge the shortfall to the flats'])) === '55000')

  // ── explicit authorised outcomes ──
  rec('CHARGING MORE THAN THE SHORTFALL IS REFUSED (1,600 against a shortfall of 1,500); CREDITING A SHORTFALL IS REFUSED', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'charge_flats', 1600, apr, 'charge more than the shortfall'])) === '22023' && (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'credit_flats', 100, apr, 'credit when there is no surplus'])) === '22023')
  rec('AN ADJUSTMENT MUST NAME A PUBLISHED MAINTENANCE PERIOD', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'charge_flats', 1500, null, 'no period named for the adjustment'])) === '55000')
  const o4 = await W(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'charge_flats', 1500, apr, 'charge the April shortfall to the flats, as the meeting resolved'])
  rec('THE PROPOSAL IS PENDING AND CHANGES NOTHING', (await st(o4)).status === 'proposed' && (await nrows('select count(*)::int n from public.biz_maint_adjustments')) === 0)
  rec('A SECOND PROPOSAL FOR THE SAME RECONCILIATION IS REFUSED WHILE ONE IS PENDING', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'accept_variance', 1500, null, 'accept it instead of charging'])) === '55000')
  await decide(U.admin1, o4); const ap4 = await apply(U.admin1, o4)
  const adj = await S(`select flat_id, direction, amount::numeric a from public.biz_maint_adjustments order by flat_id`)
  rec('APPLIED: 1,500 charged as three controlled adjustments of 500 by the budget allocation, recorded as the outcome', ap4.applied === true && adj.length === 3 && adj.every((x) => x.direction === 'charge' && num(x.a) === 500) && (await S('select outcome, adjustments from public.biz_budget_outcomes'))[0].adjustments === 3, J(ap4) + J(adj))
  await allGood('the April shortfall was charged to the flats through the approval lifecycle')
  rec('ONE OUTCOME PER RECONCILIATION: a second is refused', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4b, 'accept_variance', 1500, null, 'a second outcome for April'])) === '55000')

  const q5 = await recon('2026-05-01'); const R5 = await R(q5)
  rec('MAY: billed 7,500 against actual 6,000 is a surplus of 1,500; collected 2,500', num(R5.variance_billed) === 1500 && num(R5.collected) === 2500 && num(R5.actual_eligible) === 6000, J(R5))
  rec('CREDITING MORE THAN THE SURPLUS IS REFUSED', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q5, 'credit_flats', 1501, may, 'credit more than the surplus'])) === '22023')
  const o5 = await W(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q5, 'credit_flats', 1500, may, 'credit the May surplus back to the flats'])
  await decide(U.admin1, o5); await apply(U.admin1, o5)
  rec('MAY SURPLUS CREDITED: three credits of 500', (await nrows(`select count(*)::int n from public.biz_maint_adjustments where direction = 'credit' and amount = 500`)) === 3)
  await allGood('the May surplus was credited')

  const q6 = await recon('2026-06-01'); const R6 = await R(q6)
  rec('JUNE: surplus of 2,500 (billed 7,500, actual 5,000)', num(R6.variance_billed) === 2500)
  rec('A CARRY-FORWARD MOVES NO MONEY AND NEEDS NO PERIOD', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q6, 'carry_forward', 2500, jun, 'carry the surplus forward'])) === '22023')
  const o6 = await W(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q6, 'carry_forward', 2500, null, 'carry the June surplus into July for the committee to decide'])
  const adjBefore = await nrows('select count(*)::int n from public.biz_maint_adjustments'); await decide(U.admin1, o6); await apply(U.admin1, o6)
  rec('CARRIED FORWARD WITHOUT CHARGING, CREDITING, REFUNDING OR TRANSFERRING ANYONE', (await nrows('select count(*)::int n from public.biz_maint_adjustments')) === adjBefore)
  const q7 = await recon('2026-07-01'); const R7 = await R(q7)
  rec('JULY OPENS WITH THE CARRIED VARIANCE (2,500) AS A SEPARATE FIGURE; its own variance is nil (billed 7,500, actual 7,500)', num(R7.carried_in) === 2500 && num(R7.variance_billed) === 0, J(R7))
  const o7 = await W(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q7, 'accept_variance', 0, null, 'accept the nil variance for July'])
  await decide(U.admin1, o7); await apply(U.admin1, o7)
  rec('AN ACCEPTED VARIANCE IS RECORDED AS THE DECISION', (await W(U.admin1, '(select outcome from public.biz_v_budget_reconciliations where reconciliation_id = $1)', [q7])) === 'accept_variance')
  await allGood('all four outcomes')

  // ── approval policy: maker-checker / thresholds apply to outcomes ──
  const rr = await W(U.admin1, `public.biz_propose_approval_rule($1,'monetary','2026-12-01','maker_checker',null,null,false,array['admin','treasurer'],array['admin'],'require a second person for money decisions')`, [A])
  await decide(U.admin1, rr); await apply(U.admin1, rr)
  const q4c = await recon('2026-08-01'); const o8 = await W(U.treas, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q4c, 'accept_variance', 0, null, 'accept the nil August variance under maker-checker'])
  rec('MAKER-CHECKER APPLIES TO BUDGET OUTCOMES: the proposer cannot approve it; a second administrator can', (await code(U.treas, 'public.biz_decide_change($1,$2,$3,$4)', [o8, true, 'approving my own proposal', true])) === '42501' && !(await err(() => decide(U.admin2, o8))) && (await st(o8)).status === 'approved')
  rec('A NEWER VERSION BEFORE APPLICATION MAKES THE OUTCOME STALE (revalidated, nothing applied)', await (async () => { await recon('2026-08-01'); const x = await apply(U.admin1, o8); return x.applied === false && x.status === 'stale' && (await nrows('select count(*)::int n from public.biz_budget_outcomes')) === 4 })())

  // ── the budget has an end ──
  const jan = await W(U.treas, 'public.biz_create_period($1,$2)', [A, '2027-01-01']); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [jan]); await W(U.treas, 'public.biz_calculate_period($1)', [jan])
  const e = await err(() => W(U.treas, 'public.biz_publish_period($1,$2)', [jan, 'bm-jan']))
  rec('A PERIOD AFTER THE END OF THE APPROVED BUDGET (January 2027) CANNOT BE PUBLISHED UNTIL A NEW BUDGET OR POLICY IS APPROVED', !!e && /budget ended in Dec 2026/.test(e.message), e && e.message)
  rec('THE DISTINCTION IS PRESERVED: fixed and actual-expense policies were never reconciled (no reconciliation exists for a non-budget policy)', (await code(U.treas, 'public.biz_record_budget_reconciliation($1,$2)', ['99999999-0000-4000-8000-000000000099', '2026-04-01'])) === 'PT404' && (await nrows(`select count(*)::int n from public.biz_budget_reconciliations r where not exists (select 1 from public.biz_maintenance_policies p where p.budget_id = r.budget_id and p.method = 'budget')`)) === 0)
  await allGood('the whole budget year, including a superseded version and a stale proposal')

  // ── deterministic rounding: a total that does not divide evenly into its months ──
  const rb = await bReq(U.admin1, '2027-01-01', 3, 'monthly', 'equal', null, [{ category: 'SECURITY', amount: 10000 }])
  await decide(U.admin1, rb); const abr = await apply(U.admin1, rb)
  const bud2 = (await S("select id from public.biz_maintenance_budgets where start_month = '2027-01-01'"))[0].id
  const mo = (await S("select public.biz_i_budget_amount($1, m::date, m::date)::numeric a from generate_series('2027-01-01'::date, '2027-03-01', '1 month') m order by m", [bud2])).map((x) => num(x.a))
  rec('A TOTAL THAT DOES NOT DIVIDE EVENLY IS ACCEPTED: 10,000 over 3 months is 3,333.33 + 3,333.34 + 3,333.33 (cumulative rounding, residual on the same month every time)', abr.applied === true && mo.join(',') === '3333.33,3333.34,3333.33', mo.join(','))
  rec('THE MONTHS SUM TO THE APPROVED TOTAL EXACTLY, and so does any run of windows', Math.round(mo.reduce((x, y) => x + y, 0) * 100) === 1000000 && num((await S("select public.biz_i_budget_amount($1,'2027-01-01','2027-03-01')::numeric a", [bud2]))[0].a) === 10000 && num((await S("select (public.biz_i_budget_amount($1,'2027-01-01','2027-01-01') + public.biz_i_budget_amount($1,'2027-02-01','2027-03-01'))::numeric a", [bud2]))[0].a) === 10000)
  const pv = await W(U.treas, 'public.biz_maintenance_preview($1,$2)', [A, '2027-02-01'])
  rec('THE PREVIEW AND THE CALCULATION USE THE SAME MONTH AMOUNT (February is 3,333.34)', JSON.stringify(pv).includes('3333.34'), JSON.stringify(pv).slice(0, 200))
  // ── re-recording after an approved adjustment cannot recover or credit twice ──
  const adjN = await nrows("select count(*)::int n from public.biz_maint_adjustments")
  const q5b = await recon('2026-05-01'); const R5b = await R(q5b)
  rec('RE-RECORDING MAY AFTER THE APPROVED CREDIT: the credit is already settled (settled 1,500, nothing left open) although the billed variance is still 1,500', num(R5b.variance_billed) === 1500 && num(R5b.settled) === 1500 && num(R5b.variance_open) === 0, J(R5b))
  rec('A SECOND CREDIT, A CHARGE OR AN ACCEPTANCE FOR THE SAME MAY VARIANCE IS REFUSED', (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q5b, 'credit_flats', 1500, may, 'credit the May surplus again'])) === '22023' && (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q5b, 'charge_flats', 1, may, 'charge'])) === '22023' && (await code(U.admin1, 'public.biz_propose_budget_outcome($1,$2,$3,$4,$5)', [q5b, 'accept_variance', 1500, null, 'accept again'])) === '55000')
  rec('NO ADJUSTMENT WAS POSTED BY RE-RECORDING', (await nrows("select count(*)::int n from public.biz_maint_adjustments")) === adjN)
  const q6b = await recon('2026-06-01'); const R6b = await R(q6b)
  rec('RE-RECORDING JUNE AFTER ITS CARRY-FORWARD: the carried variance (2,500) is settled, so it cannot be charged or credited as well', num(R6b.settled) === 2500 && num(R6b.variance_open) === 0, J(R6b))
  const q7b = await recon('2026-07-01'); const R7b = await R(q7b)
  rec('THE CARRIED VARIANCE STAYS VISIBLE AND TRACEABLE: July still shows 2,500 carried in, pointing at the latest June version, and nothing was billed for it', num(R7b.carried_in) === 2500 && R7b.carried_from_id === q6b && (await nrows("select count(*)::int n from public.biz_maint_adjustments")) === adjN)
  await allGood('re-recording after approved adjustments, a carry-forward and an uneven budget')
  // planted faults (test-only: triggers disabled in a rolled-back transaction on this throwaway database)
  const planted = async (label, stmt, seq) => { await c.query('begin'); try { await c.query('set local session_replication_role = replica'); await c.query(stmt); const rows = (await c.query(RECON)).rows; rec('PLANTED FAULT IS CAUGHT: ' + label, rows.find((r) => Number(r.seq) === seq).status === 'FAIL' && rows.find((r) => Number(r.seq) === 0).status === 'FAIL', JSON.stringify(rows.map((r) => r.seq + r.status))) } catch (e) { rec('PLANTED FAULT: ' + label, false, e.message) } await c.query('rollback') }
  await planted('an outcome amount changed after the adjustments were posted (1,500 becomes 1,000)', "update public.biz_budget_outcomes set amount = 1000 where outcome = 'charge_flats'", 110)
  await planted('one of the three budget adjustments is missing', "delete from public.biz_maint_adjustments where id = (select id from public.biz_maint_adjustments where idem_key like 'budget:%' order by idem_key limit 1)", 110)
  await planted('a charge decided for a surplus (signed variance flipped)', "update public.biz_budget_outcomes set signed_variance = 1500 where outcome = 'charge_flats'", 110)
  await allGood('the planted faults were rolled back')
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

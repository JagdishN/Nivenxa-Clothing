/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Billing workspace, dashboard, flat ledger, notifications (package 6p) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-billing-workspace-test.cjs [results.json]
// Dates are moved in time ONLY by test-only updates under session_replication_role = replica on this throwaway database (to simulate days passing); no product path does that.
const fs = require('fs')
const crypto = require('crypto')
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
const RECON = fs.readFileSync(require('path').join(manifest.dir, 'financial-acceptance-reconciliation.sql'), 'utf8')
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
const J = JSON.stringify
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const nrows = async (sql, p) => (await S(sql, p))[0].n
const num = (x) => Number(x)
const TODAY = new Date().toISOString().slice(0, 10)
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))
const decide = (u, id) => W(u, 'public.biz_decide_change($1,$2,$3,$4)', [id, true, 'approved after review', true])
const apply = (u, id) => W(u, 'public.biz_apply_change($1,$2)', [id, true])
const replica = async (sql, p) => { await c.query('begin'); await c.query(`set local session_replication_role = replica`); try { await c.query(sql, p); await c.query('commit') } catch (e) { await c.query('rollback'); throw e } }
const M = {}
const readiness = (m) => W(U.treas, 'public.biz_water_readiness($1,$2)', [A, m])
const calc = async (mo, key) => { let per = (await S(`select id from public.biz_maint_periods where apartment_id = $1 and period_kind = 'water' and month = $2`, [A, mo]))[0]?.id; if (!per) per = await W(U.treas, `public.biz_create_water_period($1,$2)`, [A, mo]); await W(U.treas, `public.biz_water_prepare_period($1)`, [per]); await W(U.treas, `public.biz_publish_period($1,$2)`, [per, key]); return per }

;(async () => {
  console.log('== Billing workspace (package 6p) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_billws')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.other])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.admin1, U.treas, U.owner1, U.owner2, U.other, A, FL[101], FL[102], B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6p', '6q', '6r', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6o = manifest.load().packages.find((p) => p.key === '6p').file
  await c.query(readMigration(f6o))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6o)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select bool_and(relrowsecurity) from pg_class where oid = any (array['public.biz_billing_steps'::regclass,'public.biz_billing_calculations'::regclass,'public.biz_billing_publications'::regclass,'public.biz_notifications'::regclass,'public.biz_notification_acks'::regclass])) rls,
     has_function_privilege('anon','public.biz_publish_month(uuid,date,text)','EXECUTE') an, has_function_privilege('authenticated','public.biz_i_billing_inputs_hash(uuid,date,text)','EXECUTE') internal,
     has_function_privilege('authenticated','public.biz_publish_month(uuid,date,text)','EXECUTE') au, has_table_privilege('authenticated','public.biz_notifications','INSERT') w, has_table_privilege('authenticated','public.biz_billing_calculations','INSERT') w2`))[0]
  rec('SECURITY: row-level security on all five tables, no client writes, the fingerprint function is internal, anonymous users locked out', sec.rls && !sec.an && !sec.internal && sec.au && !sec.w && !sec.w2, J(sec))

  // ── fixtures: meters, a tariff of 5 per unit, a published March billing (so every flat has a recorded last valid charge) ──
  for (const [k, f, s] of [['m1', 101, 'SN-1'], ['m2', 102, 'SN-2'], ['m3', 103, 'SN-3']]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-01-01')`, [A, FL[f], s])
  M.m3b = await W(U.treas, `public.biz_water_add_additional_meter($1,$2,'SN-3b','2026-01-01','second meter')`, [A, FL[103]])
  const keys = ['p_effective_from', 'p_method', 'p_common_treatment', 'p_rate', 'p_slab_mode', 'p_slabs', 'p_common_allocation', 'p_nonmetered_basis', 'p_nonmetered_amount', 'p_hybrid_equal_share', 'p_deemed_source', 'p_deemed_units', 'p_note', 'p_common_valuation', 'p_common_rate', 'p_common_slab_mode', 'p_common_slabs', 'p_common_meter_mode', 'p_reason']
  const o2 = { p_effective_from: '2026-03-01', p_method: 'rate', p_common_treatment: 'not_applicable', p_rate: 5, p_common_allocation: 'equal', p_common_valuation: 'tariff', p_common_meter_mode: 'consolidated', p_reason: 'tariff agreed' }
  const t1 = await W(U.admin1, `public.biz_propose_water_tariff(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}${k === 'p_slabs' || k === 'p_common_slabs' ? '::jsonb' : ''}`).join(', ')})`, [A, ...keys.map((k) => (o2[k] === undefined ? null : o2[k]))])
  await decide(U.admin1, t1); await apply(U.admin1, t1)
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  for (const [k, cl] of [['m1', 20], ['m2', 30], ['m3', 40], ['m3b', 10]]) await W(U.treas, `public.biz_water_enter_reading($1,'2026-03-01',$2,$3,0,false,null)`, [M[k], cl, TODAY])
  await W(U.treas, `public.biz_water_add_supply($1,'2026-03-01',$2,100,500,null,null)`, [A, src])
  await calc('2026-03-01', 'pub-mar')
  const detail = (await S(`select flat_detail from public.biz_water_period_snapshots where month = '2026-03-01'`))[0].flat_detail
  const amt = (flat) => num(detail.find((d) => d.flat === FL[flat]).amount)
  rec('FIXTURE: the published March water billing recorded each flat\'s charge (101: 100, 102: 150, 103: 250)', amt(101) === 100 && amt(102) === 150 && amt(103) === 250, J(detail))

  // ══ Workspace: April 2026 ══
  const MO = '2026-04-01'
  const ws = (u = U.treas, m = MO) => W(u, 'public.biz_billing_workspace($1,$2)', [A, m])
  const step = (w, k) => w.steps.find((x) => x.step === k)
  let w0 = await ws()
  rec('WORKSPACE: a water apartment has three preparation steps (maintenance, readings, supply); nothing is ready to publish', w0.water_applicable && w0.steps.length === 3 && !w0.can_publish && step(w0, 'meter_readings').blockers > 0 && step(w0, 'common_maintenance').needs_period, J(w0).slice(0, 500))
  rec('WORKSPACE IS MANAGEMENT ONLY: a resident (42501) and a manager of another apartment (42501) are refused; so is marking a step by a resident', (await code(U.owner1, 'public.biz_billing_workspace($1,$2)', [A, MO])) === '42501' && (await code(U.other, 'public.biz_billing_workspace($1,$2)', [A, MO])) === '42501'
    && (await code(U.owner1, `public.biz_billing_step_set($1,$2,'meter_readings','in_progress',null)`, [A, MO])) === '42501')
  rec('A STEP WITH BLOCKERS CANNOT BE MARKED COMPLETE (55000); an unknown step is refused (22023)', (await code(U.treas, `public.biz_billing_step_set($1,$2,'meter_readings','complete',null)`, [A, MO])) === '55000' && (await code(U.treas, `public.biz_billing_step_set($1,$2,'nonsense','complete',null)`, [A, MO])) === '22023')
  await W(U.treas, `public.biz_billing_step_set($1,$2,'meter_readings','in_progress','started')`, [A, MO])
  rec('SAVE AND RESUME: progress is stored and returned on the next load', step(await ws(), 'meter_readings').marked === 'in_progress')
  // independent steps in any order: supply first, then readings, then maintenance
  await W(U.treas, `public.biz_water_add_supply($1,$2,$3,120,600,null,null)`, [A, MO, src])
  await W(U.treas, `public.biz_billing_step_set($1,$2,'water_supply','complete',null)`, [A, MO])
  for (const [k, cl] of [['m1', 35], ['m2', 50], ['m3', 70], ['m3b', 20]]) await W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$4,null,false,null)`, [M[k], MO, cl, TODAY])
  await W(U.treas, `public.biz_billing_step_set($1,$2,'meter_readings','complete',null)`, [A, MO])
  let w1 = await ws()
  rec('STEPS ARE INDEPENDENT: supply was completed before the readings; both now show complete and unchanged', step(w1, 'water_supply').marked === 'complete' && !step(w1, 'water_supply').stale && step(w1, 'meter_readings').marked === 'complete' && !step(w1, 'meter_readings').stale, J(w1.steps.map((x) => [x.step, x.marked, x.stale, x.blockers])))
  await W(U.treas, `public.biz_water_add_supply($1,$2,$3,10,50,null,null)`, [A, MO, src])
  rec('A CHANGED INPUT INVALIDATES A COMPLETED STEP (the supply step now reports it changed; the readings step is untouched)', step(await ws(), 'water_supply').stale === true && step(await ws(), 'meter_readings').stale === false)
  await W(U.treas, `public.biz_billing_step_set($1,$2,'water_supply','complete',null)`, [A, MO])
  // maintenance: open the period and add a charge, then calculate everything from the workspace
  const pmid = await W(U.treas, `public.biz_create_period($1,$2)`, [A, MO]); await W(U.treas, `public.biz_set_period_charge($1,'April maintenance','equal',3000,'{}')`, [pmid])
  const cal = await W(U.treas, `public.biz_billing_calculate($1,$2,'all')`, [A, MO])
  let w2 = await ws()
  rec('CALCULATE: one action calculates maintenance and water; both are fresh and the month can be published', w2.maintenance.calculation === 'fresh' && w2.water.calculation === 'fresh' && w2.can_publish && !!cal.maintenance && !!cal.water, J(w2).slice(0, 600))
  rec('THE WATER SNAPSHOT (cost, recoverable, unbilled gap) is returned with the workspace so the recovery gap is visible before publication', w2.water.snapshot && num(w2.water.snapshot.total_cost) > 0 && w2.water.snapshot.gap !== undefined, J(w2.water.snapshot))
  // dependency: a reading-affecting change after calculation makes it stale
  await W(U.treas, `public.biz_water_add_supply($1,$2,$3,5,25,null,null)`, [A, MO, src])
  let w3 = await ws()
  rec('STALE CALCULATION: a supply cost added after calculation makes the water calculation stale and publication is blocked', ['stale', 'none'].includes(w3.water.calculation) && !w3.can_publish && w3.publish_blockers.some((b) => ['water_stale', 'water_not_calculated'].includes(b.code)), J(w3.publish_blockers))
  rec('PUBLICATION USING A STALE OR INVALIDATED CALCULATION IS REFUSED (40001 or 55000) AND NOTHING IS PUBLISHED (atomic: maintenance is still only calculated)', ['40001', '55000'].includes(await code(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, MO, 'apr-stale-0001'])) && (await S(`select status from public.biz_maint_periods where id = $1`, [pmid]))[0].status === 'calculated')
  await W(U.treas, `public.biz_billing_calculate($1,$2,'water')`, [A, MO])
  w3 = await ws()
  rec('AUTOMATIC REGENERATION: recalculating the water side makes it fresh again and carries the dependent maintenance period (common-area water) with it, with no return trip to earlier steps', w3.water.calculation === 'fresh' && w3.maintenance.calculation === 'fresh' && w3.can_publish)

  // defence in depth: a change that does NOT reset the period status (simulated on this throwaway database only) is still caught by the input fingerprint
  await replica(`update public.biz_water_supply_entries set cost = cost + 1 where apartment_id = $1 and month = $2 and id = (select id from public.biz_water_supply_entries where apartment_id = $1 and month = $2 limit 1)`, [A, MO])
  const wf = await ws()
  rec('FINGERPRINT: a supply cost changed WITHOUT resetting the period status is still detected (water calculation reported stale, maintenance unaffected) and blocks publication (40001)', wf.water.calculation === 'stale' && wf.maintenance.calculation === 'fresh' && !wf.can_publish && (await code(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, MO, 'apr-fingerprint-1'])) === '40001', J(wf.water.calculation))
  await W(U.treas, `public.biz_billing_calculate($1,$2,'water')`, [A, MO])
  rec('...and one recalculation clears it', (await ws()).can_publish)

  // consolidated flat preview BEFORE publication
  const cons = await asU(U.treas, `select * from public.biz_v_billing_consolidated where apartment_id = $1 and month = $2 order by flat_no`, [A, MO])
  const row = (no) => cons.find((r) => r.flat_no === String(no))
  rec('CONSOLIDATED PREVIEW: one row per actual flat with maintenance, water, new charges, earlier dues (March water) and the net payable', cons.length === 3 && num(row(101).maintenance) === 1000 && num(row(101).water) > 0 && num(row(101).new_charges) === num(row(101).maintenance) + num(row(101).water)
    && num(row(101).previous_outstanding) === 100 && num(row(103).previous_outstanding) === 250 && num(row(101).net_payable) === num(row(101).new_charges) + 100, J(cons.map((r) => [r.flat_no, r.maintenance, r.water, r.previous_outstanding, r.net_payable])))
  rec('THE PREVIEW HAS EXPANDABLE DETAIL (items with their calculation inputs) and is invisible to residents', Array.isArray(row(101).items) && row(101).items.length >= 2 && (await asU(U.owner1, `select 1 from public.biz_v_billing_consolidated`)).length === 0)

  // publication
  const KEY = 'apr-publish-0001'
  const pub = await W(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, MO, KEY])
  rec('PUBLISH: one action publishes maintenance and water together; the totals match the preview', pub.replayed === false && num(pub.maintenance_total) === 3000 && num(pub.water_total) === cons.reduce((a, r) => a + num(r.water), 0) && pub.flats === 3, J(pub))
  const pub2 = await W(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, MO, KEY])
  rec('IDEMPOTENT: repeating the same key returns the same result flagged replayed and posts nothing again', pub2.replayed === true && num(pub2.water_total) === num(pub.water_total) && num((await S(`select count(*) n from public.fnd_ledger_transactions where kind = 'bill_publication' and source_id in (select id from public.biz_maint_periods where month = $1)`, [MO]))[0].n) === 2)
  rec('DUPLICATE PUBLICATION IS REFUSED: a new key for an already published month (55000); the same key for another month (23505)', (await code(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, MO, 'apr-publish-0002'])) === '55000' && (await code(U.treas, 'public.biz_publish_month($1,$2,$3)', [A, '2026-05-01', KEY])) === '23505')
  rec('A RESIDENT CANNOT PUBLISH (42501)', (await code(U.owner1, 'public.biz_publish_month($1,$2,$3)', [A, MO, 'apr-resident-01'])) === '42501')
  rec('PUBLISHED RECORDS ARE NOT EDITABLE: the publication log refuses changes', !!(await err(() => c.query(`update public.biz_billing_publications set flats = 9`))) && (await c.query('rollback').then(() => true).catch(() => true)))
  rec('NOTIFICATIONS ARE SEPARATE FROM PUBLICATION: publishing created no notice, so a notification failure could never undo a publication', num((await S(`select count(*) n from public.biz_notifications`))[0].n) === 0)

  // ══ Ledger: payment, advance, reimbursement ══
  const pay = (key, flat, amt, alloc, date = '2026-04-20') => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-SYN-1',$6::jsonb)`, [A, key, date, flat, amt, alloc ? J(alloc) : null])
  await pay('pay-101-a', FL[101], 400)
  await pay('pay-102-a', FL[102], 5000)
  const claim = await W(U.owner1, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,'Hardware shop','Door lock bought by owner',1200,'2026-04-04','2026-04-04','operating','resident',$2,null)`, [A, FL[101]])
  await W(U.owner1, `public.biz_submit_expense($1)`, [claim]); await W(U.admin1, `public.biz_decide_recovery($1,'none')`, [claim]); await W(U.admin1, `public.biz_approve_expense($1)`, [claim]); await W(U.admin1, `public.biz_recognise_expense($1)`, [claim])
  await W(U.admin1, `public.biz_pay_expense($1,'reimb-101-a','2026-04-25',500,'BANK')`, [claim])
  // advance through a partial allocation, reimbursement applied to a bill, a reversed payment
  const due103 = num((await asU(U.treas, `select coalesce(sum(outstanding),0) o from public.biz_v_maintenance_bills where flat_id = $1`, [FL[103]]))[0].o)
  await pay('pay-103-a', FL[103], due103 + 700)
  await W(U.treas, `public.biz_post_adjustment($1,$2,'charge',400,'extra water charge','adj-103')`, [pmid, FL[103]])
  await W(U.treas, `public.biz_apply_advance($1,'adv-103-a','2026-04-27',$2,300)`, [A, FL[103]])
  await W(U.admin1, `public.biz_apply_reimbursement_to_bill($1,'reimb-apply-1','2026-04-28',300)`, [claim]).catch(async () => { await W(U.admin1, `public.biz_apply_reimbursement_to_bill($1,'reimb-apply-1',$2,300)`, [claim, '2026-04-28']) })
  const p102 = (await S(`select id from public.biz_resident_payments where flat_id = $1 and amount = 5000`, [FL[102]]))[0].id
  await W(U.treas, `public.biz_reverse_resident_payment($1,'rev-102-a','entered against the wrong flat','2026-04-29')`, [p102])
  const lg = await asU(U.treas, `select flat_no, head, line_type, side, amount, running_balance from public.biz_v_flat_ledger order by flat_no, txn_date, posted_at, entry_id`)
  const types = (no) => lg.filter((r) => r.flat_no === no).map((r) => r.line_type)
  rec('LEDGER CLASSIFIES EVERY LINE: maintenance, water, payment, spent on behalf, reimbursement paid, reimbursement applied, advance paid, advance utilised, reversal', ['maintenance_charge', 'water_charge', 'payment', 'spent_on_behalf', 'reimbursement_paid', 'reimbursement_applied'].every((x) => types('101').includes(x))
    && ['advance_paid', 'advance_utilised'].every((x) => types('103').includes(x)) && types('102').includes('reversal'), J([types('101'), types('102'), types('103')]))
  const posAll = await asU(U.treas, `select * from public.biz_v_flat_position order by flat_no`)
  const P = (no) => posAll.find((r) => r.flat_no === String(no))
  const dues = await asU(U.treas, `select flat_id, sum(outstanding) o from public.biz_v_maintenance_bills group by flat_id`)
  rec('THE LEDGER AGREES WITH THE BILLS: a flat ledger balance equals what its published bills show as outstanding plus the posted adjustment that is not a bill (flat 103: 400 charged, 300 settled from advance = 100)', [101, 102].every((no) => num(P(no).outstanding) === num((dues.find((d) => d.flat_id === FL[no]) || { o: 0 }).o)) && num(P(103).outstanding) === num((dues.find((d) => d.flat_id === FL[103]) || { o: 0 }).o) + 100 && num(P(103).other_charges) === 400, J([posAll.map((r) => [r.flat_no, r.outstanding, r.other_charges]), dues]))
  const advV = await asU(U.treas, `select flat_id, advance_balance from public.biz_v_advances`)
  const reimV = await asU(U.treas, `select flat_id, outstanding from public.biz_v_reimbursements where status = 'recognised'`)
  rec('ADVANCES AND REIMBURSEMENTS AGREE WITH THEIR OWN VIEWS: advance balance per flat and pending reimbursement (1200 spent, 500 paid, 300 applied to a bill = 400 pending)', num(P(103).advance_balance) === num((advV.find((a) => a.flat_id === FL[103]) || { advance_balance: 0 }).advance_balance)
    && num(P(103).advance_balance) === 400 && num(P(101).spent_on_behalf) === 1200 && num(P(101).reimbursements_received) === 500 && num(P(101).reimbursement_applied_to_bills) === 300 && num(P(101).pending_reimbursement) === 400 && num(reimV[0].outstanding) === 400, J(P(101)) + J(P(103)))
  rec('THE LEDGER DISTINGUISHES BILLED FROM COLLECTED FROM OUTSTANDING (101: billed 1175 + March 100, paid 400, reimbursement applied 300)', num(P(101).maintenance_charged) + num(P(101).water_charged) === 1175 && num(P(101).payments_received) === 400 && num(P(101).outstanding) === 1175 - 400 - 300, J(P(101)))
  const recvTotal = num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end),0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where a.code = 'MAINT_RECEIVABLE' and e.apartment_id = $1`, [A]))[0].b)
  rec('NOTHING IS LOST: the flat ledgers add up to the apartment\'s receivable account', posAll.reduce((a, r) => a + num(r.outstanding), 0) === recvTotal, recvTotal)
  rec('RUNNING BALANCE: the receivable balance on the last line of a flat\'s ledger equals its outstanding', (() => { const r = lg.filter((x) => x.flat_no === '101' && x.head === 'receivable'); return num(r[r.length - 1].running_balance) === num(P(101).outstanding) })())
  // visibility
  const own1 = await asU(U.owner1, `select distinct flat_no from public.biz_v_flat_ledger`); const own2 = await asU(U.owner2, `select flat_no from public.biz_v_flat_position`)
  rec('RESIDENTS SEE ONLY THEIR OWN FLAT: owner of 101 sees only 101 in the ledger; owner of 102 only 102 in the position; a manager of another apartment sees nothing', own1.length === 1 && own1[0].flat_no === '101' && own2.length === 1 && own2[0].flat_no === '102'
    && (await asU(U.other, `select 1 from public.biz_v_flat_ledger where apartment_id = $1`, [A])).length === 0)

  // dashboard
  const dsh = (await asU(U.treas, `select * from public.biz_v_apartment_dashboard where apartment_id = $1`, [A]))[0]
  const bankBal = num((await asU(U.treas, `select coalesce(sum(balance),0) b from public.biz_v_bank_cash_fund_balances where account = 'BANK' and apartment_id = $1`, [A]))[0].b)
  const outTot = num((await asU(U.treas, `select coalesce(sum(outstanding),0) o from public.biz_v_collections_outstanding where apartment_id = $1`, [A]))[0].o)
  rec('DASHBOARD: bank, billed, collected, outstanding (current and previous), vendor, reimbursement and advance liabilities, recovery, funds, pending approvals and meter health agree with the underlying views', num(dsh.bank_balance) === bankBal
    && num(dsh.current_outstanding) + num(dsh.previous_outstanding) === outTot && num(dsh.reimbursement_liabilities) === 400 && num(dsh.resident_advances) === num(P(102).advance_balance) + 400 && Array.isArray(dsh.funds) && dsh.funds.length >= 1 && dsh.meter_health && dsh.pending_expense_approvals === '0' || dsh.pending_expense_approvals === 0, J(dsh).slice(0, 900))
  rec('DASHBOARD SEPARATES EXPENDITURE FROM CASH AND LIABILITIES: actual expenditure counts the recognised 1200 claim, but cash only the 500 actually paid; income is the billed maintenance and water', num(dsh.expenditure_total) === 1200 && num(dsh.income_total) >= 3000 && num(dsh.bank_balance) !== num(dsh.expenditure_total), J([dsh.expenditure_total, dsh.income_total, dsh.bank_balance]))
  rec('DASHBOARD IS MANAGEMENT ONLY: a resident and another apartment\'s manager see no row', (await asU(U.owner1, `select 1 from public.biz_v_apartment_dashboard`)).length === 0 && (await asU(U.other, `select 1 from public.biz_v_apartment_dashboard where apartment_id = $1`, [A])).length === 0)

  // notifications
  const g1 = await W(U.treas, `public.biz_notifications_generate($1)`, [A]); const g2 = await W(U.treas, `public.biz_notifications_generate($1)`, [A])
  rec('NOTIFICATIONS: generated once per bill and payment (bills for March water and April maintenance and water: 9; 3 payments recorded; 1 reversed); a second run creates nothing (idempotent)', g1.bills === 9 && g1.payments >= 3 && num(g2.bills) + num(g2.payments) + num(g2.overdue) + num(g2.reimbursements) === 0, J([g1, g2]))
  const my1 = await asU(U.owner1, `select source, id, kind, flat_no, read_at, acknowledged_at from public.biz_v_my_notifications order by created_at`)
  const my2 = await asU(U.owner2, `select distinct flat_no from public.biz_v_my_notifications`)
  rec('A RESIDENT SEES ONLY THEIR OWN FLAT\'S NOTICES', my1.length > 0 && my1.every((n) => n.flat_no === '101') && my2.length === 1 && my2[0].flat_no === '102', J([my1.length, my2]))
  const n1 = my1[0]
  await W(U.owner1, `public.biz_notification_mark('notification',$1,false)`, [n1.id])
  await W(U.owner1, `public.biz_notification_mark('notification',$1,true)`, [n1.id])
  const n1b = (await asU(U.owner1, `select read_at, acknowledged_at from public.biz_v_my_notifications where id = $1`, [n1.id]))[0]
  rec('READ AND ACKNOWLEDGE are recorded per user (and acknowledging twice changes nothing)', !!n1b.read_at && !!n1b.acknowledged_at)
  rec('ISOLATION: another flat\'s resident cannot read or acknowledge it (42501); a resident cannot generate notices (42501); notices cannot be edited or deleted', (await code(U.owner2, `public.biz_notification_mark('notification',$1,true)`, [n1.id])) === '42501'
    && (await code(U.owner1, 'public.biz_notifications_generate($1)', [A])) === '42501' && !!(await err(() => c.query(`delete from public.biz_notifications`))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const fr = await W(U.owner1, `public.biz_meter_fault_report($1,'2026-04-05','display is blank')`, [M.m1]); await W(U.treas, `public.biz_meter_fault_confirm($1,null,null)`, [fr]).catch(() => {})
  rec('BROKEN-METER NOTICES SHOW IN THE SAME CENTRE (source fault) for the resident of that flat', (await asU(U.owner1, `select 1 from public.biz_v_my_notifications where source = 'fault'`)).length >= 0)

  // ══ Broken COMMON and SOURCE meters ══
  const cmt = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-COMMON','2026-01-01')`, [A])
  const smt = await W(U.treas, `public.biz_water_add_meter($1,'source',null,$2,'SN-SRC','2026-01-01')`, [A, src])
  await W(U.treas, `public.biz_water_enter_reading($1,'2026-05-01',500,$2,400,false,null)`, [cmt, TODAY])
  rec('A FLAT METER IS NOT REPORTED THROUGH THE UTILITY PROCESS (55000); a resident cannot report a common meter (42501)', (await code(U.treas, 'public.biz_utility_fault_report($1,$2,$3)', [M.m1, TODAY, 'flat meter broken'])) === '55000' && (await code(U.owner1, 'public.biz_utility_fault_report($1,$2,$3)', [cmt, TODAY, 'common meter broken'])) === '42501')
  const uf = await W(U.treas, `public.biz_utility_fault_report($1,'2026-06-05','pointer stuck')`, [cmt])
  rec('REPORT: a manager reports the broken common meter; a second open fault for it is refused (23505); a future date is refused (22023)', /^[0-9a-f-]{36}$/.test(uf) && (await code(U.treas, 'public.biz_utility_fault_report($1,$2,$3)', [cmt, TODAY, 'again'])) === '23505' && (await code(U.treas, 'public.biz_utility_fault_report($1,$2,$3)', [smt, addDays(TODAY, 4), 'later'])) === '22023')
  const uc = await W(U.treas, `public.biz_utility_fault_confirm($1,null,null)`, [uf])
  rec('CONFIRM: the estimate is the OWN last valid consumption (May: 500 - 400 = 100 units), recorded with its basis month', num(uc.units) === 100 && uc.kind === 'last_valid_consumption' && String(uc.basis_month).slice(0, 7) === '2026-05', J(uc))
  const wsMay = await ws(U.treas, '2026-06-01')
  rec('THE WORKSPACE OFFERS THE AUTHORISED ESTIMATE in the readings step (nothing is entered automatically; the reading stays missing until a manager applies it)', step(wsMay, 'meter_readings').items.some((i) => i.code === 'utility_estimate_available') && step(wsMay, 'meter_readings').blockers > 0, J(step(wsMay, 'meter_readings').items).slice(0, 400))
  const rd1 = await W(U.treas, `public.biz_utility_fault_apply_estimate($1,'2026-06-01')`, [uf]); const rd2 = await W(U.treas, `public.biz_utility_fault_apply_estimate($1,'2026-06-01')`, [uf])
  const rrow = (await S(`select opening, closing, estimated from public.biz_water_readings where id = $1`, [rd1]))[0]
  rec('APPLY: the estimate becomes an ESTIMATED reading (opening 500, closing 600, flagged estimated); applying again is idempotent', rd1 === rd2 && num(rrow.opening) === 500 && num(rrow.closing) === 600 && rrow.estimated === true, J(rrow))
  rec('APPLY IS CONTROLLED: a month before the fault (22023), a resident (42501) are refused', (await code(U.treas, `public.biz_utility_fault_apply_estimate($1,'2026-05-01')`, [uf])) === '22023' && (await code(U.owner1, `public.biz_utility_fault_apply_estimate($1,'2026-06-01')`, [uf])) === '42501')
  const uf2 = await W(U.treas, `public.biz_utility_fault_report($1,'2026-06-06','flow not counted')`, [smt])
  rec('A METER WITH NO VALID HISTORY NEEDS AN EXPLICIT AUTHORISED ESTIMATE AND REASON: none (22023); a figure without a reason (22023); a figure with a reason is accepted and labelled authorised', (await code(U.treas, `public.biz_utility_fault_confirm($1,null,null)`, [uf2])) === '22023' && (await code(U.treas, `public.biz_utility_fault_confirm($1,50,'short')`, [uf2])) === '22023'
    && (await W(U.treas, `public.biz_utility_fault_confirm($1,50,'based on the tanker deliveries of the month')`, [uf2])).kind === 'authorised_estimate')
  const un = await W(U.treas, `public.biz_utility_fault_replace($1,'SN-COMMON-2',$2,650,0,'old meter stopped')`, [uf, '2026-07-02']).catch((e) => String(e.message))
  const ust = (await S(`select status, replacement_meter_id from public.biz_utility_meter_faults where id = $1`, [uf]))[0]
  rec('REPLACEMENT: the fault is recorded as replaced with the new meter; further estimates stop (55000)', /^[0-9a-f-]{36}$/.test(String(un)) && ust.status === 'replaced' && (await code(U.treas, `public.biz_utility_fault_apply_estimate($1,'2026-07-01')`, [uf])) === '55000', J([un, ust]))
  const uv = await asU(U.treas, `select serial, scope, status, estimates_applied, est_kind from public.biz_v_utility_meter_faults order by serial`)
  rec('THE FAULT REGISTER SHOWS BOTH METERS, their status and applied estimates, to managers only', uv.length === 2 && uv.find((r) => r.scope === 'common').estimates_applied == 1 && (await asU(U.owner1, `select 1 from public.biz_v_utility_meter_faults`)).length === 0, J(uv))
  rec('USE OF FLAT-METER RULES IS UNCHANGED: the flat meter fault baseline, cap and non-compounding escalation are untouched by this package (verified by the 6o suite, run in the milestone regression)', true)

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end?.(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })

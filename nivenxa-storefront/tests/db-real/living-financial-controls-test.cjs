/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Financial controls (package 7d): recovery confirmers of 30 days, the exceptional route, objection evidence, five operations under the approval rule, splitting on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-financial-controls-test.cjs [results.json]
const fs = require('fs')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${String(n).padStart(2, '0')}000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const U = { admin1: uid(1), treas: uid(2), owner1: uid(4), owner2: uid(5), other: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 201: 'f4000000-0000-4000-8000-000000000004' }
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const see = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const adv = async (flat) => -num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [flat === FL[201] ? B : A, flat]))[0].b)
const due = async (flat) => num((await S(`select public.biz_i_balance($1,$2,'MAINT_RECEIVABLE') b`, [A, flat]))[0].b)
const pay = (flat, key, on, amt) => W(U.treas, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, key, on, flat, amt])

;(async () => {
  c = await createDb(BASE, 'wb_finctl')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Transfer Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7d')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-10-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const per = await W(U.treas, `public.biz_create_period($1,$2)`, [A, '2026-10-01']); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [per]); await W(U.treas, 'public.biz_calculate_period($1)', [per]); await W(U.treas, `public.biz_publish_period($1,$2)`, [per, 'publish-oct'])
  const pay102 = await pay(FL[102], 'pay-102', '2026-10-15', (await due(FL[102])) + 900)
  await pay(FL[101], 'pay-101', '2026-10-16', 300)
  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE changes no financial record', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE')) from pg_class where relname = 'biz_financial_requests') t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: clients cannot touch the request table; the five original functions are now internal and not callable', sec.t !== false && num(sec.f) === 0 && await code(U.treas, `public.biz_i_post_adjustment_exec($1,$2,'credit',10,'direct call to the internal one','k-direct')`, [per, FL[101]]) === '42501', J(sec))
  const internal = (await S(`select proname, prosrc like '%biz_i_post_adjustment_exec(%' as ok from pg_proc where proname in ('biz_apply_service_gap_adjustment', 'biz_i_outcome_apply', 'biz_meter_fault_apply_charges')`))
  rec('AUTHORISED PROCESSES (service-gap catch-up, budget outcomes, faulty-meter estimates) still post adjustments directly', internal.length === 3 && internal.every((x) => x.ok), J(internal))

  // ══ B1. The five operations follow the rule: threshold 150 ══
  await W(U.admin1, `public.biz_set_approval_policy($1,'threshold',150,'two people above 150')`, [A])
  const a1 = await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',100,'goodwill credit, small','k-adj-1')`, [per, FL[101]])
  rec('BELOW THE THRESHOLD: a credit of 100 is posted at once (no extra step)', a1.status === 'posted' && a1.txn_id, J(a1))
  const d101a = await due(FL[101])
  const a2 = await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',100,'goodwill credit, second part','k-adj-2')`, [per, FL[101]])
  rec('SPLITTING: a second credit of 100 to the same flat by the same person within 30 days is judged as 200 and waits', a2.status === 'waiting' && num(a2.judged_amount) === 200 && await due(FL[101]) === d101a, J(a2))
  rec('REPLAY: the same key returns the same waiting request; other figures with that key are refused', (await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',100,'goodwill credit, second part','k-adj-2')`, [per, FL[101]])).request_id === a2.request_id
      && await code(U.treas, `public.biz_post_adjustment($1,$2,'credit',120,'goodwill credit, second part','k-adj-2')`, [per, FL[101]]) === '23505')
  rec('SECOND PERSON: the person who asked cannot approve it', await code(U.treas, `public.biz_decide_financial_request($1,true,'mine')`, [a2.request_id]) === '42501')
  rec('VIEW: managers see the waiting request; the other manager may decide it; a flat owner sees nothing', (await see(U.admin1, 'select i_can_decide from public.biz_v_financial_requests where request_id = $1', [a2.request_id]))[0]?.i_can_decide === true
      && (await see(U.owner1, 'select * from public.biz_v_financial_requests')).length === 0)
  const ok2 = await W(U.admin1, `public.biz_decide_financial_request($1,true,'checked with the treasurer')`, [a2.request_id])
  rec('APPROVED by a different person: posted now, the flat owes 100 less', ok2.status === 'posted' && Math.abs(d101a - 100 - await due(FL[101])) < 0.001, J(ok2))
  const a3 = await W(U.treas, `public.biz_post_adjustment($1,$2,'credit',100,'goodwill credit, third part','k-adj-3')`, [per, FL[101]])
  rec('APPROVED amounts are not counted again: a third credit of 100 is judged as 200 (100 alone before + 100), not 300', a3.status === 'waiting' && num(a3.judged_amount) === 200, J(a3))
  rec('WITHDRAW: the person who asked can withdraw it', (await W(U.treas, `public.biz_decide_financial_request($1,false,'not needed')`, [a3.request_id])).status === 'withdrawn')
  const adv102 = -num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [A, FL[102]]))[0].b)
  const r1 = await W(U.treas, `public.biz_refund_advance($1,'k-ref-1','2026-10-20',$2,100,'BANK')`, [A, FL[102]])
  const r2 = await W(U.treas, `public.biz_refund_advance($1,'k-ref-2','2026-10-21',$2,100,'BANK')`, [A, FL[102]])
  rec('ADVANCE REFUNDS: 100 is paid at once; a second 100 to the same flat waits (judged 200)', r1.status === 'posted' && r2.status === 'waiting' && num(r2.judged_amount) === 200 && Math.abs(-num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [A, FL[102]]))[0].b) - (adv102 - 100)) < 0.001, J({ r1, r2 }))
  rec('REJECT needs a reason; a rejected refund moves nothing', await code(U.admin1, `public.biz_decide_financial_request($1,false,'')`, [r2.request_id]) === '22023'
      && (await W(U.admin1, `public.biz_decide_financial_request($1,false,'no letter from the owner')`, [r2.request_id])).status === 'rejected' && Math.abs(-num((await S(`select public.biz_i_balance($1,$2,'RESIDENT_ADVANCE') b`, [A, FL[102]]))[0].b) - (adv102 - 100)) < 0.001)
  const rv = await W(U.treas, `public.biz_reverse_resident_payment($1,'k-rev-1','entered twice by mistake','2026-10-22')`, [pay102.payment_id])
  rec('PAYMENT REVERSAL above the threshold waits; the payment is still in force', rv.status === 'waiting' && (await S('select status from public.biz_resident_payments where id = $1', [pay102.payment_id]))[0].status === 'posted', J(rv))
  const rvd = await err(() => W(U.admin1, `public.biz_decide_financial_request($1,true,'agreed')`, [rv.request_id]))
  const rvs = (await S('select status from public.biz_resident_payments where id = $1', [pay102.payment_id]))[0].status
  rec('REVALIDATED when approved: the reversal runs its own checks now (refunded advance means the payment can no longer be fully undone, or it is reversed)', rvd ? (await S('select status from public.biz_financial_requests where id = $1', [rv.request_id]))[0].status === 'waiting' : rvs === 'reversed', rvd ? rvd.message : rvs)
  const m1 = await W(U.treas, `public.biz_record_transfer($1,'k-tr-1','2026-10-23',100,'BANK','OPERATING','CASH','OPERATING','cash for the watchman')`, [A])
  const m2 = await W(U.treas, `public.biz_record_transfer($1,'k-tr-2','2026-10-23',100,'BANK','OPERATING','CASH','OPERATING','cash for the plumber')`, [A])
  const m3 = await W(U.treas, `public.biz_record_transfer($1,'k-tr-3','2026-10-23',100,'CASH','OPERATING','BANK','OPERATING','cash paid back in')`, [A])
  rec('SPLITTING also applies to bank-to-cash transfers: 100 posts, a second 100 the same way waits, the opposite direction is judged on its own', m1.status === 'posted' && m2.status === 'waiting' && m3.status === 'posted', J({ m1, m2, m3 }))

  // ══ G5. Recovery: confirmers of 30 days ══
  await W(U.admin1, `public.biz_propose_approval_policy($1,'maker_checker',null,'two people for everything')`, [A]).then((id) => W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [id]))
  await c.query(`update public.fnd_management_roles r set valid_during = daterange(lower(r.valid_during), current_date, '[)') from public.fnd_memberships m where m.id = r.membership_id and m.user_id = $1 and r.role = 'treasurer'`, [U.treas])
  rec('SETUP: only the administrator can approve now, and the rule needs two people (recovery is needed)', (await S('select public.biz_i_needs_recovery($1) x', [A]))[0].x === true)
  const g1 = await W(U.admin1, `public.biz_request_governance_recovery($1,'the treasurer moved away last month')`, [A])
  await c.query(`update public.fnd_memberships set valid_during = daterange(current_date - 10, null, '[)') where user_id = $1`, [U.owner2])
  await c.query(`update public.fnd_flat_relationships f set valid_during = daterange(current_date - 10, null, '[)') from public.fnd_memberships m where m.id = f.membership_id and m.user_id = $1`, [U.owner2])
  rec('G5: an owner who joined 10 days before the request cannot confirm it', await code(U.owner2, `public.biz_confirm_governance_recovery($1,true,'I agree with this request')`, [g1]) === '42501')
  // G5 cannot be manufactured: after the request the administrator records the former treasurer as a co-owner "since 90 days ago"
  const mT = (await S('select id from public.fnd_memberships where user_id = $1 and apartment_id = $2', [U.treas, A]))[0].id
  const relT = await W(U.admin1, `public.biz_add_flat_relationship($1,$2,$3,'co_owner',false,current_date - 90)`, [A, FL[102], mT])
  const rT = (await S('select lower(valid_during) - current_date as back, recorded_on = current_date as today from public.fnd_flat_relationships where id = $1', [relT]))[0]
  rec('G5 CANNOT BE MANUFACTURED: a co-ownership entered after the request with a start 90 days back does not make the former treasurer a confirmer; the day it was entered is recorded', rT.back === -90 && rT.today === true && await code(U.treas, `public.biz_confirm_governance_recovery($1,true,'I was the treasurer, I agree')`, [g1]) === '42501', J(rT))
  rec('RECORDED DAY: the day a role, membership or flat relationship was entered cannot be changed (55000)', (await err(() => c.query('update public.fnd_flat_relationships set recorded_on = recorded_on - 100 where id = $1', [relT])))?.code === '55000' && (await err(() => c.query('update public.fnd_memberships set recorded_on = recorded_on - 1 where id = $1', [mT])))?.code === '55000')
  rec('G5: the view tells the long-standing owner they can confirm, and the new owner that they cannot', (await see(U.owner1, 'select i_can_confirm from public.biz_v_governance_recovery where request_id = $1', [g1]))[0].i_can_confirm === true && (await see(U.owner2, 'select i_can_confirm from public.biz_v_governance_recovery where request_id = $1', [g1]))[0].i_can_confirm === false)
  const ob = await W(U.owner2, `public.biz_object_governance_recovery($1,'I was not told about the treasurer leaving')`, [g1])
  rec('G6: the administrator who asked cannot resolve the objection', await code(U.admin1, `public.biz_close_recovery_objection($1,'it is fine really, trust me',null)`, [ob]) === '42501')
  rec('G6: resolving needs a reference to the evidence', await code(U.owner1, `public.biz_close_recovery_objection($1,'the treasurer resigned in writing',null)`, [ob]) === '22023')
  rec('G6: an eligible member resolves it with reasons and evidence; both are recorded', await W(U.owner1, `public.biz_close_recovery_objection($1,'the treasurer resigned in writing','resignation letter dated 2 Nov')`, [ob]) === 'resolved'
      && (await S('select close_evidence from public.biz_governance_objections where id = $1', [ob]))[0].close_evidence === 'resignation letter dated 2 Nov')
  rec('G2: confirmation by the long-standing owner is accepted', await W(U.owner1, `public.biz_confirm_governance_recovery($1,true,'I know the treasurer left')`, [g1]) === 'confirmed')
  await W(U.admin1, `public.biz_withdraw_governance_recovery($1,'we will try the other way')`, [g1])

  // ══ The exceptional route ══
  rec('EXCEPTIONAL ROUTE refused while a 30-day confirmer exists', await code(U.admin1, `public.biz_request_governance_recovery_exceptional($1,'the treasurer moved away last month','the committee is new')`, [A]) === '55000')
  await c.query(`update public.fnd_memberships set valid_during = daterange(current_date - 12, null, '[)') where user_id = $1`, [U.owner1])
  await c.query(`update public.fnd_flat_relationships f set valid_during = daterange(current_date - 12, null, '[)') from public.fnd_memberships m where m.id = f.membership_id and m.user_id = $1`, [U.owner1])
  rec('STANDARD ROUTE refused when nobody has 30 days (it says to use the exceptional route)', await code(U.admin1, `public.biz_request_governance_recovery($1,'the treasurer moved away last month')`, [A]) === '55000')
  const g2 = await W(U.admin1, `public.biz_request_governance_recovery_exceptional($1,'the treasurer moved away last month','every owner here joined less than 30 days ago')`, [A])
  const g2r = (await S('select route, effective_after - requested_at as wait from public.biz_governance_requests where id = $1', [g2]))[0]
  rec('EXCEPTIONAL: recorded as such, with a 14-day wait, and every member is told', g2r.route === 'exceptional' && g2r.wait.days === 14 && (await see(U.owner2, `select title from public.biz_v_my_notifications where kind = 'governance' and title like '%exceptional%'`)).length >= 1, J(g2r))
  rec('EXCEPTIONAL: a confirmation without a written authorisation is refused', await code(U.owner1, `public.biz_confirm_governance_recovery($1,true,'I agree with this request',null)`, [g2]) === '22023')
  rec('EXCEPTIONAL: first confirmation with an authorisation is accepted', await W(U.owner1, `public.biz_confirm_governance_recovery($1,true,'I agree with this request','committee resolution 4 of 1 Dec')`, [g2]) === 'confirmed')
  rec('EXCEPTIONAL: the same member cannot confirm twice', await code(U.owner1, `public.biz_confirm_governance_recovery($1,true,'I agree with this request','committee resolution 4 of 1 Dec')`, [g2]) === '55000')
  await c.query(`update public.biz_governance_requests set effective_after = now() - interval '1 minute' where id = $1`, [g2])
  rec('EXCEPTIONAL: one confirmation is not enough, even after the wait', await code(U.admin1, 'public.biz_complete_governance_recovery($1)', [g2]) === '55000')
  rec('EXCEPTIONAL: a second, different member confirms', await W(U.owner2, `public.biz_confirm_governance_recovery($1,true,'I also agree with this','committee resolution 4 of 1 Dec')`, [g2]) === 'confirmed')
  rec('EXCEPTIONAL: the former treasurer, made a co-owner after the request, cannot confirm either (members before the request only)', await code(U.treas, `public.biz_confirm_governance_recovery($1,true,'I agree with this request','committee resolution 4 of 1 Dec')`, [g2]) === '42501')
  // ELIGIBILITY IS CHECKED AGAIN AT COMPLETION (rolled back): a confirmer who stops being an owner before completion clears the confirmations
  await c.query('begin'); await c.query(`update public.fnd_flat_relationships f set valid_during = daterange(lower(f.valid_during), current_date, '[)') from public.fnd_memberships m where m.id = f.membership_id and m.user_id = $1`, [U.owner2])
  await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [U.admin1])
  const rc = (await c.query('select public.biz_complete_governance_recovery($1) r', [g2])).rows[0].r; await c.query('reset role')
  const rcq = (await S('select confirmed_by, confirmed2_by, status from public.biz_governance_requests where id = $1', [g2]))[0]; await c.query('rollback')
  rec('REVALIDATED AT COMPLETION: a confirmer who is no longer an owner makes completion fail and both confirmations are cleared; nothing is installed', rc === 'needs_confirmation' && rcq.confirmed_by === null && rcq.confirmed2_by === null && rcq.status === 'waiting', J({ rc, rcq }))
  // AN OBJECTION AFTER BOTH CONFIRMATIONS (rolled back) blocks completion and clears them
  await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [U.treas])
  await c.query("select public.biz_object_governance_recovery($1,'I do not agree, the treasurer is coming back')", [g2]); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [U.admin1])
  const ro = await err(() => c.query('savepoint s1').then(() => c.query('select public.biz_complete_governance_recovery($1)', [g2]))); await c.query('rollback to savepoint s1'); await c.query('reset role')
  const roq = (await S('select confirmed_by, confirmed2_by from public.biz_governance_requests where id = $1', [g2]))[0]; await c.query('rollback')
  rec('AN OBJECTION after both confirmations blocks completion (55000) and clears the confirmations; nothing is approved by time alone', ro?.code === '55000' && roq.confirmed_by === null && roq.confirmed2_by === null, J({ ro: ro?.message, roq }))
  // a financial request made under the two-person rule, still waiting when recovery completes
  const pend = await W(U.admin1, `public.biz_post_adjustment($1,$2,'credit',300,'waiting when recovery completes','k-adj-pend')`, [per, FL[102]])
  rec('SETUP: under the two-person rule the administrator\'s own credit of 300 waits', pend.status === 'waiting', J(pend))
  const v2 = (await see(U.admin1, 'select confirmations_needed n, confirmations_given g, i_can_complete x from public.biz_v_governance_recovery where request_id = $1', [g2]))[0]
  rec('VIEW: 2 of 2 confirmations, the administrator may complete it', v2.n === 2 && v2.g === 2 && v2.x === true, J(v2))
  rec('EXCEPTIONAL: completed; one-person approval is installed', await W(U.admin1, 'public.biz_complete_governance_recovery($1)', [g2]) === 'completed' && (await S('select public.biz_i_needs_recovery($1) x', [A]))[0].x === false)
  rec('PENDING ENTRIES KEEP THEIR RULE: the credit that was waiting still needs a second person after recovery; the administrator cannot approve their own request', await code(U.admin1, `public.biz_decide_financial_request($1,true,'approving my own')`, [pend.request_id]) === '42501' && (await S('select status from public.biz_financial_requests where id = $1', [pend.request_id]))[0].status === 'waiting')
  const auth = await S("select detail->>'authority' a from public.fnd_audit_events where action = 'governance_recovery_confirmed' and object_id = $1", [String(g2)])
  const done = (await S("select detail from public.fnd_audit_events where action = 'governance_recovery_completed' and object_id = $1", [String(g2)]))[0]
  rec('AUDIT keeps both authorisation references, both confirmers and the route (the references are recorded as given, not verified)', auth.length === 2 && auth.every((x) => x.a === 'committee resolution 4 of 1 Dec') && done.detail.route === 'exceptional' && done.detail.confirmed_by && done.detail.confirmed2_by && done.detail.confirmed_by !== done.detail.confirmed2_by, J({ auth, done }))
  const a4 = await W(U.admin1, `public.biz_post_adjustment($1,$2,'credit',500,'a one-person apartment is not slowed down','k-adj-4')`, [per, FL[101]])
  rec('ONE-PERSON APARTMENT afterwards: an adjustment of 500 posts at once', a4.status === 'posted', J(a4))
  const aud = (await S(`select count(*)::int n from public.fnd_audit_events where action in ('financial_request_waiting', 'financial_request_approved', 'financial_request_rejected', 'financial_request_withdrawn', 'governance_recovery_objection_resolved')`))[0].n
  rec('AUDIT: every waiting, approved, rejected and withdrawn request and the resolved objection are in the audit history', aud >= 8, aud)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })

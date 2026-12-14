/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Automatic advance and reimbursement adjustment at publication (package 7e, FIN-ADJ-01 to 12). LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-bill-adjustment-test.cjs [results.json]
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
  c = await createDb(BASE, 'wb_billadj')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Transfer Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7e')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => { const r = await S(RECON); return r.filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail) }
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const mkPer = async (m) => { const p = await W(U.treas, `public.biz_create_period($1,$2)`, [A, m]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); return p }
  const jul = await mkPer('2026-07-01'); await W(U.treas, `public.biz_publish_period($1,$2)`, [jul, 'publish-jul'])
  const B1 = await due(FL[101]), B2 = await due(FL[102])
  await pay(FL[102], 'pay-102', '2026-07-15', B2 + 10000); await pay(FL[101], 'pay-101', '2026-07-16', B1)
  const e = await W(U.treas, `public.biz_create_expense($1,'MAINTENANCE_REPAIR',null,null,'Pump repair paid by owner 101',1500,'2026-07-20','2026-07-20','operating','resident',$2,null)`, [A, FL[101]])
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.treas, `public.biz_decide_recovery($1,'none')`, [e]); await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e])
  const mv = await W(U.treas, `public.biz_transfer_advance($1,'move-101-1','2026-07-25',$2,$3,1000,'owner moved between flats','written','letter 25 Jul')`, [A, FL[102], FL[101]])
  rec('SETUP: 102 has an advance of 9,000 (10,000 paid, 1,000 moved to 101); 101 is owed a reimbursement of 1,500 and holds 1,000 moved in; bills are ' + B1 + ' and ' + B2, await adv(FL[102]) === 9000 && await adv(FL[101]) === 1000 && mv.status === 'posted', J({ a102: await adv(FL[102]), a101: await adv(FL[101]) }))
  const ledger0 = J(await S('select id, amount from public.fnd_ledger_entries order by id'))
  await load(pk[at])
  rec('THE PACKAGE changes no financial record, and every apartment starts with the automatic step OFF', J(await S('select id, amount from public.fnd_ledger_entries order by id')) === ledger0 && (await S('select count(*)::int n from public.biz_adjustment_policies'))[0].n === 0)
  const aug0 = await mkPer('2026-08-01'); await W(U.treas, `public.biz_publish_period($1,$2)`, [aug0, 'publish-aug']); await pay(FL[101], 'pay-101-aug', '2026-08-16', B1); await pay(FL[102], 'pay-102-aug', '2026-08-16', B2)
  rec('FIN-ADJ-01 OFF BY DEFAULT: with no policy, August is published and nothing is adjusted', (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n === 0 && await adv(FL[102]) === 9000)

  // policy
  rec('POLICY: it cannot start in a month already published', await code(U.admin1, `public.biz_propose_adjustment_policy($1,'2026-08-01',true,'reimbursement_first','use advances and reimbursements for bills')`, [A]) === '55000')
  const pol = await W(U.admin1, `public.biz_propose_adjustment_policy($1,'2026-09-01',true,'reimbursement_first','use advances and reimbursements for bills')`, [A])
  rec('POLICY: in an apartment where one person may approve everything it is active at once', pol.status === 'active', J(pol))
  const sep = await mkPer('2026-09-01')
  const bal0 = J({ a101: await adv(FL[101]), a102: await adv(FL[102]), d101: await due(FL[101]), d102: await due(FL[102]) })
  const pv = await W(U.treas, 'public.biz_preview_bill_adjustments($1,$2)', [A, '2026-09-01'])
  const p101 = pv.flats.find((x) => x.flat_no === '101'), p102 = pv.flats.find((x) => x.flat_no === '102')
  rec('FIN-ADJ-02 PREVIEW: 102 would use ' + B2 + ' of its advance and pay nothing; 101 would use nothing (reimbursement is "pay directly", the moved advance is held back)', num(p102.advance_used) === B2 && num(p102.left_to_pay) === 0 && num(p101.reimbursement_used) === 0 && num(p101.advance_used) === 0, J(pv))
  rec('FIN-ADJ-03 PREVIEW CHANGES NOTHING: balances are the same after it', J({ a101: await adv(FL[101]), a102: await adv(FL[102]), d101: await due(FL[101]), d102: await due(FL[102]) }) === bal0)
  rec('MODE: only managers set it, with a reason', await code(U.owner1, `public.biz_set_reimbursement_mode($1,'bill_adjustment','please adjust')`, [e]) === '42501' && await code(U.treas, `public.biz_set_reimbursement_mode($1,'bill_adjustment','')`, [e]) === '22023')
  await W(U.treas, `public.biz_set_reimbursement_mode($1,'bill_adjustment','owner 101 asked to adjust it against bills')`, [e])
  const cash0 = J(await S(`select a.code, sum(case e.side when 'debit' then e.amount else -e.amount end) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code in ('BANK', 'CASH', 'OTHER_INCOME', 'EXPENSE') group by 1 order by 1`, [A]))
  await W(U.treas, `public.biz_publish_period($1,$2)`, [sep, 'publish-sep'])
  const adj = await S(`select a.source, a.amount, a.opening_balance, a.closing_balance, f.flat_no, a.expense_id, a.bill_id, a.payment_id, a.txn_id, a.priority, a.published_by from public.biz_bill_adjustments a join public.living_flats f on f.id = a.flat_id where a.period_id = $1 order by f.flat_no, a.source desc`, [sep])
  const a102 = adj.find((x) => x.flat_no === '102'), a101 = adj.find((x) => x.flat_no === '101')
  rec('FIN-ADJ-04 ADVANCE: 102 had 9,000 against a bill of ' + B2 + ': ' + B2 + ' used, ' + (9000 - B2) + ' left, nothing to pay', a102 && a102.source === 'advance' && num(a102.amount) === B2 && num(a102.opening_balance) === 9000 && num(a102.closing_balance) === 9000 - B2 && await adv(FL[102]) === 9000 - B2 && await due(FL[102]) === 0, J(a102))
  rec('FIN-ADJ-05 REIMBURSEMENT FIRST, PARTLY: 101 is owed 1,500 against a bill of ' + B1 + ': ' + Math.min(1500, B1) + ' used, ' + Math.max(0, B1 - 1500) + ' left to pay; the held-back moved advance is not touched', a101 && a101.source === 'reimbursement' && num(a101.amount) === Math.min(1500, B1) && a101.expense_id === e && await due(FL[101]) === Math.max(0, B1 - 1500) && await adv(FL[101]) === 1000, J(adj))
  rec('FIN-ADJ-06 RECORD: each adjustment names the bill, the payment and ledger entry, the priority and who published', adj.every((x) => x.bill_id && x.payment_id && x.txn_id && x.priority === 'reimbursement_first' && x.published_by === U.treas))
  const cash1 = J(await S(`select a.code, sum(case e.side when 'debit' then e.amount else -e.amount end) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code in ('BANK', 'CASH', 'OTHER_INCOME', 'EXPENSE') group by 1 order by 1`, [A]))
  rec('FIN-ADJ-07 NOT CASH, NOT INCOME, NOT A SECOND EXPENSE: bank, cash, other income and expenses are unchanged by publication with adjustments', cash0 === cash1, cash0 + ' / ' + cash1)
  const n0 = (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n
  rec('FIN-ADJ-08 NO DOUBLE DEDUCTION: publishing again with the same key replays; nothing more is adjusted', (await W(U.treas, `public.biz_publish_period($1,$2)`, [sep, 'publish-sep'])).replayed === true && (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n === n0 && await adv(FL[102]) === 9000 - B2)
  rec('FIN-ADJ-08 a second publication with another key is refused (already published)', await code(U.treas, `public.biz_publish_period($1,$2)`, [sep, 'publish-sep-2']) === '55000')
  rec('RECONCILIATION after automatic adjustments: strict reconciliation passes', (await recon()).length === 0, J(await recon()))
  rec('FIN-ADJ-09 RESIDENTS see their own adjustments only', (await see(U.owner2, 'select flat_no from public.biz_v_bill_adjustments')).every((x) => x.flat_no === '102') && (await see(U.owner1, 'select flat_no from public.biz_v_bill_adjustments')).every((x) => x.flat_no === '101') && (await see(U.owner1, 'select * from public.biz_v_bill_adjustments')).length >= 1)

  // continues next month; release of moved advance; failure is atomic
  await W(U.treas, `public.biz_release_transferred_advance($1,'owner of 101 asked to use it for bills')`, [mv.transfer_id])
  const oct = await mkPer('2026-10-01')
  await c.query(`create function public.zz_fail() returns trigger language plpgsql as $f$ begin raise exception 'planted publication failure'; end $f$; create trigger zz_fail before insert on public.biz_maint_publications for each row execute function public.zz_fail()`)
  const before = J({ n: (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n, a101: await adv(FL[101]), a102: await adv(FL[102]) })
  const ferr = await err(() => W(U.treas, `public.biz_publish_period($1,$2)`, [oct, 'publish-oct']))
  rec('FIN-ADJ-10 ATOMIC: when publication fails at its last step, no adjustment and no balance change is kept', ferr && /planted/.test(ferr.message) && J({ n: (await S('select count(*)::int n from public.biz_bill_adjustments'))[0].n, a101: await adv(FL[101]), a102: await adv(FL[102]) }) === before, ferr && ferr.message)
  await c.query('drop trigger zz_fail on public.biz_maint_publications; drop function public.zz_fail()')
  await W(U.treas, `public.biz_publish_period($1,$2)`, [oct, 'publish-oct'])
  const o102 = (await S(`select amount, opening_balance from public.biz_bill_adjustments where period_id = $1 and flat_id = $2`, [oct, FL[102]]))[0]
  rec('FIN-ADJ-11 CONTINUES: October uses the next ' + B2 + ' of 102\'s advance automatically', o102 && num(o102.amount) === B2 && num(o102.opening_balance) === 9000 - B2 && await due(FL[102]) === 0, J(o102))
  const o101 = await S(`select source, amount from public.biz_bill_adjustments where period_id = $1 and flat_id = $2 order by source desc`, [oct, FL[101]])
  rec('RELEASED moved advance is now used; the rest of the reimbursement first', o101.length >= 1 && await due(FL[101]) === Math.max(0, B1 * 2 - 1500 - 1000), J(o101))
  // exclusion and reversal
  await W(U.treas, `public.biz_set_adjustment_exclusion($1,true,'owner of 102 asked for a refund instead')`, [FL[102]])
  const nov = await mkPer('2026-11-01'); await W(U.treas, `public.biz_publish_period($1,$2)`, [nov, 'publish-nov'])
  rec('EXCLUDED flat: 102 is not adjusted in November and owes its bill', (await S(`select count(*)::int n from public.biz_bill_adjustments where period_id = $1 and flat_id = $2`, [nov, FL[102]]))[0].n === 0 && await due(FL[102]) === B2)
  const rp = (await S(`select payment_id from public.biz_bill_adjustments where period_id = $1 and flat_id = $2`, [oct, FL[102]]))[0].payment_id
  const rvr = await W(U.treas, `public.biz_reverse_resident_payment($1,'rev-adj-1','posted against the wrong month','2026-11-20')`, [rp])
  rec('FIN-ADJ-12 REVERSAL by a linked compensating entry: the advance comes back, the view marks it reversed', rvr.status === 'posted' && await adv(FL[102]) === 9000 - B2 && (await see(U.treas, 'select reversed from public.biz_v_bill_adjustments where payment_id = $1', [rp]))[0].reversed === true, J(rvr))
  rec('RECONCILIATION after reversal and exclusion: strict reconciliation passes', (await recon()).length === 0, J(await recon()))
  // two-person apartment: the setting needs a second approver
  await W(U.admin1, `public.biz_propose_approval_policy($1,'maker_checker',null,'two people from now on')`, [A]).then((id) => W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [id]))
  const p2 = await W(U.treas, `public.biz_propose_adjustment_policy($1,'2026-12-01',true,'advance_first','try advance first')`, [A])
  rec('POLICY under a two-person rule waits; the proposer cannot approve it; another manager can', p2.status === 'waiting' && await code(U.treas, `public.biz_decide_adjustment_policy($1,true,'ok')`, [p2.policy_id]) === '42501' && await W(U.admin1, `public.biz_decide_adjustment_policy($1,true,'agreed')`, [p2.policy_id]) === 'active')
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE')) from pg_class where relname in ('biz_adjustment_policies','biz_adjustment_exclusions','biz_reimbursement_modes','biz_bill_adjustments')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: the new tables are reached only through functions and views; no internal helper is callable', sec.t === true && num(sec.f) === 0, J(sec))
  await c.query('alter table public.biz_bill_adjustments disable trigger biz_bill_adjustments_immutable'); await c.query('update public.biz_bill_adjustments set amount = amount + 1, opening_balance = opening_balance + 1 where id = (select min(id::text)::uuid from public.biz_bill_adjustments)')
  const planted = await recon(); await c.query('update public.biz_bill_adjustments set amount = amount - 1, opening_balance = opening_balance - 1 where id = (select min(id::text)::uuid from public.biz_bill_adjustments)'); await c.query('alter table public.biz_bill_adjustments enable trigger biz_bill_adjustments_immutable')
  rec('RECONCILIATION catches a tampered adjustment record (check 47), and passes again when it is put back', planted.some((x) => x.startsWith('47:')) && (await recon()).length === 0, J(planted))
  rec('IMMUTABLE: an adjustment record cannot be edited or deleted', !!(await err(() => c.query('update public.biz_bill_adjustments set amount = 1'))))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })

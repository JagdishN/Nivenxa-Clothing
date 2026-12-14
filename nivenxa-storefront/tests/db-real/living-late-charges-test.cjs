/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Late-payment charges (package 7f, decisions L1-L17). LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-late-charges-test.cjs [results.json]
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
  c = await createDb(BASE, 'wb_late')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Transfer Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7f')
  const load = async (p) => { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  for (const p of pk.slice(0, at)) await load(p)
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => (await S(RECON)).filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail)
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  const per = {}
  for (const m of ['07', '08', '09', '10']) { const p = await W(U.treas, `public.biz_create_period($1,$2)`, [A, `2026-${m}-01`]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); await W(U.treas, `public.biz_publish_period($1,$2)`, [p, 'publish-' + m]); per[m] = p }
  await c.query(`update public.biz_maint_periods set publication_date = month, due_date = month + 9 where apartment_id = $1`, [A])   // setup: due on the 10th of each month
  const bill = async (m, flat) => (await S('select id, total from public.biz_maint_bills where period_id = $1 and flat_id = $2', [per[m], FL[flat]]))[0]
  const BILL = num((await bill('07', 101)).total)
  for (const m of ['07', '08', '09', '10']) await pay(FL[102], 'pay-102-' + m, `2026-${m}-05`, BILL)
  await load(pk[at])
  rec('THE PACKAGE: off by default (no policy), late-charge accounts exist, strict reconciliation passes', (await S('select count(*)::int n from public.biz_late_charge_policies'))[0].n === 0 && (await S(`select count(*)::int n from public.fnd_ledger_accounts where apartment_id = $1 and code in ('LATE_CHARGE_INCOME','LATE_CHARGE_WAIVED')`, [A]))[0].n === 2 && (await recon()).length === 0, J(await recon()))
  rec('NOTHING WITHOUT A POLICY: preparing finds nothing', (await W(U.treas, `public.biz_prepare_late_charges($1,'2026-09-20')`, [A])).proposals === 0)
  // policy rules (L10, L12, no default, never backwards)
  rec('POLICY: there is no default rate or type', await code(U.admin1, `public.biz_propose_late_charge_policy($1,'2027-01-01',true,null,null,'monthly',5,100,false,false,'meeting of 1 Dec')`, [A]) === '22023')
  rec('POLICY: a monthly charge needs a maximum (L12)', await code(U.admin1, `public.biz_propose_late_charge_policy($1,'2027-01-01',true,'percentage',2,'monthly',5,null,false,false,'meeting of 1 Dec')`, [A]) === '22023')
  rec('POLICY: at most 60 days allowed after the due date (L10)', await code(U.admin1, `public.biz_propose_late_charge_policy($1,'2027-01-01',true,'percentage',2,'monthly',61,100,false,false,'meeting of 1 Dec')`, [A]) === '22023')
  rec('POLICY: it can never start in a past month (no retrospective charges)', await code(U.admin1, `public.biz_propose_late_charge_policy($1,'2026-07-01',true,'percentage',2,'monthly',5,100,false,false,'meeting of 1 Dec')`, [A]) === '55000')
  const fut = await W(U.admin1, `public.biz_propose_late_charge_policy($1,'2027-01-01',true,'percentage',2,'monthly',5,50,false,false,'meeting of 1 Dec')`, [A])
  rec('POLICY: a valid future policy is active at once where one person may approve everything', fut.status === 'active', J(fut))
  // SETUP: the policy the association would have approved earlier, written directly for the test (2% a month, 5 days, at most 50 per bill, maintenance only)
  const pol = (await S(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, charge_type, rate, frequency, grace_days, cap, reason, status, proposed_by, decided_by, decided_at, self_approved)
     values ($1,'2026-07-01',true,'percentage',2,'monthly',5,50,'test setup: approved in July','active',$2,$2,now(),true) returning id`, [A, U.admin1]))[0].id
  await W(U.owner1, `public.biz_raise_bill_dispute($1,500,'the October lift charge is wrong')`, [(await bill('10', 101)).id])
  // first run: 20 September
  const b1 = await W(U.treas, `public.biz_prepare_late_charges($1,'2026-09-20')`, [A])
  const pr1 = await S(`select p.*, to_char(p.original_month,'MM') m from public.biz_late_charge_proposals p where batch_id = $1 order by original_month`, [b1.batch_id])
  const jul1 = pr1.find((x) => x.m === '07' && x.flat_id === FL[101])
  rec('L16 MISSED RUNS: July (due 10 Jul, 5 days) is at its 3rd monthly assessment on 15 Sep; only that one is proposed, not the 1st and 2nd', jul1 && jul1.assessment_no === 3 && String(jul1.assessment_date).slice(0, 10) === '2026-09-15' && num(jul1.amount) === Math.round(BILL * 2) / 100, J(jul1))
  rec('ORIGINAL MONTH vs ASSESSMENT MONTH are both recorded (July bill, assessed in September)', String(jul1.original_month).slice(0, 7) === '2026-07' && String(jul1.assessment_month).slice(0, 7) === '2026-09')
  rec('PROPOSALS: 101 gets July, August, September (2% of ' + BILL + ' each); 102 paid on time and gets nothing; nothing is posted yet (L1)', pr1.filter((x) => x.flat_id === FL[101] && x.status === 'proposed').length === 3 && pr1.every((x) => x.flat_id !== FL[102] || x.status !== 'proposed') && (await S('select count(*)::int n from public.biz_late_charges'))[0].n === 0, J(pr1.map((x) => [x.m, x.flat_id.slice(0, 2), x.status, x.amount])))
  await pay(FL[101], 'pay-101-jul', '2026-09-14', BILL)   // recorded after the run, dated before the July assessment
  const po1 = await W(U.treas, 'public.biz_post_late_charges($1,null)', [b1.batch_id])
  rec('REVALIDATED when posted: July became stale (a payment dated 14 Sep was recorded), August and September are posted', po1.posted === 2 && po1.stale === 1, J(po1))
  rec('IDEMPOTENT: posting the batch again posts nothing; preparing the same date again proposes nothing new', (await W(U.treas, 'public.biz_post_late_charges($1,null)', [b1.batch_id])).posted === 0 && (await W(U.treas, `public.biz_prepare_late_charges($1,'2026-09-20')`, [A])).proposals === 0)
  rec('ONE PER BILL AND ASSESSMENT in the database itself', !!(await err(() => c.query(`insert into public.biz_late_charges select gen_random_uuid(), apartment_id, flat_id, bill_id, original_month, assessment_no, assessment_date, assessment_month, principal, amount, policy_id, proposal_id, txn_id, posted_by, now() from public.biz_late_charges limit 1`))))
  rec('L8 the resident is told in the app; L7 the ledger has its own late-charge line', (await see(U.owner1, `select title from public.biz_v_my_notifications where kind = 'dues_overdue'`)).length === 2
      && num((await S(`select sum(case e.side when 'credit' then e.amount else -e.amount end) s from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = 'LATE_CHARGE_INCOME'`, [A]))[0].s) === 2 * Math.round(BILL * 2) / 100)
  // second run: 20 October (cap, dispute)
  const b2 = await W(U.treas, `public.biz_prepare_late_charges($1,'2026-10-20')`, [A])
  const pr2 = await S(`select p.*, to_char(p.original_month,'MM') m from public.biz_late_charge_proposals p where batch_id = $1 and flat_id = $2 order by original_month`, [b2.batch_id, FL[101]])
  const g = (m) => pr2.find((x) => x.m === m)
  rec('L12 CAP: August\'s second assessment is limited to what is left under the maximum of 50 (' + (50 - Math.round(BILL * 2) / 100) + ')', num(g('08').amount) === 50 - Math.round(BILL * 2) / 100, J(g('08')))
  rec('L15 DISPUTE: 500 of October is left out and listed for review; the rest is still charged', num(g('10').disputed) === 500 && num(g('10').principal) === BILL - 500 && num(g('10').amount) === Math.round((BILL - 500) * 2) / 100 && /disputed/.test(g('10').review_reason), J(g('10')))
  rec('NO COMPOUNDING: the principal never includes late charges (September principal is the bill only)', num(g('09').principal_before) === BILL, J(g('09')))
  // L5 PAISA ROUNDING (rolled back): at 1.337% the October principal gives a third decimal, which is rounded to the paisa
  await c.query('begin'); await c.query('update public.biz_late_charge_policies set rate = 1.337 where id = $1', [pol])
  const rnd = (await S(`select principal, amount, round(principal * 1.337 / 100, 2) want, principal * 1.337 / 100 raw from public.biz_i_late_flat($1, $2, '2026-10-20') where to_char(original_month, 'MM') = '10'`, [A, FL[101]]))[0]
  await c.query('rollback')
  rec('L5 PAISA ROUNDING: the percentage is rounded to two decimals (' + (rnd && rnd.raw) + ' becomes ' + (rnd && rnd.amount) + ')', rnd && num(rnd.amount) === num(rnd.want) && num(rnd.raw) !== num(rnd.want) && /^\d+\.\d{2}$/.test(String(rnd.amount)), J(rnd))
  await W(U.treas, 'public.biz_post_late_charges($1,null)', [b2.batch_id])
  // L14 BACKDATED PAYMENT (rolled back): a payment recorded now but dated 1 September clears August before its 15 September assessment; the posted charge is listed as too high
  await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claim.sub', $1, true)", [U.treas])
  await c.query(`select public.biz_record_resident_payment_v2($1,'pay-101-backdated','2026-09-01',$2,$3,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, FL[101], BILL])
  const corB = (await c.query('select public.biz_late_charge_corrections($1) r', [A])).rows[0].r
  await c.query('rollback')
  const augB = (corB || []).filter((x) => String(x.original_month).slice(0, 7) === '2026-08' && String(x.assessment_date).slice(0, 10) === '2026-09-15')
  rec('L14 BACKDATED PAYMENT: the August charge assessed on 15 September is listed with its whole amount as excess and the reason', augB.length === 1 && num(augB[0].excess) === num(augB[0].charged) && num(augB[0].should_be) === 0 && /payment dated/.test(augB[0].why), J(corB))
  const lc = await see(U.owner1, 'select to_char(original_month,\'MM\') m, assessment_no k, amount, outstanding from public.biz_v_late_charges order by assessment_date, original_month')
  const tot = lc.reduce((s, x) => s + num(x.amount), 0)
  rec('RESIDENTS see their own charges only', lc.length === 5 && (await see(U.owner2, 'select * from public.biz_v_late_charges')).length === 0, J(lc))
  // L17: bills first, then late charges
  const due0 = await due(FL[101])
  const p6 = await pay(FL[101], 'pay-101-big', '2026-10-25', 3 * BILL + 50)
  rec('L17 PRINCIPAL FIRST: a payment of 3 bills + 50 clears the August, September and October bills, then 50 of the oldest late charges', (await S(`select count(*)::int n from public.biz_maint_bills b where b.flat_id = $1 and b.status = 'published' and b.total - public.biz_i_bill_paid(b.id) > 0`, [FL[101]]))[0].n === 0
      && Math.abs(num((await S(`select sum(public.biz_i_late_open(id)) s from public.biz_late_charges where flat_id = $1`, [FL[101]]))[0].s) - (tot - 50)) < 0.001 && Math.abs(await due(FL[101]) - (due0 - 3 * BILL - 50)) < 0.001, J({ tot, due0, now: await due(FL[101]) }))
  rec('RECONCILIATION with late charges, payments and allocations: strict reconciliation passes', (await recon()).length === 0, J(await recon()))
  // L13 waiver and reversal; L2 approval rule
  const open = await S(`select id, public.biz_i_late_open(id) o, to_char(original_month,'MM') m from public.biz_late_charges where flat_id = $1 and public.biz_i_late_open(id) > 0 order by assessment_date, original_month`, [FL[101]])
  rec('WAIVE more than is unpaid is refused', await code(U.treas, `public.biz_waive_late_charge($1,$2,'goodwill for a senior','w-too-much')`, [open[0].id, num(open[0].o) + 1]) === '23514')
  const wv = await W(U.treas, `public.biz_waive_late_charge($1,$2,'goodwill for a senior','w-1')`, [open[0].id, num(open[0].o)])
  const rv = await W(U.treas, `public.biz_reverse_late_charge($1,$2,'charged in error','r-1')`, [open[1].id, num(open[1].o)])
  rec('L13 WAIVER and REVERSAL are separate, each with a reason; each posts its own compensating entry', wv.status === 'posted' && rv.status === 'posted' && (await S(`select count(distinct kind)::int n from public.biz_late_charge_adjustments`))[0].n === 2, J({ wv, rv }))
  await W(U.admin1, `public.biz_set_approval_policy($1,'threshold',5,'two people above 5')`, [A])
  const wv2 = await W(U.treas, `public.biz_waive_late_charge($1,$2,'goodwill again','w-2')`, [open[2].id, num(open[2].o)])
  rec('L2 a waiver above the apartment\'s threshold waits for a second person', wv2.status === 'waiting' && num(open[2].o) > 5, J({ wv2, o: open[2].o }))
  rec('RECONCILIATION after waiver and reversal: passes (check 48 matches income and waivers)', (await recon()).length === 0, J(await recon()))
  // L14: an extension granted later makes a charge too high: listed, then removed by a reversal (never edited)
  await c.query(`insert into public.biz_flat_due_extensions (apartment_id, bill_id, period_id, flat_id, original_due_date, previous_effective_due_date, new_due_date, reason, changed_by) select b.apartment_id, b.id, b.period_id, b.flat_id, p.due_date, p.due_date, '2026-10-31', 'hospital stay, agreed by the committee', $2 from public.biz_maint_bills b join public.biz_maint_periods p on p.id = b.period_id where b.id = $1`, [(await bill('09', 101)).id, U.treas])
  const cor = await W(U.treas, 'public.biz_late_charge_corrections($1)', [A])
  rec('L14 CORRECTIONS: the September charges assessed before the new due date are listed with their excess and the reason', cor.some((x) => x.why === 'the due date was extended' && num(x.excess) > 0), J(cor))
  // L6: switching off stops future charges, keeps the posted ones
  await c.query(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, reason, status, proposed_by, decided_by, decided_at, self_approved) values ($1,'2026-11-01',false,'test setup: switched off in November','active',$2,$2,now(),true)`, [A, U.admin1])
  const nPosted = (await S('select count(*)::int n from public.biz_late_charges'))[0].n
  rec('L6 SWITCHED OFF: nothing more is proposed after it is off; posted charges stay', (await W(U.treas, `public.biz_prepare_late_charges($1,'2026-12-14')`, [A])).proposals === 0 && (await S('select count(*)::int n from public.biz_late_charges'))[0].n === nPosted)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE')) from pg_class where relname like 'biz\\_late\\_charge%' and relkind = 'r') t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' or p.proname like 'fnd\\_%') and has_function_privilege('anon',p.oid,'EXECUTE'))) f`))[0]
  rec('SECURITY: late-charge tables only through functions and views; a resident cannot prepare or post', sec.t === true && num(sec.f) === 0 && await code(U.owner1, `public.biz_prepare_late_charges($1,null)`, [A]) === '42501', J(sec))
  rec('IMMUTABLE: a posted late charge cannot be edited', !!(await err(() => c.query('update public.biz_late_charges set amount = 1'))))
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch((e) => { console.error('CRASH', e.message, e.where || '', e.stack); process.exit(2) })

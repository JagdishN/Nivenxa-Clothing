/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Late-payment charges (package 7f) with real water billing: meter-fault exclusion (L15) and revalidation before posting (L1). LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-late-charge-water-test.cjs [results.json]
// Fixture: flats 101 and 102 with their own meters, a common meter recovered through maintenance (shared equally), a published July water billing
// (101: 20 units = 100; 102: 30 units = 150; common 10 units = 50, 25 per flat) and a published July maintenance billing (2,000 per flat + 25 common water).
const fs = require('fs')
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
const S = async (sql, p) => (await c.query(sql, p)).rows
const M = {}
// one rolled-back transaction; as(u) switches the signed-in person inside it, as(null) is the test itself (setup)
const tx = async (fn) => { await c.query('begin'); try { return await fn() } finally { await c.query('rollback') } }
const as = async (u) => { await c.query('reset role'); if (u) { await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]) } }
const q1 = async (sql, p) => (await c.query(`select ${sql} as r`, p)).rows[0].r

;(async () => {
  c = await createDb(BASE, 'wb_late_water')
  for (const [n, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${n}@example.invalid`])
  for (const [id, n, u] of [[A, 'Water Towers', U.admin1], [B, 'B', U.other]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'1 Test Road','x',$3,$4)`, [id, n, 'J' + n.slice(0, 3), u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.owner2, A, 'owner', FL[102]], [U.other, B, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  await c.query(`update public.fnd_management_roles set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_memberships set valid_during = daterange('2026-01-01', null, '[)'); update public.fnd_flat_relationships set valid_during = daterange('2026-01-01', null, '[)')`)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key)), at = pk.findIndex((p) => p.key === '7f')
  for (const p of pk.slice(0, at + 1)) { if (p.key === '6b') await c.query('grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'); await c.query(readMigration(p.file)) }
  const RECON = fs.readFileSync(require('path').join(__dirname, '../../supabase/proposed/financial-acceptance-reconciliation.sql'), 'utf8')
  const recon = async () => (await S(RECON)).filter((x) => x.status === 'FAIL').map((x) => x.seq + ':' + x.detail)

  // ── fixture: approval rule, maintenance policy, meters, tariff with common water recovered, July water and maintenance published ──
  const rq0 = await W(U.admin1, `public.biz_propose_approval_policy($1,'single',null,'one person sets up this test')`, [A]); await W(U.treas, `public.biz_decide_approval_policy($1,true,'agreed')`, [rq0])
  await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2026-07-01','equal',4000,null,null,null,null,false,null,null,'a synthetic policy for this test')`, [A]).then(async (id) => { await W(U.admin1, `public.biz_decide_change($1,true,'ok fine',true)`, [id]); await W(U.admin1, `public.biz_apply_change($1,true)`, [id]) })
  for (const [k, f, s] of [['m1', 101, 'SN-1'], ['m2', 102, 'SN-2']]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-01-01')`, [A, FL[f], s])
  M.common = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-C','2026-01-01')`, [A])
  const keys = ['p_effective_from', 'p_method', 'p_common_treatment', 'p_rate', 'p_slab_mode', 'p_slabs', 'p_common_allocation', 'p_nonmetered_basis', 'p_nonmetered_amount', 'p_hybrid_equal_share', 'p_deemed_source', 'p_deemed_units', 'p_note', 'p_common_valuation', 'p_common_rate', 'p_common_slab_mode', 'p_common_slabs', 'p_common_meter_mode', 'p_reason']
  const o2 = { p_effective_from: '2026-07-01', p_method: 'rate', p_common_treatment: 'recover', p_rate: 5, p_common_allocation: 'equal', p_common_valuation: 'tariff', p_common_meter_mode: 'consolidated', p_reason: 'tariff agreed' }
  const t1 = await W(U.admin1, `public.biz_propose_water_tariff(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}${k === 'p_slabs' || k === 'p_common_slabs' ? '::jsonb' : ''}`).join(', ')})`, [A, ...keys.map((k) => (o2[k] === undefined ? null : o2[k]))])
  await W(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [t1, true, 'approved after review', true]); await W(U.admin1, 'public.biz_apply_change($1,$2)', [t1, true])
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  for (const [k, cl] of [['m1', 20], ['m2', 30], ['common', 10]]) await W(U.treas, `public.biz_water_enter_reading($1,'2026-07-01',$2,'2026-07-01',0,false,null)`, [M[k], cl])
  await W(U.treas, `public.biz_water_add_supply($1,'2026-07-01',$2,100,500,null,null)`, [A, src])
  const wp = await W(U.treas, `public.biz_create_water_period($1,'2026-07-01')`, [A]); await W(U.treas, 'public.biz_water_prepare_period($1)', [wp]); await W(U.treas, `public.biz_publish_period($1,'pub-water-jul')`, [wp])
  const mp = await W(U.treas, `public.biz_create_period($1,'2026-07-01')`, [A]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [mp]); await W(U.treas, 'public.biz_calculate_period($1)', [mp]); await W(U.treas, `public.biz_publish_period($1,'pub-maint-jul')`, [mp])
  await c.query(`update public.biz_maint_periods set publication_date = month, due_date = month + 9 where apartment_id = $1`, [A])   // setup: due on the 10th
  const bill = async (per, flat) => (await S('select id, total::numeric t from public.biz_maint_bills where period_id = $1 and flat_id = $2', [per, FL[flat]]))[0]
  const W101 = await bill(wp, 101), W102 = await bill(wp, 102), M101 = await bill(mp, 101), M102 = await bill(mp, 102)
  const cw = num((await S(`select coalesce(sum(i.amount), 0) s from public.biz_maint_bill_items i where i.bill_id = $1 and i.inputs->>'method' = 'common_water'`, [M101.id]))[0].s)
  rec('FIXTURE: July water bills 100 and 150; July maintenance bills 2,025 each, of which 25 is the common-water share', num(W101.t) === 100 && num(W102.t) === 150 && num(M101.t) === 2025 && num(M102.t) === 2025 && cw === 25, J({ W101, W102, M101, M102, cw }))
  // SETUP: the policy the association would have approved in June: 2% once, 5 days after the due date, water included (assessment on 15 July)
  const pol = (await S(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, charge_type, rate, frequency, grace_days, cap, include_water, include_instalments, reason, status, proposed_by, decided_by, decided_at, self_approved)
     values ($1,'2026-07-01',true,'percentage',2,'one_time',5,null,true,false,'test setup: approved in June','active',$2,$2,now(),true) returning id`, [A, U.admin1]))[0].id
  const calc = async (flat) => Object.fromEntries((await S(`select * from public.biz_i_late_flat($1,$2,'2026-07-20')`, [A, FL[flat]])).map((r) => [r.bill_id, r]))
  const row = (all, b) => all[b.id] || {}

  const c0 = { 101: await calc(101), 102: await calc(102) }
  rec('NO FAULT: every bill is charged on its full principal (water 100 -> 2.00, 150 -> 3.00; maintenance with common water 2,025 -> 40.50)',
    num(row(c0[101], W101).amount) === 2 && num(row(c0[102], W102).amount) === 3 && num(row(c0[101], M101).amount) === 40.5 && num(row(c0[102], M102).amount) === 40.5 && num(row(c0[101], M101).fault_excluded) === 0, J(c0))

  // ── a flat's own meter fails in July ──
  await W(U.treas, `public.biz_meter_fault_report($1,'2026-07-12','display is blank')`, [M.m1])
  const c1 = { 101: await calc(101), 102: await calc(102) }
  const w1 = row(c1[101], W101), m1 = row(c1[101], M101)
  rec('L15 FLAT METER FAULT: the July water of flat 101 (100) is left out and listed for review, so nothing is charged on it', num(w1.fault_excluded) === 100 && num(w1.principal) === 0 && num(w1.amount) === 0 && /water of a faulty meter/.test(w1.review_reason || ''), J(w1))
  rec('L15 ONLY WHAT IS UNCERTAIN: the same flat\'s maintenance (2,000) and its common-water share (25, measured by the common meter, not the faulty one) are still charged in full: 40.50', num(m1.fault_excluded) === 0 && num(m1.principal) === 2025 && num(m1.amount) === 40.5 && !m1.review_reason, J(m1))
  rec('L15 OTHER FLATS: flat 102, whose meter works, is charged on its water as before (3.00)', num(row(c1[102], W102).amount) === 3 && num(row(c1[102], W102).fault_excluded) === 0, J(c1[102]))
  // a fault reported after the month does not reach back into it
  await W(U.treas, `public.biz_meter_fault_report($1,'2026-08-05','stuck dial')`, [M.m2])
  rec('L15 TIMING: a fault on flat 102\'s meter reported on 5 August does not affect the July water bill (still 3.00)', num(row(await calc(102), W102).amount) === 3)

  // ── the common meter fails in July ──
  await W(U.treas, `public.biz_utility_fault_report($1,'2026-07-14','common meter not turning')`, [M.common])
  const c2 = { 101: await calc(101), 102: await calc(102) }
  const m2 = row(c2[102], M102)
  rec('L15 COMMON METER FAULT: the common-water share (25) of each maintenance bill is left out and listed for review; the maintenance itself (2,000) is still charged: 40.00', num(m2.fault_excluded) === 25 && num(m2.principal) === 2000 && num(m2.amount) === 40 && /common water of a faulty common/.test(m2.review_reason || '') && num(row(c2[101], M101).amount) === 40, J(m2))
  rec('L15 A COMMON METER FAULT DOES NOT TOUCH METERED WATER: flat 102\'s own water bill is still charged (3.00)', num(row(c2[102], W102).amount) === 3 && num(row(c2[102], W102).fault_excluded) === 0, J(c2[102]))
  // credits first, then the uncertain water: an advance of 2,010 on flat 101 covers maintenance first, so only 15 of the common water is left, and it is uncertain
  const cr = await tx(async () => {
    await as(U.treas); await c.query(`select public.biz_record_resident_payment_v2($1,'adv-101','2026-07-01',$2,4145,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, FL[101]])
    await as(null)
    return { adv: num(await q1(`public.biz_i_adv_for_bills($1,$2)`, [A, FL[101]])), r: Object.values(Object.fromEntries((await S(`select * from public.biz_i_late_flat($1,$2,'2026-07-20')`, [A, FL[101]])).map((r) => [r.bill_id, r]))) }
  })
  rec('L15 WITH CREDITS: a payment that settles both July bills (2,125) leaves nothing to charge or to leave out on them', cr.r.every((x) => num(x.amount) === 0 && num(x.principal) === 0), J(cr))
  rec('L15 THE POLICY DECIDES whether water counts at all: with water not included, only maintenance (2,000) is charged on, and water bills are never charged', await tx(async () => {
    await c.query('update public.biz_late_charge_policies set include_water = false where id = $1', [pol])
    const r = Object.fromEntries((await S(`select * from public.biz_i_late_flat($1,$2,'2026-07-20')`, [A, FL[102]])).map((x) => [x.bill_id, x]))
    return num(r[M102.id].principal) === 2000 && num(r[M102.id].fault_excluded) === 0 && num(r[W102.id]?.amount ?? 0) === 0
  }))

  // ── L1 REVALIDATION before posting: prepare, change one thing, post (each rolled back) ──
  const revalidate = (change) => tx(async () => {
    await as(U.treas); const b = (await c.query(`select public.biz_prepare_late_charges($1,'2026-07-20') r`, [A])).rows[0].r
    await as(null)
    const before = (await S(`select count(*)::int n from public.biz_late_charge_proposals where batch_id = $1 and status = 'proposed'`, [b.batch_id]))[0].n
    await change(); await as(U.treas)
    const r = (await c.query('select public.biz_post_late_charges($1,null) r', [b.batch_id])).rows[0].r
    return { before, ...r }
  })
  const control = await revalidate(async () => {})
  rec('REVALIDATION CONTROL: with nothing changed, everything prepared is posted', control.before > 0 && control.posted === control.before && control.stale === 0, J(control))
  const paid = await revalidate(async () => { await as(U.treas); await c.query(`select public.biz_record_resident_payment_v2($1,'late-pay','2026-07-12',$2,$3,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, FL[102], 150 + 2025]) })
  rec('REVALIDATION: a confirmed payment dated before the assessment, recorded after preparing, makes flat 102\'s proposal stale', paid.stale >= 1, J(paid))
  const disputed = await revalidate(async () => { await as(U.owner2); await c.query(`select public.biz_raise_bill_dispute($1,300,'the July lift charge is wrong')`, [M102.id]) })
  rec('REVALIDATION: a dispute raised after preparing makes the proposal for that bill stale', disputed.stale === 1, J(disputed))
  const extended = await revalidate(async () => { await as(null); await c.query(`insert into public.biz_flat_due_extensions (apartment_id, bill_id, period_id, flat_id, original_due_date, previous_effective_due_date, new_due_date, reason, changed_by) values ($1,$2,$3,$4,'2026-07-10','2026-07-10','2026-07-31','travel, agreed by the committee',$5)`, [A, M102.id, mp, FL[102], U.admin1]) })
  rec('REVALIDATION: a due date extended after preparing makes the proposal stale (the bill is no longer late on that date)', extended.stale === 1, J(extended))
  const credited = await revalidate(async () => { await as(U.treas); await c.query(`select public.biz_record_resident_payment_v2($1,'late-adv','2026-07-25',$2,5000,'BANK','upi','manager_confirmed_bank_statement','REF',null)`, [A, FL[101]]) })
  rec('REVALIDATION: a credit that appears after preparing (a payment after the assessment date leaving an advance) makes flat 101\'s proposals stale', credited.stale >= 1, J(credited))
  const policy = await revalidate(async () => { await as(null); await c.query(`update public.biz_late_charge_policies set status = 'withdrawn' where id = $1`, [pol]); await c.query(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, reason, status, proposed_by, decided_by, decided_at, self_approved) values ($1,'2026-07-01',false,'test setup: switched off','active',$2,$2,now(),true)`, [A, U.admin1]) })
  rec('REVALIDATION: switching the policy off after preparing makes every proposal stale; nothing is posted', policy.posted === 0 && policy.stale === policy.before, J(policy))
  const rate = await revalidate(async () => { await as(null); await c.query(`update public.biz_late_charge_policies set status = 'withdrawn' where id = $1`, [pol]); await c.query(`insert into public.biz_late_charge_policies (apartment_id, effective_from, enabled, charge_type, rate, frequency, grace_days, include_water, reason, status, proposed_by, decided_by, decided_at, self_approved) values ($1,'2026-07-01',true,'percentage',3,'one_time',5,true,'test setup: rate changed','active',$2,$2,now(),true)`, [A, U.admin1]) })
  rec('REVALIDATION: a different policy in force when posting (another rate) makes the proposals stale', rate.posted === 0 && rate.stale === rate.before, J(rate))
  // ── preparing and posting with the faults open: the review list and the ledger ──
  const b1 = await W(U.treas, `public.biz_prepare_late_charges($1,'2026-07-20')`, [A])
  const pr = await S(`select p.flat_id, p.bill_id, p.status, p.amount, p.principal, p.fault_excluded, p.review_reason from public.biz_late_charge_proposals p where p.batch_id = $1`, [b1.batch_id])
  const pW101 = pr.find((x) => x.bill_id === W101.id)
  rec('REVIEW LIST: the proposal for flat 101\'s water shows the amount left out and why; it charges nothing', pW101 && num(pW101.amount) === 0 && num(pW101.fault_excluded) === 100 && /faulty meter/.test(pW101.review_reason || ''), J(pr))
  const po = await W(U.treas, 'public.biz_post_late_charges($1,null)', [b1.batch_id])
  const posted = await S(`select bill_id, amount from public.biz_late_charges where apartment_id = $1`, [A])
  rec('POSTED: 40.00 + 40.00 on maintenance and 3.00 on flat 102\'s water; nothing on flat 101\'s water', Math.abs(posted.reduce((s, x) => s + num(x.amount), 0) - 83) < 0.001 && !posted.some((x) => x.bill_id === W101.id), J({ po, posted }))
  // the resident money summary (7b, replaced by 7f) shows the flat's own late charges and keeps them out of "other"; each owner sees only their own flat
  const sum = await tx(async () => { const o = {}; for (const [k, u] of [['o1', U.owner1], ['o2', U.owner2], ['other', U.other]]) { await as(u); o[k] = (await S('select flat_id, late_charges_in_use u, late_charges::numeric l, other_outstanding::numeric x, total_outstanding::numeric t, previous_outstanding::numeric p, current_outstanding::numeric cu from public.biz_v_flat_money_summary')) } return o })
  const s1 = sum.o1[0], s2 = sum.o2[0]
  rec('MONEY SUMMARY: flat 101 shows 40.00 of late charges and flat 102 shows 43.00; late charges are in use; "other" does not count them', sum.o1.length === 1 && sum.o2.length === 1 && s1.flat_id === FL[101] && s1.u && num(s1.l) === 40 && num(s2.l) === 43 && num(s1.x) === 0 && num(s2.x) === 0 && Math.abs(num(s1.t) - num(s1.cu) - num(s1.p) - num(s1.l)) < 0.001, J(sum))
  rec('MONEY SUMMARY: the admin of another apartment sees none of these flats', sum.other.every((x) => x.flat_id !== FL[101] && x.flat_id !== FL[102]), J(sum.other))
  rec('RECONCILIATION passes with water late charges', (await recon()).length === 0, J(await recon()))

  rec('NOTHING KEPT: the rolled-back checks left no charge behind; only the final posting is in the ledger', posted.length === 3)
  await c.end()
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(results, null, 2))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exitCode = fails ? 1 : 0
})().catch(async (e) => { console.error('CRASH', e.message, e.where || '', e.stack); try { await c?.end() } catch {} process.exit(2) })

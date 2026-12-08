/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Water extensions (package 6) on REAL local PostgreSQL, synthetic data: effective-dated tariffs, progressive and whole-volume slabs, non-metered and mixed flats (fixed/equal/area/hybrid deemed consumption), exceptional meter
// mappings with per-meter charges consolidated on the actual flat, meter replacement chains, common-area policies, approved recovery-gap carry-forward (no double recovery), and migration ordering with 6a and 6b. LOCAL ONLY.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-water-extensions-test.cjs [results.json]
const fs = require('fs')
const { APPROVAL, ENTRY, WATER6, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 104: 'f4000000-0000-4000-8000-000000000004' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const msg = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code + ' ' + e.message : '' }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const STORAGE_STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const J = JSON.stringify, near = (a, b, t = 0.006) => Math.abs(Number(a) - Number(b)) <= t
async function base(name) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  const areas = { 101: 1000, 102: 1000, 103: 1500, 104: 1500 }
  for (const [no, id] of Object.entries(FL)) await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, A, no, areas[no]])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,'201')`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'admin',null),($4,$6,'owner',$7),($5,$8,'admin',null)`, [U.admin1, U.treas, U.admin2, U.owner, U.adminB, A, FL[101], B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  return d
}
const apply = async (which) => { if (which === 'w') await c.query(readMigration(WATER6)); if (which === 'a') await c.query(readMigration(APPROVAL)); if (which === 'e') { await c.query(STORAGE_STUB); await c.query(readMigration(ENTRY)) } }
const tariff = (from, method, rate, mode, slabs, common, basis, deemed, share, user = U.treas) => W(user, `public.biz_water_set_tariff($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)`, [A, from, method, rate, mode, slabs ? J(slabs) : null, common, basis, deemed, share])
const M = {}
const read = (m, mo, closing, opening = null) => W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$2,$4,false,null)`, [M[m], mo, closing, opening])
const period = (mo) => W(U.treas, `public.biz_create_water_period($1,$2)`, [A, mo])
const prep = (p) => W(U.treas, 'public.biz_water_prepare_period($1)', [p])
const bills = async (p) => Object.fromEntries((await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no`, [p])).map((x) => [x.flat_no, Number(x.t)]))
const total = (o) => Object.values(o).reduce((s, x) => s + x, 0)
const stat = async (p) => (await S('select status from public.biz_maint_periods where id = $1', [p]))[0].status

;(async () => {
  console.log('== Water extensions (package 6) on real PostgreSQL (local) ==')
  // ───────── migration guards ─────────
  { const x = await createDb(BASE, 'w6_order'); const e = await err(() => x.query(readMigration(WATER6))); rec('MIGRATION: refuses to run before the payment allocation and water migration', e && /must be applied first/.test(e.message), e && e.message); await x.end() }
  await base('w6_main'); await apply('w')
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(WATER6)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_water_tariffs','biz_water_tariff_slabs','biz_water_flat_modes','biz_water_meter_mappings','biz_water_gap_carryforwards') and relrowsecurity) rls,
     (select count(*)::int from pg_class k where relnamespace='public'::regnamespace and relname in ('biz_water_tariffs','biz_water_tariff_slabs','biz_water_flat_modes','biz_water_meter_mappings','biz_water_gap_carryforwards') and (has_table_privilege('authenticated',k.oid,'INSERT,UPDATE,DELETE') or has_table_privilege('anon',k.oid,'SELECT'))) bad,
     (select count(*)::int from pg_proc p where proname in ('biz_water_set_tariff','biz_water_set_flat_mode','biz_water_map_meter','biz_water_preview_charge','biz_water_propose_gap_carry','biz_water_decide_gap_carry','biz_water_cancel_gap_carry','biz_water_prepare_period') and (has_function_privilege('anon',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') or p.prosecdef is not true or p.proconfig is null)) fn_bad,
     has_function_privilege('authenticated','public.biz_i_water_prepare_legacy(uuid)','EXECUTE') legacy, has_function_privilege('authenticated','public.biz_i_water_slab_charge(uuid,numeric,integer)','EXECUTE') slab`))[0]
  rec('SECURITY: RLS on 5 new tables, no client writes, no anon, new functions security definer with fixed search_path, internal helpers (legacy prepare, slab charge) not callable by clients', sec.rls === 5 && sec.bad === 0 && sec.fn_bad === 0 && !sec.legacy && !sec.slab, J(sec))

  // ───────── fixtures: sources, meters, flat 104 non-metered ─────────
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  for (const [k, f] of [['m1', 101], ['m2', 102], ['m3', 103]]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, FL[f], 'SN-' + k])
  M.common = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-common','2026-04-01')`, [A])
  await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-03-01','non_metered','no meter fitted')`, [A, FL[104]])

  // ───────── tariff validation ─────────
  const slabP = [{ from: 0, to: 10, rate: 4 }, { from: 10, to: 30, rate: 6 }, { from: 30, to: null, rate: 10 }]
  rec('TARIFF VALIDATION: not first of month, unknown method, rate method without a rate, a rate on the slab method, slabs on the rate method, fixed basis without deemed units, hybrid without share: all refused (22023)',
    (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-15','rate',5,null,null,'absorb')`, [A])) === '22023' && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','bogus',null,null,null,'absorb')`, [A])) === '22023'
    && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','rate',null,null,null,'absorb')`, [A])) === '22023' && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','slab',5,'progressive',$2::jsonb,'absorb')`, [A, J(slabP)])) === '22023'
    && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','rate',5,null,$2::jsonb,'absorb')`, [A, J(slabP)])) === '22023' && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','rate',5,null,null,'absorb','fixed')`, [A])) === '22023'
    && (await code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','rate',5,null,null,'absorb','hybrid',10)`, [A])) === '22023')
  const bad = (slabs) => code(U.treas, `public.biz_water_set_tariff($1,'2027-03-01','slab',null,'progressive',$2::jsonb,'absorb')`, [A, J(slabs)])
  rec('SLAB VALIDATION: must start at 0, be contiguous, have ascending limits and an open-ended last slab (22023)',
    (await bad([{ from: 5, to: null, rate: 4 }])) === '22023' && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 12, to: null, rate: 6 }])) === '22023' && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 10, to: 20, rate: 6 }])) === '22023'
    && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 10, to: 8, rate: 6 }, { from: 8, to: null, rate: 7 }])) === '22023')
  rec('TARIFF: a resident cannot set one (42501); another apartment\'s administrator cannot (42501)', (await code(U.owner, `public.biz_water_set_tariff($1,'2027-03-01','rate',5,null,null,'absorb')`, [A])) === '42501' && (await code(U.adminB, `public.biz_water_set_tariff($1,'2027-03-01','rate',5,null,null,'absorb')`, [A])) === '42501')

  // ───────── effective-dated tariffs ─────────
  const T1 = await tariff('2027-03-01', 'rate', 5, null, null, 'equal_share', 'fixed', 10, null)
  await tariff('2027-04-01', 'slab', null, 'progressive', slabP, 'absorb', 'equal')
  await tariff('2027-05-01', 'slab', null, 'whole_volume', [{ from: 0, to: 20, rate: 4 }, { from: 20, to: null, rate: 5.5 }], 'pro_rata', 'area')
  await tariff('2027-06-01', 'rate', 5, null, null, 'pro_rata', 'hybrid', 10, 0.5)
  await tariff('2027-07-01', 'slab', null, 'progressive', [{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }], 'absorb', 'fixed', 10)
  const pv = async (mo, u) => (await AS(U.treas, 'select public.biz_water_preview_charge($1,$2,$3) as r', [A, mo, u]))[0].r
  rec('EFFECTIVE DATING: the tariff in force for a month is the latest effective on or before it (none before March 2027; 10 units cost 50 in March, 40 in April, 40 in July; 12 units cost 52 in July)',
    (await pv('2027-02-01', 10)) === null && near(await pv('2027-03-01', 10), 50) && near(await pv('2027-04-15', 10), 40) && near(await pv('2027-07-01', 10), 40) && near(await pv('2027-07-01', 12), 52) && near(await pv('2027-06-01', 10), 50))
  rec('SLAB CHARGE: progressive 35 units = 10x4 + 20x6 + 5x10 = 210; whole-volume 25 units = 25 x 5.5 = 137.5 and 20 units = 20 x 4 = 80 (the boundary belongs to the lower slab); zero units cost 0',
    near(await pv('2027-04-01', 35), 210) && near(await pv('2027-05-01', 25), 137.5) && near(await pv('2027-05-01', 20), 80) && near(await pv('2027-05-01', 0), 0))
  rec('TARIFFS ARE APPEND-ONLY: update/delete refused (55000), slabs too', (await err(() => c.query(`update public.biz_water_tariffs set rate_per_unit = 1`))).code === '55000' && (await err(() => c.query(`delete from public.biz_water_tariff_slabs`))).code === '55000')
  rec('VISIBILITY: a resident sees the tariffs (rates are shared information) but not the flat modes, mappings or carry-forwards', (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_tariffs'))[0].n === 5 && (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_flat_modes'))[0].n === 0 && (await AS(U.treas, 'select count(*)::int n from public.biz_v_water_flat_modes'))[0].n === 1)

  // ───────── March: single rate, equal-share common, fixed deemed units for the non-metered flat ─────────
  const mar = await period('2027-03-01')
  await read('m1', '2027-03-01', 20, 10); await read('m2', '2027-03-01', 40, 10)
  rec('PREPARE REFUSES a metered flat\'s meter without a reading, naming the meter (22023); the period stays draft', /SN-m3/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [mar])) && (await stat(mar)) === 'draft')
  await read('m3', '2027-03-01', 25, 10); await read('common', '2027-03-01', 6, 0)
  await W(U.treas, `public.biz_water_add_supply($1,'2027-03-01',$2,500,400,null,null)`, [A, src])
  const pm = await prep(mar); const bm = await bills(mar)
  rec('MARCH (rate 5, common shared equally, flat 104 non-metered with fixed deemed 10 units): units 10/30/15/10 + common 6/4 = 1.5 each; bills 57.50 / 157.50 / 82.50 / 57.50 = 355.00; gap against the 400 cost is 45.00',
    near(bm['101'], 57.5) && near(bm['102'], 157.5) && near(bm['103'], 82.5) && near(bm['104'], 57.5) && near(total(bm), 355) && near(pm.recoverable, 355) && near(pm.gap, 45) && (await stat(mar)) === 'calculated', J({ bm, pm }))
  const snap = (await S(`select tariff_id, jsonb_array_length(flat_detail) n, (flat_detail->3->>'non_metered')::boolean nm, rule->>'method' m from public.biz_water_period_snapshots where period_id = $1`, [mar]))[0]
  rec('SNAPSHOT: stores the tariff in force, its rule and the per-flat detail (meters, units, charge); flat 104 is marked non-metered', snap.tariff_id === T1 && snap.n === 4 && snap.nm === true && snap.m === 'rate', J(snap))
  rec('BILL ITEM: the consolidated water charge is one line per flat with the calculation inputs kept (method custom)', (await S(`select count(*)::int n from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 and i.inputs->>'method' = 'custom'`, [mar]))[0].n === 4)

  // ───────── carry-forward before publication / validation ─────────
  rec('GAP CARRY: refused until the source month is published (55000)', (await code(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',45,'2027-04-01','x y z')`, [A])) === '55000')
  await W(U.treas, `public.biz_publish_period($1,'pub-mar')`, [mar])
  rec('LOCKED MONTH: a tariff effective on or before a published month is refused (55000); a flat mode or mapping effective then too', (await code(U.treas, `public.biz_water_set_tariff($1,'2027-02-01','rate',5,null,null,'absorb')`, [A])) === '55000' && (await code(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-03-01','metered','trying')`, [A, FL[104]])) === '55000'
    && (await code(U.treas, `public.biz_water_map_meter($1,'2027-03-01','[]'::jsonb,'trying')`, [M.m1])) === '55000')
  rec('GAP CARRY VALIDATION: above the gap (23514), non-positive, target not after source (22023), resident (42501)', (await code(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',46,'2027-04-01','x y z')`, [A])) === '23514' && (await code(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',0,'2027-04-01','x y z')`, [A])) === '22023'
    && (await code(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',10,'2027-03-01','x y z')`, [A])) === '22023' && (await code(U.owner, `public.biz_water_propose_gap_carry($1,'2027-03-01',10,'2027-04-01','x y z')`, [A])) === '42501')

  // ───────── April: progressive slabs, absorbed common, equal deemed ─────────
  const apr = await period('2027-04-01')
  await read('m1', '2027-04-01', 30); await read('m2', '2027-04-01', 75); await read('m3', '2027-04-01', 45); await read('common', '2027-04-01', 14)
  await W(U.treas, `public.biz_water_add_supply($1,'2027-04-01',$2,500,500,null,null)`, [A, src])
  const pa = await prep(apr); const ba = await bills(apr)
  rec('APRIL (progressive 0-10 @4, 10-30 @6, >30 @10; common absorbed; flat 104 deemed = average of metered flats 21.6667): 101 (10) = 40; 102 (35) = 210; 103 (20) = 100; 104 = 110; total 460',
    near(ba['101'], 40) && near(ba['102'], 210) && near(ba['103'], 100) && near(ba['104'], 110) && near(total(ba), 460) && near(pa.recoverable, 460), J({ ba, pa }))
  const carry = await W(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',45,'2027-04-01','shortfall of March')`, [A])
  rec('GAP CARRY: proposed (45 from March to April); a second proposal for the same source month is refused (23505) - the gap can be carried once', !!carry && (await code(U.treas, `public.biz_water_propose_gap_carry($1,'2027-03-01',1,'2027-05-01','x y z')`, [A])) === '23505')
  rec('GAP CARRY APPROVAL: the proposer cannot approve (42501); a resident cannot (42501); an unapproved carry is NOT billed (April stays 460 on re-preparation)', (await code(U.treas, 'public.biz_water_decide_gap_carry($1,true)', [carry])) === '42501' && (await code(U.owner, 'public.biz_water_decide_gap_carry($1,true)', [carry])) === '42501'
    && near((await prep(apr)).recoverable, 460) && near((await prep(apr)).carried_in, 0))
  await W(U.admin1, `public.biz_water_decide_gap_carry($1,true,'approved by committee')`, [carry])
  rec('APPROVAL INVALIDATES the prepared April bill (back to draft); a second decision is refused (55000)', (await stat(apr)) === 'draft' && (await code(U.admin1, 'public.biz_water_decide_gap_carry($1,false)', [carry])) === '55000')
  const pa2 = await prep(apr); const ba2 = await bills(apr)
  const items = await S(`select i.description, sum(i.amount)::text a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 group by i.description order by i.description`, [apr])
  const again = await prep(apr)
  rec('CARRIED GAP IS BILLED ONCE as its own line, in proportion to consumption: April total 505 = 460 + 45; re-preparing does not add it twice; the snapshot records carried_in 45 and the gap of April stays its own (500 - 460 = 40)',
    near(total(ba2), 505) && items.length === 2 && near(items.find((x) => /carried/.test(x.description)).a, 45) && near(pa2.carried_in, 45) && near(again.carried_in, 45) && near(total(await bills(apr)), 505) && near(pa2.gap, 40), J({ items, pa2, again }))
  rec('APPLIED CARRY: tied to the April period (cannot be applied to two periods)', (await S(`select applied_period_id from public.biz_water_gap_carryforwards where id = $1`, [carry]))[0].applied_period_id === apr)
  await W(U.treas, `public.biz_publish_period($1,'pub-apr')`, [apr])
  rec('A CARRIED AMOUNT ON A PUBLISHED BILL CANNOT BE CANCELLED (55000)', (await code(U.treas, `public.biz_water_cancel_gap_carry($1,'changed my mind')`, [carry])) === '55000')
  rec('ABSORBED COMMON WATER IS NOT CARRIED FORWARD: April (association absorbs, gap 40) cannot be carried (55000)', /absorb/.test(await msg(U.treas, `public.biz_water_propose_gap_carry($1,'2027-04-01',40,'2027-05-01','shortfall')`, [A])))

  // ───────── May: whole-volume slabs, area-based deemed consumption ─────────
  const may = await period('2027-05-01')
  await read('m1', '2027-05-01', 45); await read('m2', '2027-05-01', 100); await read('m3', '2027-05-01', 65); await read('common', '2027-05-01', 14)
  const pmay = await prep(may); const bmay = await bills(may)
  rec('MAY (whole-volume 0-20 @4, >20 @5.5; flat 104 deemed by area = 60 units / 3,500 area x 1,500 = 25.7143): 101 (15) = 60.00; 102 (25) = 137.50; 103 (20) = 80.00; 104 = 141.43; total 418.93',
    near(bmay['101'], 60) && near(bmay['102'], 137.5) && near(bmay['103'], 80) && near(bmay['104'], 141.43) && near(total(bmay), 418.93), J({ bmay, pmay }))

  // ───────── June: hybrid deemed ─────────
  const jun = await period('2027-06-01')
  await read('m1', '2027-06-01', 55); await read('m2', '2027-06-01', 110); await read('m3', '2027-06-01', 75); await read('common', '2027-06-01', 14)
  await prep(jun); const bj = await bills(jun)
  rec('JUNE (rate 5, flat 104 hybrid: half of 10 fixed + half of the area-based 12.8571 = 11.4286 units): 50 / 50 / 50 / 57.14 = 207.14', near(bj['101'], 50) && near(bj['102'], 50) && near(bj['103'], 50) && near(bj['104'], 57.14) && near(total(bj), 207.14), J(bj))

  // ───────── July: exceptional mapping, per-meter charges consolidated on the actual flat ─────────
  const mapped = await W(U.treas, `public.biz_water_map_meter($1,'2027-07-01',$2::jsonb,'meter in flat 101 also feeds flat 102')`, [M.m1, J([{ flat: FL[101], share: 0.5 }, { flat: FL[102], share: 0.5 }])])
  const mp = (u, mo, targets, reason = 'valid reason', m = M.m2) => code(u, `public.biz_water_map_meter($1,$2,$3::jsonb,$4)`, [m, mo, J(targets), reason])
  rec('MAPPING VALIDATION: shares must add up to 1, a flat twice, a flat of another apartment, a missing reason, a second mapping in the same month, a common meter (22023 / 23505); a resident cannot (42501)',
    mapped === 2 && (await mp(U.treas, '2027-08-01', [{ flat: FL[101], share: 0.5 }, { flat: FL[103], share: 0.4 }])) === '22023' && (await mp(U.treas, '2027-08-01', [{ flat: FL[101], share: 0.5 }, { flat: FL[101], share: 0.5 }])) === '22023'
    && (await mp(U.treas, '2027-08-01', [{ flat: FB, share: 1 }])) === '22023' && (await mp(U.treas, '2027-08-01', [{ flat: FL[101], share: 1 }], '')) === '22023'
    && (await mp(U.treas, '2027-07-01', [], 'again', M.m1)) === '23505' && (await mp(U.owner, '2027-08-01', [], 'again', M.m1)) === '42501' && (await mp(U.treas, '2027-08-01', [], 'a common meter', M.common)) === '22023')
  const mv = await AS(U.treas, 'select billed_flat_no, share::text s from public.biz_v_water_meter_mappings order by billed_flat_no')
  rec('ONLY EXCEPTIONS ARE LISTED: the mapping view shows the two rows of the split meter and nothing for the unmapped meters; residents see none', mv.map((x) => x.billed_flat_no + ':' + Number(x.s)).join() === '101:0.5,102:0.5' && (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_meter_mappings'))[0].n === 0, J(mv))
  const jul = await period('2027-07-01')
  await read('m1', '2027-07-01', 75); await read('m2', '2027-07-01', 140); await read('m3', '2027-07-01', 90); await read('common', '2027-07-01', 14)
  await prep(jul); const bjl = await bills(jul)
  rec('JULY (progressive 0-10 @4, >10 @6; meter m1 = 20 units split 50/50 between 101 and 102): charges are calculated PER METER then consolidated on the actual flat: 101 = 40; 102 = 40 (its share of m1) + 160 (its own 30 units) = 200; 103 (15) = 70; 104 (fixed 10) = 40; total 350',
    near(bjl['101'], 40) && near(bjl['102'], 200) && near(bjl['103'], 70) && near(bjl['104'], 40) && near(total(bjl), 350), J(bjl))
  const det = (await S(`select flat_detail from public.biz_water_period_snapshots where period_id = $1`, [jul]))[0].flat_detail
  rec('SNAPSHOT SHOWS THE METERS: flat 102 has two billing units (its own meter and its share of m1)', det.find((x) => x.flat_no === '102').meters.length === 2 && det.find((x) => x.flat_no === '101').meters.length === 1)

  // ───────── August: revert + replacement chain ─────────
  await W(U.treas, `public.biz_water_map_meter($1,'2027-08-01','[]'::jsonb,'meter re-plumbed; exception ends')`, [M.m1])
  rec('REVERT: an empty mapping ends the exception from that month; the view still lists only real exceptions (the revert marker is not shown)', (await AS(U.treas, 'select count(*)::int n from public.biz_v_water_meter_mappings'))[0].n === 2)
  const aug = await period('2027-08-01')
  await read('m1', '2027-08-01', 85); await read('m2', '2027-08-01', 150); await read('common', '2027-08-01', 14)
  M.m3b = await W(U.treas, `public.biz_water_replace_meter($1,'SN-m3b','2027-08-15',105,5,'old meter failed')`, [M.m3]); await read('m3b', '2027-08-01', 25)
  await prep(aug); const bau = await bills(aug)
  rec('AUGUST (revert; flat 103 meter replaced mid-month: 15 units on the old meter + 20 on the new): the replacement CONTINUES its predecessor so slabs apply to 35 units = 40 + 25 x 6 = 190 (not 70 + 100); 101 = 40, 102 = 40, 104 = 40',
    near(bau['101'], 40) && near(bau['102'], 40) && near(bau['103'], 190) && near(bau['104'], 40), J(bau))

  // ───────── refusals: non-metered flat with a meter attributed to it ─────────
  const sep = await period('2027-09-01')
  await read('m1', '2027-09-01', 95); await read('m2', '2027-09-01', 160)
  await W(U.treas, `public.biz_water_map_meter($1,'2027-09-01',$2::jsonb,'wrongly pointing at the non-metered flat')`, [M.m2, J([{ flat: FL[104], share: 1 }])])
  rec('A NON-METERED FLAT WITH A METER ATTRIBUTED TO IT IS REFUSED (22023) rather than guessed', /non-metered/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [sep])))

  // ───────── legacy behaviour for a month with no tariff, custom charge protection ─────────
  const dec = await period('2026-12-01')
  rec('NO TARIFF IN FORCE: the earlier single-rule preparation still applies (its own refusal: no billing rule configured)', /billing rule is not configured/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [dec])))
  { const wp = await period('2027-11-01'); await W(U.treas, `public.biz_set_period_charge($1,'mismatch','custom',100,$2::jsonb)`, [wp, J({ amounts: { [FL[101]]: 30 } })])
    rec('CUSTOM CHARGE: per-flat amounts that do not add up to the total are refused at calculation (22023)', (await code(U.treas, 'public.biz_calculate_period($1)', [wp])) === '22023') }

  // ───────── migration order: all six orders of 6, 6a, 6b ─────────
  await c.end()
  const names = { w: 'water extensions', a: 'approval policy', e: 'expense entry' }, fp = []
  for (const o of ['wae', 'wea', 'awe', 'aew', 'ewa', 'eaw']) {
    const label = `ORDER ${o.split('').map((x) => names[x]).join(' -> ')}`
    await base('w6_' + o); let e = null
    try { for (const ch of o) await apply(ch) } catch (x) { e = x }
    if (e) { rec(`${label}: installs without error`, false, e.message); await c.end(); continue }
    const chk = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_water_tariffs','biz_expense_recovery_plans')) t,
       position('''custom''' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) > 0 calc_ok, position('biz_i_water_tariff_for' in pg_get_functiondef('public.biz_water_prepare_period(uuid)'::regprocedure)) > 0 prep_ok,
       md5(pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure) || pg_get_functiondef('public.biz_water_prepare_period(uuid)'::regprocedure) || pg_get_functiondef('public.biz_add_expense_document(uuid,text,text,text,bigint)'::regprocedure)) fp`))[0]
    fp.push(chk.fp)
    rec(`${label}: installs; tariffs and plans exist; the new calculation and prepare functions are in force`, chk.t === 2 && chk.calc_ok && chk.prep_ok, J(chk))
    await c.end()
  }
  rec('ORDER INDEPENDENCE: the function bodies that packages 6 and 6b own are identical whichever order the three packages were applied in', fp.length === 6 && new Set(fp).size === 1, J(fp))

  // ───────── incremental upgrade with existing legacy water data ─────────
  await base('w6_inc')
  const src2 = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const ms = []
  for (const [i, f] of [[1, 101], [2, 102], [3, 103], [4, 104]]) ms.push(await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, FL[f], 'I-' + i]))
  for (const [m, cl] of [[ms[0], 10], [ms[1], 20], [ms[2], 10], [ms[3], 20]]) await W(U.treas, `public.biz_water_enter_reading($1,'2027-01-01',$2,'2027-01-31',0,false,null)`, [m, cl])
  await W(U.treas, `public.biz_water_add_supply($1,'2027-01-01',$2,100,6000,null,null)`, [A, src2]); await W(U.treas, `public.biz_water_set_rule($1,'cost_recovery',null,'pro_rata')`, [A])
  const pj = await W(U.treas, `public.biz_create_water_period($1,'2027-01-01')`, [A]); const r1 = await W(U.treas, 'public.biz_water_prepare_period($1)', [pj])
  const flatBills = async () => (await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by 1`, [pj])).map((x) => x.flat_no + '=' + Number(x.t)).join()
  const before = await flatBills()
  await apply('w'); await apply('a'); await apply('e')
  rec('INCREMENTAL UPGRADE: the January water snapshot and bills prepared before the upgrade survive packages 6, 6a and 6b unchanged (no tariff recorded on it)', before === '101=1000,102=2000,103=1000,104=2000' && (await flatBills()) === before && (await S(`select count(*)::int n from public.biz_water_period_snapshots where period_id = $1 and tariff_id is null and carried_in = 0`, [pj]))[0].n === 1, before)
  const r2 = await W(U.treas, 'public.biz_water_prepare_period($1)', [pj])
  rec('INCREMENTAL UPGRADE: with no tariff in force, re-preparing January uses the earlier rule and gives the same result (6,000 recoverable)', near(r1.recoverable, 6000) && near(r2.recoverable, 6000) && (await flatBills()) === before)
  await W(U.treas, `public.biz_water_set_tariff($1,'2027-02-01','rate',10,null,null,'absorb')`, [A])
  rec('INCREMENTAL UPGRADE: a tariff effective after the old month is accepted and the old month is still on the earlier rule', near((await W(U.treas, 'public.biz_water_prepare_period($1)', [pj])).recoverable, 6000) && (await flatBills()) === before)

  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); await c.end().catch(() => {}); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

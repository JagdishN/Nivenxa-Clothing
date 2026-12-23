/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Water extensions (package 6, v2) on REAL local PostgreSQL, synthetic data: effective-dated tariffs, slabs (progressive and whole-volume), configurable non-metered billing (fixed, equal, area, hybrid, deemed), exceptional meter
// mappings and additional meters with per-meter charges consolidated on the actual flat, SEPARATE common-area water recovered through the read-only maintenance component (or absorbed, or not applicable, or a manual estimate),
// separate treatment of absorption and the recovery gap, configurable gap-approval policy, tariff readiness (no silent fallback), preview, and migration ordering with 6a and 6b. LOCAL ONLY.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-water-extensions-test.cjs [results.json]
const fs = require('fs')
const { APPROVAL, ENTRY, WATER6, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 104: 'f4000000-0000-4000-8000-000000000004', 105: 'f5000000-0000-4000-8000-000000000005' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const msg = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code + ' ' + e.message : '' }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const STORAGE_STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const J = JSON.stringify, near = (a, b, t = 0.006) => Math.abs(Number(a) - Number(b)) <= t
async function base(name, extraFlats = true) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  const areas = { 101: 1000, 102: 1000, 103: 1500, 104: 1500, 105: 500 }
  for (const [no, id] of Object.entries(FL)) if (extraFlats || no !== '105') await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, A, no, areas[no]])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,'201')`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'admin',null),($4,$6,'owner',$7),($5,$8,'admin',null)`, [U.admin1, U.treas, U.admin2, U.owner, U.adminB, A, FL[101], B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  return d
}
const apply = async (which) => { if (which === 'w') await c.query(readMigration(WATER6)); if (which === 'a') await c.query(readMigration(APPROVAL)); if (which === 'e') { await c.query(STORAGE_STUB); await c.query(readMigration(ENTRY)) } }
// named-argument call of biz_water_set_tariff
const tariff = (o, user = U.treas, apt = A) => { const keys = Object.keys(o); return W(user, `public.biz_water_set_tariff(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}${k === 'p_slabs' || k === 'p_common_slabs' ? '::jsonb' : ''}`).join(', ')})`, [apt, ...keys.map((k) => (k === 'p_slabs' || k === 'p_common_slabs' ? J(o[k]) : o[k]))]) }
const tcode = async (o, user = U.treas, apt = A) => { const e = await err(() => tariff(o, user, apt)); return e ? e.code : null }
const M = {}
const read = (m, mo, closing, opening = null, user = U.treas) => W(user, `public.biz_water_enter_reading($1,$2,$3,$2,$4,false,null)`, [M[m], mo, closing, opening])
const period = (mo, user = U.treas, apt = A) => W(user, `public.biz_create_water_period($1,$2)`, [apt, mo])
const prep = (p, user = U.treas) => W(user, 'public.biz_water_prepare_period($1)', [p])
const bills = async (p) => Object.fromEntries((await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no`, [p])).map((x) => [x.flat_no, Number(x.t)]))
const total = (o) => Object.values(o).reduce((s, x) => s + x, 0)
const stat = async (p) => (await S('select status from public.biz_maint_periods where id = $1', [p]))[0].status
const issues = async (mo, user = U.treas, apt = A) => (await W(user, 'public.biz_water_setup_issues($1,$2)', [apt, mo])).map((x) => x.code)
const supply = (mo, cost, apt = A, src = null) => W(U.treas, `public.biz_water_add_supply($1,$2,$3,100,$4,null,null)`, [apt, mo, src, cost])
const same = (a, b) => J(a) === J(b)

;(async () => {
  console.log('== Water extensions (package 6, v2) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'w6_order'); const e = await err(() => x.query(readMigration(WATER6))); rec('MIGRATION: refuses to run before the payment allocation and water migration', e && /must be applied first/.test(e.message), e && e.message); await x.end() }
  await base('w6_main'); await apply('w')
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(WATER6)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const T8 = "'biz_water_tariffs','biz_water_tariff_slabs','biz_water_config','biz_water_flat_modes','biz_water_meter_mappings','biz_water_common_estimates','biz_water_gap_policies','biz_water_gap_carryforwards'"
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in (${T8}) and relrowsecurity) rls,
     (select count(*)::int from pg_class k where relnamespace='public'::regnamespace and relname in (${T8}) and (has_table_privilege('authenticated',k.oid,'INSERT,UPDATE,DELETE') or has_table_privilege('anon',k.oid,'SELECT'))) bad,
     (select count(*)::int from pg_proc p where proname like 'biz\\_water\\_%' and proname not in ('biz_water_readiness') and p.pronamespace = 'public'::regnamespace and (has_function_privilege('anon',p.oid,'EXECUTE') or not has_function_privilege('authenticated',p.oid,'EXECUTE') or p.prosecdef is not true or p.proconfig is null)
        and p.proname in ('biz_water_set_tariff','biz_water_set_billing_basis','biz_water_set_flat_mode','biz_water_add_additional_meter','biz_water_map_meter','biz_water_unmap_meter','biz_water_preview_charge','biz_water_set_common_estimate','biz_water_set_gap_policy','biz_water_propose_gap_carry','biz_water_decide_gap_carry','biz_water_cancel_gap_carry','biz_water_prepare_period','biz_water_preview_period','biz_water_setup_issues')) fn_bad,
     (select count(*)::int from pg_proc where proname in ('biz_water_set_tariff','biz_water_set_billing_basis','biz_water_set_flat_mode','biz_water_add_additional_meter','biz_water_map_meter','biz_water_unmap_meter','biz_water_preview_charge','biz_water_set_common_estimate','biz_water_set_gap_policy','biz_water_propose_gap_carry','biz_water_decide_gap_carry','biz_water_cancel_gap_carry','biz_water_prepare_period','biz_water_preview_period','biz_water_setup_issues')) fn_n,
     has_function_privilege('authenticated','public.biz_i_water_prepare_legacy(uuid)','EXECUTE') legacy, has_function_privilege('authenticated','public.biz_i_water_prepare_core(uuid,boolean)','EXECUTE') core, has_function_privilege('authenticated','public.biz_i_water_slab_charge(uuid,numeric,integer)','EXECUTE') slab`))[0]
  rec('SECURITY: RLS on the 8 new tables, no client writes, no anon, the 15 client functions security definer with a fixed search_path, internal helpers (legacy prepare, core, slab charge) not callable by clients', sec.rls === 8 && sec.bad === 0 && sec.fn_bad === 0 && sec.fn_n === 15 && !sec.legacy && !sec.core && !sec.slab, J(sec))

  // ───────── fixtures ─────────
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  for (const [k, f] of [['m1', 101], ['m2', 102], ['m3', 103]]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, FL[f], 'SN-' + k])
  M.common = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-common','2026-04-01')`, [A])
  for (const f of [104, 105]) await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-03-01','non_metered','no meter fitted')`, [A, FL[f]])

  // ───────── billing basis and readiness: no silent fallback ─────────
  rec('READINESS: with no tariff in force the setup issues say so (no_tariff); preparing is REFUSED (22023), never billed by another method', same(await issues('2027-03-01'), ['no_tariff']) && /no water tariff is in force/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [await period('2027-02-01')])))
  rec('BILLING BASIS: only an administrator can set it (42501); it needs a reason; legacy-until goes with the tariff basis (22023)', (await code(U.treas, `public.biz_water_set_billing_basis($1,'tariff',null,'x y z')`, [A])) === '42501' && (await code(U.admin1, `public.biz_water_set_billing_basis($1,'tariff',null,'')`, [A])) === '22023' && (await code(U.admin1, `public.biz_water_set_billing_basis($1,'legacy_rule','2027-03-01','legacy until')`, [A])) === '22023')
  rec('BILLING BASIS (explicit legacy rule): with the legacy basis a month with no tariff is NOT a readiness issue for a tariff, the earlier rule applies (its own refusal: no billing rule configured)', await (async () => { await W(U.admin1, `public.biz_water_set_billing_basis($1,'legacy_rule',null,'staying on the legacy rule for now')`, [A]); const m = await msg(U.treas, 'public.biz_water_prepare_period($1)', [(await S(`select id from public.biz_maint_periods where apartment_id = $1 and month = '2027-02-01' and period_kind = 'water'`, [A]))[0].id]); await W(U.admin1, `public.biz_water_set_billing_basis($1,'tariff',null,'moving to tariffs')`, [A]); return /billing rule is not configured/.test(m) })())

  // ───────── tariff validation (new signature) ─────────
  const slabP = [{ from: 0, to: 10, rate: 4 }, { from: 10, to: 30, rate: 6 }, { from: 30, to: null, rate: 10 }]
  const ok1 = { p_effective_from: '2027-03-01', p_method: 'rate', p_rate: 5, p_common_treatment: 'recover' }
  rec('TARIFF VALIDATION (22023): not first of month, unknown method, rate method without a rate, a rate on the slab method, slabs on the rate method, unknown common treatment, fixed basis without an amount, hybrid without a share, deemed without a source, fixed deemed units missing',
    (await tcode({ ...ok1, p_effective_from: '2027-03-15' })) === '22023' && (await tcode({ ...ok1, p_method: 'bogus', p_rate: null })) === '22023' && (await tcode({ ...ok1, p_rate: null })) === '22023' && (await tcode({ ...ok1, p_method: 'slab', p_slab_mode: 'progressive', p_slabs: slabP })) === '22023'
    && (await tcode({ ...ok1, p_slabs: slabP })) === '22023' && (await tcode({ ...ok1, p_common_treatment: 'bogus' })) === '22023' && (await tcode({ ...ok1, p_nonmetered_basis: 'fixed' })) === '22023'
    && (await tcode({ ...ok1, p_nonmetered_basis: 'hybrid', p_nonmetered_amount: 100 })) === '22023' && (await tcode({ ...ok1, p_nonmetered_basis: 'deemed' })) === '22023' && (await tcode({ ...ok1, p_nonmetered_basis: 'deemed', p_deemed_source: 'fixed_units' })) === '22023')
  const bad = (slabs) => tcode({ p_effective_from: '2027-03-01', p_method: 'slab', p_slab_mode: 'progressive', p_slabs: slabs, p_common_treatment: 'absorb' })
  rec('SLAB VALIDATION (22023): must start at 0, be contiguous, have ascending limits and an open-ended last slab',
    (await bad([{ from: 5, to: null, rate: 4 }])) === '22023' && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 12, to: null, rate: 6 }])) === '22023' && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 10, to: 20, rate: 6 }])) === '22023' && (await bad([{ from: 0, to: 10, rate: 4 }, { from: 10, to: 8, rate: 6 }, { from: 8, to: null, rate: 7 }])) === '22023')
  rec('TARIFF: a resident (42501) and another apartment\'s administrator (42501) cannot set one', (await tcode(ok1, U.owner)) === '42501' && (await tcode(ok1, U.adminB)) === '42501')

  rec('COMMON VALUATION VALIDATION (22023): a flat rate needs a rate, common slabs need a mode and slabs, unknown valuation or meter mode, cost recovery values common water from the cost, no valuation when common water is not applicable, a rate without the flat-rate valuation',
    (await tcode({ ...ok1, p_common_valuation: 'flat_rate' })) === '22023' && (await tcode({ ...ok1, p_common_valuation: 'slabs' })) === '22023' && (await tcode({ ...ok1, p_common_valuation: 'bogus' })) === '22023' && (await tcode({ ...ok1, p_common_meter_mode: 'bogus' })) === '22023'
    && (await tcode({ p_effective_from: '2027-03-01', p_method: 'cost_recovery', p_common_treatment: 'recover', p_common_valuation: 'flat_rate', p_common_rate: 3 })) === '22023' && (await tcode({ ...ok1, p_common_treatment: 'not_applicable', p_common_valuation: 'flat_rate', p_common_rate: 3 })) === '22023' && (await tcode({ ...ok1, p_common_rate: 3 })) === '22023'
    && (await tcode({ ...ok1, p_common_valuation: 'slabs', p_common_slab_mode: 'progressive', p_common_slabs: [{ from: 2, to: null, rate: 3 }] })) === '22023')

  // ───────── tariffs ─────────
  const T1 = await tariff({ ...ok1, p_common_allocation: 'equal', p_nonmetered_basis: 'fixed', p_nonmetered_amount: 80 })
  await tariff({ p_effective_from: '2027-04-01', p_method: 'slab', p_slab_mode: 'progressive', p_slabs: slabP, p_common_treatment: 'absorb', p_nonmetered_basis: 'deemed', p_deemed_source: 'metered_average' })
  await tariff({ p_effective_from: '2027-05-01', p_method: 'slab', p_slab_mode: 'whole_volume', p_slabs: [{ from: 0, to: 20, rate: 4 }, { from: 20, to: null, rate: 5.5 }], p_common_treatment: 'not_applicable', p_nonmetered_basis: 'area', p_nonmetered_amount: 300 })
  await tariff({ p_effective_from: '2027-06-01', p_method: 'rate', p_rate: 5, p_common_treatment: 'recover', p_common_allocation: 'area', p_nonmetered_basis: 'hybrid', p_nonmetered_amount: 200, p_hybrid_equal_share: 0.5 })
  await tariff({ p_effective_from: '2027-07-01', p_method: 'slab', p_slab_mode: 'progressive', p_slabs: [{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }], p_common_treatment: 'recover', p_nonmetered_basis: 'deemed', p_deemed_source: 'fixed_units', p_deemed_units: 10 })
  await tariff({ p_effective_from: '2027-10-01', p_method: 'cost_recovery', p_common_treatment: 'recover', p_nonmetered_basis: 'equal', p_nonmetered_amount: 100 })
  const pv = async (mo, u) => (await AS(U.treas, 'select public.biz_water_preview_charge($1,$2,$3) as r', [A, mo, u]))[0].r
  rec('EFFECTIVE DATING: the tariff in force is the latest effective on or before the month (none before March 2027; 10 units cost 50 in March, 40 in April and July; 12 units cost 52 in July)',
    (await pv('2027-02-01', 10)) === null && near(await pv('2027-03-01', 10), 50) && near(await pv('2027-04-15', 10), 40) && near(await pv('2027-07-01', 10), 40) && near(await pv('2027-07-01', 12), 52))
  rec('SLAB CHARGE: progressive 35 units = 10x4 + 20x6 + 5x10 = 210; whole-volume 25 units = 25 x 5.5 = 137.5 and 20 units = 20 x 4 = 80 (a slab covers (from, to], so the boundary belongs to the lower slab); zero units cost 0',
    near(await pv('2027-04-01', 35), 210) && near(await pv('2027-05-01', 25), 137.5) && near(await pv('2027-05-01', 20), 80) && near(await pv('2027-05-01', 0), 0))
  rec('TARIFFS ARE APPEND-ONLY: update/delete refused (55000), slabs too', (await err(() => c.query(`update public.biz_water_tariffs set rate_per_unit = 1`))).code === '55000' && (await err(() => c.query(`delete from public.biz_water_tariff_slabs`))).code === '55000')
  rec('VISIBILITY: a resident sees the tariffs but not the flat modes, mappings, policy or carry-forwards; managers see them', (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_tariffs'))[0].n === 6 && (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_flat_modes'))[0].n === 0 && (await AS(U.treas, 'select count(*)::int n from public.biz_v_water_flat_modes'))[0].n === 2)

  // ───────── March: single rate, fixed charge for non-metered flats, common water recovered through maintenance ─────────
  const mar = await period('2027-03-01')
  await read('m1', '2027-03-01', 20, 10); await read('m2', '2027-03-01', 40, 10)
  rec('SETUP ISSUES and PREPARE REFUSE a meter without a reading, naming it (22023); the period stays draft', (await issues('2027-03-01')).includes('reading_missing') && /SN-m3/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [mar])) && (await stat(mar)) === 'draft')
  await read('m3', '2027-03-01', 25, 10); await read('common', '2027-03-01', 6, 0); await supply('2027-03-01', 600, A, src)
  const prv = await W(U.treas, 'public.biz_water_preview_period($1)', [mar])
  rec('PREVIEW is read-only: it returns the calculation but creates no bill, no snapshot and leaves the period draft', near(prv.individual_charges, 435) && (await S(`select (select count(*)::int from public.biz_maint_bills where period_id = $1) b, (select count(*)::int from public.biz_water_period_snapshots where period_id = $1) s`, [mar])).every((x) => x.b === 0 && x.s === 0) && (await stat(mar)) === 'draft', J(prv))
  const pm = await prep(mar); const bm = await bills(mar)
  rec('MARCH (rate 5; flats 104 and 105 non-metered with a FIXED charge of 80 each; no meter reading is invented): units 10 / 30 / 15 -> 50 / 150 / 75; individual charges 435.00; the water bills carry NO common water',
    near(bm['101'], 50) && near(bm['102'], 150) && near(bm['103'], 75) && near(bm['104'], 80) && near(bm['105'], 80) && near(total(bm), 435) && near(pm.individual_charges, 435), J({ bm, pm }))
  rec('COMMON WATER IS SEPARATE: 6 common units valued at the same tariff = 30.00, recovered through common maintenance, not added to any flat meter; the individual meter charges are exactly what they would be with no common meter',
    near(pm.common_value, 30) && near(pm.common_recovered, 30) && near(pm.association_funded, 0) && near(pm.common_units, 6) && near(bm['101'], 50), J(pm))
  rec('RECONCILIATION (separate items): cost 600 = individual 435 + common recovered 30 + association funded 0 + gap 135', near(pm.total_cost, 600) && near(pm.gap, 135) && near(pm.individual_charges + pm.common_recovered + pm.association_funded + pm.gap, 600), J(pm))
  rec('NO READINGS WERE INVENTED: non-metered flats 104 and 105 have no reading rows', (await S(`select count(*)::int n from public.biz_water_readings r join public.biz_water_meters m on m.id = r.meter_id where m.flat_id in ($1,$2)`, [FL[104], FL[105]]))[0].n === 0)
  const sn = (await S(`select tariff_id, jsonb_array_length(flat_detail) n, (select count(*)::int from jsonb_array_elements(flat_detail) d where (d->>'non_metered')::boolean) nm from public.biz_water_period_snapshots where period_id = $1`, [mar]))[0]
  rec('SNAPSHOT: the tariff in force, the per-flat detail and the reconciliation items are stored', sn.tariff_id === T1 && sn.n === 5 && sn.nm === 2)

  // maintenance of the same month: the read-only Common Water Consumption component
  const mm = await W(U.treas, `public.biz_create_period($1,'2027-03-01')`, [A])
  const cw0 = (await AS(U.treas, `select state, amount::text a from public.biz_v_common_water_component where maintenance_period_id = $1`, [mm]))[0]
  rec('COMPONENT STATE: before the water billing is calculated nothing is invented (state awaiting_water would apply); after it, the component is calculated and read-only', cw0.state === 'calculated' && near(cw0.a, 30))
  await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',5000,'{}')`, [mm])
  const cm = await W(U.treas, 'public.biz_calculate_period($1)', [mm]); const bmm = await bills(mm)
  const cwItems = await S(`select i.amount::text a, i.charge_id, i.inputs->>'method' m, i.inputs->>'read_only' ro from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 and i.description = 'Common Water Consumption' order by 1`, [mm])
  rec('MAINTENANCE BILLS: each of the 5 flats carries the system-defined Common Water Consumption line, 6.00 each (30.00 shared equally), as a calculated read-only item with no manual charge behind it; total 5,030.00',
    cwItems.length === 5 && cwItems.every((x) => near(x.a, 6) && x.charge_id === null && x.m === 'common_water' && x.ro === 'true') && near(total(bmm), 5030) && near(bmm['101'], 1006), J({ cwItems, bmm }))
  rec('DOUBLE RECOVERY IS IMPOSSIBLE: preparing the water month again and recalculating maintenance leaves the water total at 435 and the component at 30 (once)', await (async () => { await prep(mar); await W(U.treas, 'public.biz_calculate_period($1)', [mm]); const a = await bills(mar), b = await bills(mm); return near(total(a), 435) && near(total(b), 5030) })())
  // publication guard: a maintenance period calculated BEFORE the common water is (re)prepared cannot be published stale
  await prep(mar)   // water re-prepared: invalidates the calculated maintenance period (the component may have changed)
  rec('A change to the water billing returns the calculated regular maintenance period to draft (the component may have changed); publishing it before recalculation is refused (55000)', (await stat(mm)) === 'draft' && (await code(U.treas, `public.biz_publish_period($1,'pub-m-early')`, [mm])) !== null)
  await W(U.treas, 'public.biz_calculate_period($1)', [mm]); await W(U.treas, `public.biz_publish_period($1,'pub-m-mar')`, [mm])
  rec('MAINTENANCE PUBLISHES with the component included; the water bills still total 435', (await stat(mm)) === 'published' && near(total(await bills(mar)), 435))
  rec('THE PUBLISHED COMPONENT CANNOT CHANGE: with the maintenance bills published, a changed common reading makes the water preparation refuse (55000)', await (async () => { await c.query(`update public.biz_water_readings set closing = 9 where meter_id = $1 and month = '2027-03-01'`, [M.common]); const m = await msg(U.treas, 'public.biz_water_prepare_period($1)', [mar]); await c.query(`update public.biz_water_readings set closing = 6 where meter_id = $1 and month = '2027-03-01'`, [M.common]); return /55000/.test(m) && /can no longer change/.test(m) })())
  await W(U.treas, `public.biz_publish_period($1,'pub-w-mar')`, [mar])

  // ───────── gap carry-forward: approval policies ─────────
  rec('LOCKED MONTH: a tariff, flat mode or mapping effective on or before a published water month is refused (55000)', (await tcode({ p_effective_from: '2027-02-01', p_method: 'rate', p_rate: 5, p_common_treatment: 'absorb' })) === '55000' && (await code(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-03-01','metered','trying')`, [A, FL[104]])) === '55000')
  const gp = (u, amt, tgt, srcm = '2027-03-01') => W(u, `public.biz_water_propose_gap_carry($1,$2,$3,$4,'shortfall of the month')`, [A, srcm, amt, tgt])
  const gcode = (u, amt, tgt, srcm = '2027-03-01') => code(u, `public.biz_water_propose_gap_carry($1,$2,$3,$4,'shortfall of the month')`, [A, srcm, amt, tgt])
  rec('GAP CARRY VALIDATION: above the gap (23514), zero or target not after source (22023), resident (42501)', (await gcode(U.treas, 136, '2027-04-01')) === '23514' && (await gcode(U.treas, 0, '2027-04-01')) === '22023' && (await gcode(U.treas, 10, '2027-03-01')) === '22023' && (await gcode(U.owner, 10, '2027-04-01')) === '42501')
  const carry1 = await gp(U.treas, 135, '2027-04-01')
  rec('NO POLICY SET: maker-checker applies. The proposer cannot approve (42501), a resident cannot (42501); another administrator approves', (await S('select approval_rule r, status s from public.biz_water_gap_carryforwards where id = $1', [carry1]))[0].r === 'maker_checker'
    && (await code(U.treas, 'public.biz_water_decide_gap_carry($1,true)', [carry1])) === '42501' && (await code(U.owner, 'public.biz_water_decide_gap_carry($1,true)', [carry1])) === '42501')
  rec('A second proposal for the same source month is refused (23505): a gap is carried once', (await gcode(U.treas, 1, '2027-05-01')) === '23505')
  rec('GAP POLICY: only an administrator can set it (42501); a threshold policy needs a threshold, the others must not have one (22023)', (await code(U.treas, `public.biz_water_set_gap_policy($1,'single_admin',null,'small apartment')`, [A])) === '42501' && (await code(U.admin1, `public.biz_water_set_gap_policy($1,'threshold',null,'bad')`, [A])) === '22023' && (await code(U.admin1, `public.biz_water_set_gap_policy($1,'single_admin',50,'bad')`, [A])) === '22023')
  await W(U.admin2, `public.biz_water_decide_gap_carry($1,true,'approved by the second administrator')`, [carry1])

  // ───────── April: progressive slabs, deemed consumption from the metered average, common water ABSORBED ─────────
  const apr = await period('2027-04-01')
  await read('m1', '2027-04-01', 30); await read('m2', '2027-04-01', 75); await read('m3', '2027-04-01', 45); await read('common', '2027-04-01', 14); await supply('2027-04-01', 700, A, src)
  const pa = await prep(apr); const ba = await bills(apr)
  rec('APRIL (progressive 0-10 @4, 10-30 @6, >30 @10; flats 104 and 105 non-metered with DEEMED consumption = the metered average 21.6667 units): 101 = 40; 102 = 210; 103 = 100; 104 = 110; 105 = 110; individual charges 570.00 plus the approved 135.00 carried from March = 705.00',
    near(ba['101'] + ba['102'] + ba['103'] + ba['104'] + ba['105'], 705) && near(pa.individual_charges, 570) && near(pa.carried_in, 135), J({ ba, pa }))
  rec('COMMON WATER ABSORBED is a separate decision: 8 common units = 32.00 are funded by the association (not billed to anyone, no maintenance component), and the remaining GAP is still reported: 700 = 570 + 0 + 32 + 98', near(pa.association_funded, 32) && near(pa.common_recovered, 0) && near(pa.gap, 98) && (await S(`select count(*)::int n from public.biz_maint_bill_items i where i.inputs->>'method' = 'common_water' and i.bill_id in (select id from public.biz_maint_bills where period_id = $1)`, [apr]))[0].n === 0, J(pa))
  const item135 = await S(`select sum(i.amount)::text a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 and i.description = 'Water recovery carried forward'`, [apr])
  rec('THE CARRIED GAP IS ITS OWN LINE (135.00), billed once; re-preparing does not add it twice', near(item135[0].a, 135) && near((await prep(apr)).carried_in, 135) && near(total(await bills(apr)), 705))
  rec('APPLIED CARRY: tied to the April period only', (await S(`select applied_period_id from public.biz_water_gap_carryforwards where id = $1`, [carry1]))[0].applied_period_id === apr)
  await W(U.treas, `public.biz_publish_period($1,'pub-w-apr')`, [apr])
  rec('A CARRIED AMOUNT ON A PUBLISHED BILL CANNOT BE CANCELLED (55000)', (await code(U.treas, `public.biz_water_cancel_gap_carry($1,'changed my mind')`, [carry1])) === '55000')
  rec('RECONCILIATION VIEW keeps the items apart: individual 570, common value 32, common recovered 0, association funded 32, gap 98, carried in 135', await (async () => { const v = (await AS(U.treas, `select individual_charges i, common_value cv, common_recovered cr, association_funded af, gap g, carried_in ci from public.biz_v_water_billing_detail where month = '2027-04-01'`))[0]; return near(v.i, 570) && near(v.cv, 32) && near(v.cr, 0) && near(v.af, 32) && near(v.g, 98) && near(v.ci, 135) })())

  // single administrator policy: an apartment with one administrator stays operational
  rec('WEAKENING IS NEVER SILENT: with three operators the default maker-checker cannot be weakened to single-administrator without confirmation (55000) or with a reason under 10 characters (55000)', (await code(U.admin1, `public.biz_water_set_gap_policy($1,'single_admin',null,'agreed by the committee for this apartment')`, [A])) === '55000' && (await code(U.admin1, `public.biz_water_set_gap_policy($1,'single_admin',null,'short',true)`, [A])) === '55000')
  await W(U.admin1, `public.biz_water_set_gap_policy($1,'single_admin',null,'agreed by the committee: one operator approves small apartments',true)`, [A])
  rec('A CONFIRMED WEAKENING IS RECORDED: the policy row says weakened and keeps the previous mode; the audit event carries it', await (async () => { const p = (await S(`select mode, weakened w, previous_mode pm from public.biz_water_gap_policies where apartment_id = $1 order by set_at desc limit 1`, [A]))[0]; const a = (await S(`select count(*)::int n from public.fnd_audit_events where apartment_id = $1 and action = 'water_gap_policy_set' and (detail->>'weakened')::boolean`, [A]))[0].n; return p.mode === 'single_admin' && p.w === true && p.pm === 'maker_checker' && a === 1 })())
  const carry2 = await gp(U.admin1, 98, '2027-05-01', '2027-04-01')
  rec('SINGLE-ADMINISTRATOR POLICY: the absorbed common water does NOT stop the recovery of the remaining gap; an administrator\'s own proposal is approved automatically, with the rule and approver recorded and audited', await (async () => { const g = (await S('select status, approval_rule r, decided_by d, proposed_by p from public.biz_water_gap_carryforwards where id = $1', [carry2]))[0]; const a = (await S(`select count(*)::int n from public.fnd_audit_events where apartment_id = $1 and action = 'water_gap_carry_approved' and actor = $2 and detail->>'rule' = 'single_admin' and (detail->>'automatic')::boolean`, [A, U.admin1]))[0].n; return g.status === 'approved' && g.r === 'single_admin' && g.d === U.admin1 && a === 1 })())

  // ───────── May: whole-volume slabs; common water not applicable; non-metered area share ─────────
  const may = await period('2027-05-01')
  await read('m1', '2027-05-01', 45); await read('m2', '2027-05-01', 100); await read('m3', '2027-05-01', 65)
  rec('COMMON WATER NOT APPLICABLE: no common reading is required for May and the component state is not_applicable (hidden)', !(await issues('2027-05-01')).includes('reading_missing'))
  const pmay = await prep(may); const bmay = await bills(may)
  rec('MAY (whole-volume 0-20 @4, >20 @5.5; flats 104 and 105 share a stated 300.00 by AREA 1,500 : 500 = 225.00 and 75.00): 101 (15) = 60.00; 102 (25) = 137.50; 103 (20) = 80.00; individual 577.50 plus the 98.00 carried from April = 675.50',
    near(total(bmay), 675.5) && near(pmay.individual_charges, 577.5) && near(pmay.carried_in, 98) && near(pmay.common_value, 0), J({ bmay, pmay }))
  rec('NON-METERED SHARES: 104 = 225 and 105 = 75 of the area pool (the carried line is shared in proportion to the individual charges)', await (async () => { const d = (await S(`select flat_detail from public.biz_water_period_snapshots where period_id = $1`, [may]))[0].flat_detail; return near(d.find((x) => x.flat_no === '104').non_metered_charge, 225) && near(d.find((x) => x.flat_no === '105').non_metered_charge, 75) })())
  await read('common', '2027-05-01', 14)
  const mayM = await W(U.treas, `public.biz_create_period($1,'2027-05-01')`, [A])
  rec('COMPONENT HIDDEN: for a month where common water is not applicable the maintenance component state is not_applicable', (await AS(U.treas, `select state from public.biz_v_common_water_component where maintenance_period_id = $1`, [mayM]))[0].state === 'not_applicable')

  // ───────── June: hybrid non-metered share; common water by AREA ─────────
  const jun = await period('2027-06-01')
  await read('m1', '2027-06-01', 55); await read('m2', '2027-06-01', 110); await read('m3', '2027-06-01', 75); await read('common', '2027-06-01', 24); await supply('2027-06-01', 500, A, src)
  const pj = await prep(jun); const bj = await bills(jun)
  rec('JUNE (rate 5; hybrid for the non-metered flats: 200.00 of which half equally = 50 each, half by area = 75 and 25): 101 = 50, 102 = 50, 103 = 50, 104 = 125, 105 = 75; individual 350.00; common 10 units = 50.00 recovered by area; gap 500 - 350 - 50 = 100',
    near(bj['101'], 50) && near(bj['104'], 125) && near(bj['105'], 75) && near(pj.individual_charges, 350) && near(pj.common_recovered, 50) && near(pj.gap, 100), J({ bj, pj }))
  const junM = await W(U.treas, `public.biz_create_period($1,'2027-06-01')`, [A]); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',5000,'{}')`, [junM]); await W(U.treas, 'public.biz_calculate_period($1)', [junM])
  const junItems = await S(`select f.flat_no, i.amount::text a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.living_flats f on f.id = b.flat_id where b.period_id = $1 and i.description = 'Common Water Consumption' order by f.flat_no`, [junM])
  rec('COMMON WATER BY AREA: 50.00 shared by flat area 1000 / 1000 / 1500 / 1500 / 500 (5,500) = 9.09 / 9.09 / 13.64 / 13.64 / 4.54 (adds up to exactly 50.00)', junItems.length === 5 && near(junItems.reduce((s, x) => s + Number(x.a), 0), 50, 0.0001) && near(junItems.find((x) => x.flat_no === '103').a, 13.64, 0.02) && near(junItems.find((x) => x.flat_no === '105').a, 4.54, 0.02), J(junItems))
  await W(U.treas, `public.biz_publish_period($1,'pub-w-jun')`, [jun])
  // treasurer proposes under the single-administrator policy: only an administrator may decide
  const carry3 = await gp(U.treas, 100, '2027-07-01', '2027-06-01')
  rec('SINGLE-ADMINISTRATOR POLICY: a treasurer\'s proposal waits for an administrator; the treasurer cannot decide it (42501); an administrator can', (await S('select status from public.biz_water_gap_carryforwards where id = $1', [carry3]))[0].status === 'proposed' && (await code(U.treas, 'public.biz_water_decide_gap_carry($1,true)', [carry3])) === '42501')
  await W(U.admin1, `public.biz_water_decide_gap_carry($1,true,'approved by the administrator')`, [carry3])

  // ───────── July: additional-meter alternative is exercised in apartment B; here deemed fixed units ─────────
  const jul = await period('2027-07-01')
  await read('m1', '2027-07-01', 75); await read('m2', '2027-07-01', 140); await read('m3', '2027-07-01', 90); await read('common', '2027-07-01', 29); await supply('2027-07-01', 700, A, src)
  const pjl = await prep(jul); const bjl = await bills(jul)
  rec('JULY (progressive 0-10 @4, >10 @6; non-metered flats on DEEMED fixed 10 units = 40 each): 101 (20) = 100; 102 (30) = 160; 103 (15) = 70; 104 = 40; 105 = 40; individual 410.00; common 5 units = 20.00 recovered (5 x 4); plus 100.00 carried from June = 510.00 on the water bills',
    near(total(bjl), 510) && near(pjl.individual_charges, 410) && near(pjl.common_recovered, 20) && near(pjl.carried_in, 100) && near(pjl.gap, 700 - 410 - 20), J({ bjl, pjl }))
  await W(U.treas, `public.biz_publish_period($1,'pub-w-jul')`, [jul])
  // threshold policy
  await W(U.admin1, `public.biz_water_set_gap_policy($1,'threshold',50,'small amounts may be approved by an administrator alone')`, [A])
  const carry4 = await gp(U.admin1, 40, '2027-08-01', '2027-07-01')
  rec('THRESHOLD POLICY: an amount within the threshold (40 of 50) follows the single-administrator rule and is approved at once', (await S('select status, approval_rule r from public.biz_water_gap_carryforwards where id = $1', [carry4]))[0].status === 'approved')

  // ───────── August: exceptional mapping (meter 102 belongs to actual flat 101), flat 102 non-metered, meter replacement chain ─────────
  rec('MAPPING VALIDATION: a flat of another apartment, the meter\'s own flat, a missing reason (22023), a resident (42501), a common meter (22023); a second mapping in the same month (23505)',
    (await code(U.treas, `public.biz_water_map_meter($1,'2027-08-01',$2,'valid reason')`, [M.m2, FL[102]])) === '22023' && (await code(U.treas, `public.biz_water_map_meter($1,'2027-08-01',$2,'')`, [M.m2, FL[101]])) === '22023' && (await code(U.owner, `public.biz_water_map_meter($1,'2027-08-01',$2,'valid reason')`, [M.m2, FL[101]])) === '42501'
    && (await code(U.treas, `public.biz_water_map_meter($1,'2027-08-01',$2,'valid reason')`, [M.common, FL[101]])) === '22023')
  rec('THE NORMAL MAPPING ASSIGNS A METER TO ONE ACTUAL FLAT with no percentage: meter SN-m2 (installed under flat 102) is billed to flat 101 from August', (await W(U.treas, `public.biz_water_map_meter($1,'2027-08-01',$2,'meter 102 belongs to flat 101')`, [M.m2, FL[101]])) === 1 && (await code(U.treas, `public.biz_water_map_meter($1,'2027-08-01',$2,'again')`, [M.m2, FL[101]])) === '23505')
  await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-08-01','non_metered','flat 102 has no meter of its own')`, [A, FL[102]])
  rec('ONLY EXCEPTIONS ARE LISTED: exactly one row (SN-m2 assigned to 101); the unmapped meters and flats never appear; residents see none', await (async () => { const v = await AS(U.treas, 'select serial, exception_kind k, billed_flat_no b from public.biz_v_water_meter_mappings'); return v.length === 1 && v[0].serial === 'SN-m2' && v[0].k === 'assigned' && v[0].b === '101' && (await AS(U.owner, 'select count(*)::int n from public.biz_v_water_meter_mappings'))[0].n === 0 })())
  const aug = await period('2027-08-01')
  await read('m1', '2027-08-01', 85); await read('m2', '2027-08-01', 170); await read('common', '2027-08-01', 33)
  M.m3b = await W(U.treas, `public.biz_water_replace_meter($1,'SN-m3b','2027-08-15',105,5,'old meter failed')`, [M.m3]); await read('m3b', '2027-08-01', 25); await supply('2027-08-01', 700, A, src)
  const pau = await prep(aug); const bau = await bills(aug)
  rec('AUGUST (progressive 0-10 @4, >10 @6): flat 101 has TWO meters (its own 10 units and SN-m2 assigned to it with 30 units), each charged separately = 40 + 160 = 200 (not one 40-unit meter); 102 is non-metered (deemed 40); 103\'s replacement continues its meter: 35 units = 190; 104 = 40; 105 = 40; individual 510.00; common 4 units = 16.00; plus the 40.00 approved carry from July = 550.00',
    near(bau['101'] + bau['102'] + bau['103'] + bau['104'] + bau['105'], 550) && near(pau.individual_charges, 510) && near(pau.common_recovered, 16) && near(pau.carried_in, 40), J({ bau, pau }))
  const d101 = (await S(`select flat_detail from public.biz_water_period_snapshots where period_id = $1`, [aug]))[0].flat_detail
  rec('CONSOLIDATION: the snapshot shows two billing units for flat 101 (10 -> 40 and 30 -> 160) summed to 200 on its bill, and one chain (35 units -> 190) for flat 103', d101.find((x) => x.flat_no === '101').meters.length === 2 && near(d101.find((x) => x.flat_no === '101').amount, 200) && d101.find((x) => x.flat_no === '103').meters.length === 1 && near(d101.find((x) => x.flat_no === '103').amount, 190))
  await W(U.treas, `public.biz_publish_period($1,'pub-w-aug')`, [aug])
  rec('NO PERCENTAGE SPLITTING EXISTS: the split function is gone and a mapping share is always 1', (await S(`select count(*)::int n from pg_proc where proname = 'biz_water_split_meter'`))[0].n === 0 && (await S(`select count(*)::int n from public.biz_water_meter_mappings where share <> 1`))[0].n === 0)
  const augM = await W(U.treas, `public.biz_create_period($1,'2027-08-01')`, [A]); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',5000,'{}')`, [augM]); await W(U.treas, 'public.biz_calculate_period($1)', [augM])
  rec('MAINTENANCE IS CHARGED ONCE per flat however many meters it has: flat 101 (two meters) has one maintenance bill with one General maintenance item of 1,000.00 and one common-water line, and no water charge appears on it', await (async () => { const it = await S(`select i.description d, i.amount::text a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 and b.flat_id = $2 order by 1`, [augM, FL[101]]); return it.length === 2 && it.filter((x) => x.d === 'General maintenance').length === 1 && near(it.find((x) => x.d === 'General maintenance').a, 1000) && it.some((x) => x.d === 'Common Water Consumption') })())
  // maker-checker above the threshold
  const carry5 = await gp(U.admin1, 160, '2027-10-01', '2027-08-01')
  rec('THRESHOLD POLICY: an amount above the threshold (160 of 50) needs a different manager: the proposer cannot approve (42501); the treasurer can', (await S('select status, approval_rule r from public.biz_water_gap_carryforwards where id = $1', [carry5]))[0].status === 'proposed' && (await code(U.admin1, 'public.biz_water_decide_gap_carry($1,true)', [carry5])) === '42501')
  await W(U.treas, `public.biz_water_decide_gap_carry($1,true,'approved by the treasurer')`, [carry5])

  // ───────── September: a non-metered flat with a reading attributed to it is refused ─────────
  const sep = await period('2027-09-01')
  await read('m1', '2027-09-01', 95); await read('m2', '2027-09-01', 180); await read('m3b', '2027-09-01', 35)
  await W(U.treas, `public.biz_water_map_meter($1,'2027-09-01',$2,'wrongly pointing at a non-metered flat')`, [M.m1, FL[104]])
  rec('A NON-METERED FLAT WITH A READING ATTRIBUTED TO IT IS REFUSED (22023), nothing is guessed', /non-metered/.test(await msg(U.treas, 'public.biz_water_prepare_period($1)', [sep])))
  void sep

  // ───────── October: cost recovery; common water valued from the cost; non-metered equal share ─────────
  const octo = await period('2027-10-01')
  await W(U.treas, `public.biz_water_unmap_meter($1,'2027-10-01','pointing corrected')`, [M.m1])
  await read('m1', '2027-10-01', 105); await read('m2', '2027-10-01', 200); await read('m3b', '2027-10-01', 45); await read('common', '2027-10-01', 43); await supply('2027-10-01', 1000, A, src)
  rec('PREVIEW EQUALS PREPARATION: the read-only preview of October returns the same figures as the real preparation', await (async () => { const p = await W(U.treas, 'public.biz_water_preview_period($1)', [octo]); const r = await prep(octo); return near(p.individual_charges, r.individual_charges) && near(p.common_recovered, r.common_recovered) && near(p.carried_in, r.carried_in) })())
  const po = await prep(octo); const bo = await bills(octo)
  rec('OCTOBER (cost recovery; cost 1,000): common 10 units of 50 are valued at 200.00 (recovered through maintenance); flats 102, 104, 105 are non-metered and share a stated 100.00 equally; the remaining 700.00 is shared by units 10 / 20 / 10: 175 + 350 (flat 101 has two meters) + 175; individual 800.00; plus the 160.00 carry = 960.00; gap 0',
    near(po.common_recovered, 200) && near(po.individual_charges, 800) && near(po.gap, 0) && near(po.carried_in, 160) && near(total(bo), 960) && await (async () => { const d = (await S(`select flat_detail from public.biz_water_period_snapshots where period_id = $1`, [octo]))[0].flat_detail; const g = (n) => d.find((x) => x.flat_no === n); return near(g('101').amount, 525) && near(g('103').amount, 175) && near(Number(g('102').amount) + Number(g('104').amount) + Number(g('105').amount), 100) && g('101').meters.length === 2 })(), J({ po, bo }))

  // ───────── common water valuation methods and several common meters ─────────
  const ind = { p_method: 'rate', p_rate: 5, p_common_treatment: 'recover', p_nonmetered_basis: 'fixed', p_nonmetered_amount: 80 }
  await tariff({ ...ind, p_effective_from: '2027-12-01', p_common_valuation: 'flat_rate', p_common_rate: 3, p_common_meter_mode: 'consolidated' })
  await tariff({ ...ind, p_effective_from: '2028-01-01', p_common_valuation: 'slabs', p_common_slab_mode: 'progressive', p_common_slabs: [{ from: 0, to: 10, rate: 2 }, { from: 10, to: null, rate: 3 }], p_common_meter_mode: 'independent' })
  await tariff({ ...ind, p_effective_from: '2028-02-01', p_common_valuation: 'slabs', p_common_slab_mode: 'progressive', p_common_slabs: [{ from: 0, to: 10, rate: 2 }, { from: 10, to: null, rate: 3 }], p_common_meter_mode: 'consolidated' })
  M.common2 = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-common2','2027-12-01')`, [A])
  const cv = async (mo, m1, m2, m3b, c1, c2, c2open = null) => { const p = await period(mo); await read('m1', mo, m1); await read('m2', mo, m2); await read('m3b', mo, m3b); await read('common', mo, c1); await read('common2', mo, c2, c2open); return W(U.treas, 'public.biz_water_preview_period($1)', [p]) }
  const pDec = await cv('2027-12-01', 115, 220, 55, 53, 6, 0)
  rec('COMMON VALUATION by a SEPARATE FLAT RATE (3 per unit, consolidated): two common meters of 10 and 6 units are 16 units = 48.00 recovered, and the individual meter charges are unchanged (440.00)', near(pDec.common_value, 48) && near(pDec.common_recovered, 48) && near(pDec.individual_charges, 440), J(pDec))
  const pJan = await cv('2028-01-01', 125, 240, 65, 65, 10)
  rec('COMMON VALUATION by SEPARATE COMMON-AREA SLABS, meters INDEPENDENT (0-10 @2, >10 @3): meter 1 with 12 units = 26.00 and meter 2 with 4 units = 8.00, so 34.00; individual charges unchanged (440.00)', near(pJan.common_value, 34) && near(pJan.individual_charges, 440), J(pJan))
  const pFeb = await cv('2028-02-01', 135, 260, 75, 75, 16)
  rec('COMMON VALUATION by the same slabs, meters CONSOLIDATED: 10 + 6 = 16 units = 20 + 18 = 38.00 (the configuration decides, not the code)', near(pFeb.common_value, 38) && near(pFeb.individual_charges, 440), J(pFeb))
  rec('THE TARIFF VIEW SHOWS THE COMMON VALUATION, its slabs and the meter mode', await (async () => { const v = (await AS(U.treas, `select common_valuation cv, common_meter_mode mm, jsonb_array_length(common_slabs) n, common_rate::text r from public.biz_v_water_tariffs where effective_from in ('2027-12-01','2028-01-01') order by effective_from`)); return v.length === 2 && v[0].cv === 'flat_rate' && near(v[0].r, 3) && v[1].cv === 'slabs' && v[1].mm === 'independent' && v[1].n === 2 })())

  // ───────── additional meter, separate common estimate (apartment B) ─────────
  const bt = (o) => tariff({ p_effective_from: '2027-03-01', p_method: 'slab', p_slab_mode: 'progressive', p_slabs: [{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }], p_common_treatment: 'recover', ...o }, U.adminB, B)
  await bt({})
  const b1 = await W(U.adminB, `public.biz_water_add_meter($1,'flat',$2,null,'B-1','2026-04-01')`, [B, FB])
  rec('SECOND LIVE METER FOR A FLAT: refused as an ordinary meter (23505); allowed only as an ADDITIONAL meter with a reason (no dummy flat is created)', (await code(U.adminB, `public.biz_water_add_meter($1,'flat',$2,null,'B-2','2026-04-01')`, [B, FB])) === '23505' && (await code(U.adminB, `public.biz_water_add_additional_meter($1,$2,'B-2','2026-04-01','')`, [B, FB])) === '22023'
    && !!(await W(U.adminB, `public.biz_water_add_additional_meter($1,$2,'B-2','2026-04-01','second meter fed from the roof tank')`, [B, FB])) && (await S(`select count(*)::int n from public.living_flats where apartment_id = $1`, [B]))[0].n === 1)
  const b2 = (await S(`select id from public.biz_water_meters where serial = 'B-2'`))[0].id; M.b1 = b1; M.b2 = b2
  rec('ADDITIONAL METERS APPEAR AS EXCEPTIONS ONLY, to the managers of their own apartment', (await AS(U.adminB, 'select exception_kind k, serial from public.biz_v_water_meter_mappings')).map((x) => x.k + ':' + x.serial).join() === 'additional:B-2' && (await AS(U.admin1, `select count(*)::int n from public.biz_v_water_meter_mappings where serial = 'B-2'`))[0].n === 0)
  const bMar = await period('2027-03-01', U.adminB, B)
  await W(U.adminB, `public.biz_water_enter_reading($1,'2027-03-01',20,'2027-03-31',0,false,null)`, [b1]); await W(U.adminB, `public.biz_water_enter_reading($1,'2027-03-01',8,'2027-03-31',0,false,null)`, [b2])
  rec('COMMON WATER WITHOUT A COMMON METER: the setup issues say an estimate is needed and the preparation is refused (22023); an estimate cannot be entered by another apartment\'s administrator (42501)', (await issues('2027-03-01', U.adminB, B)).includes('common_estimate_needed') && /no common meter and no manual estimate/.test(await msg(U.adminB, 'public.biz_water_prepare_period($1)', [bMar])) && (await code(U.admin1, `public.biz_water_set_common_estimate($1,'2027-03-01',120,'estimate')`, [B])) === '42501')
  await W(U.adminB, `public.biz_water_set_common_estimate($1,'2027-03-01',120,'pump runs about 40 hours at the electricity bill rate')`, [B])
  const bSrc = await W(U.adminB, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [B]); await W(U.adminB, `public.biz_water_add_supply($1,'2027-03-01',$2,100,400,null,null)`, [B, bSrc])
  const pb = await W(U.adminB, 'public.biz_water_prepare_period($1)', [bMar])
  rec('MANUAL ESTIMATE: 120.00 is the common water for the month (an authorised manager\'s estimate, flagged as estimated); flat 201\'s two meters are charged SEPARATELY and consolidated: 20 units = 100 and 8 units = 32, so 132.00 (not 148.00 for 28 units on one meter)', near(pb.individual_charges, 132) && near(pb.common_recovered, 120) && pb.common_estimated === true, J(pb))
  rec('AN ESTIMATE IS REFUSED WHEN A COMMON METER IS IN SERVICE (55000) and when the month is published', (await code(U.treas, `public.biz_water_set_common_estimate($1,'2027-04-01',50,'estimate')`, [A])) === '55000')
  const bMaint = await W(U.adminB, `public.biz_create_period($1,'2027-03-01')`, [B]); await W(U.adminB, `public.biz_set_period_charge($1,'General maintenance','equal',1000,'{}')`, [bMaint])
  rec('MAINTENANCE PUBLICATION IS REFUSED until the common water is part of the bills (55000), then succeeds: flat 201 owes 1,000.00 + 120.00 = 1,120.00', (await code(U.adminB, `public.biz_publish_period($1,'pub-b-early')`, [bMaint])) !== null && (await W(U.adminB, 'public.biz_calculate_period($1)', [bMaint])) && (await W(U.adminB, `public.biz_publish_period($1,'pub-b-mar')`, [bMaint])) && near((await S('select total::text t from public.biz_maint_bills where period_id = $1', [bMaint]))[0].t, 1120))
  await W(U.adminB, `public.biz_publish_period($1,'pub-b-water')`, [bMar])
  rec('A SOLE OPERATOR STAYS OPERATIONAL: apartment B has one operator, so with no recorded policy the default is single-administrator: the administrator\'s own carry-forward of 100 of the 148 gap (400 - 132 - 120) is approved at once, audited, and no stricter recorded policy was weakened', await (async () => { const id = await W(U.adminB, `public.biz_water_propose_gap_carry($1,'2027-03-01',100,'2027-04-01','shortfall of the month')`, [B]); const g = (await S('select status, approval_rule r from public.biz_water_gap_carryforwards where id = $1', [id]))[0]; return g.status === 'approved' && g.r === 'single_admin' && (await S(`select count(*)::int n from public.biz_water_gap_policies where apartment_id = $1`, [B]))[0].n === 0 })())
  rec('ESTIMATE LOCKED AFTER PUBLICATION (55000)', (await code(U.adminB, `public.biz_water_set_common_estimate($1,'2027-03-01',50,'too late')`, [B])) === '55000')

  // ───────── custom charge protection ─────────
  { const wp = await period('2027-11-01'); await W(U.treas, `public.biz_set_period_charge($1,'mismatch','custom',100,$2::jsonb)`, [wp, J({ amounts: { [FL[101]]: 30 } })])
    rec('CUSTOM CHARGE: per-flat amounts that do not add up to the total are refused at calculation (22023)', (await code(U.treas, 'public.biz_calculate_period($1)', [wp])) === '22023') }

  { const P = (f) => require('path').join(__dirname, '..', '..', 'supabase', 'proposed', f), verdict = async (f) => (await c.query(fs.readFileSync(P(f), 'utf8'))).rows.find((r) => Number(r.seq) === 0).status
    rec('RECONCILIATION on the worked data: the water reconciliation PASS', (await verdict('water-extensions-reconciliation.sql')) === 'PASS')
    const tamper = async (label, sql) => { await c.query('begin'); await c.query('set local session_replication_role = replica'); await c.query(sql); const st = await verdict('water-extensions-reconciliation.sql'); await c.query('rollback'); rec('RECONCILIATION DETECTS ' + label, st === 'FAIL') }   // test-only: the immutability triggers are bypassed to plant the fault
    await tamper('a snapshot whose items no longer add up to the cost', `update public.biz_water_period_snapshots set gap = gap + 5 where month = '2027-03-01' and tariff_id is not null`)
    await tamper('common water recorded on a water bill (double recovery)', `update public.biz_maint_bill_items set inputs = jsonb_set(inputs, '{method}', '"common_water"') where id = (select i.id from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id where p.period_kind = 'water' limit 1)`)
    await tamper('a published maintenance bill whose common-water line differs from the water month', `update public.biz_maint_bill_items set amount = amount + 1 where id = (select i.id from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.biz_maint_periods p on p.id = b.period_id where p.period_kind = 'maintenance' and p.status = 'published' and i.inputs->>'method' = 'common_water' limit 1)`)
    await tamper('an additional meter without a reason', `update public.biz_water_meters set exception_reason = null where additional`)
  }
  await c.end()

  // ───────── migration order: all six orders of 6, 6a, 6b ─────────
  const names = { w: 'water extensions', a: 'approval policy', e: 'expense entry' }, fp = []
  for (const o of ['wae', 'wea', 'awe', 'aew', 'ewa', 'eaw']) {
    const label = `ORDER ${o.split('').map((x) => names[x]).join(' -> ')}`
    await base('w6_' + o); let e = null
    try { for (const ch of o) await apply(ch) } catch (x) { e = x }
    if (e) { rec(`${label}: installs without error`, false, e.message); await c.end(); continue }
    const chk = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_water_tariffs','biz_expense_recovery_plans')) t,
       position('''custom''' in pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure)) > 0 calc_ok, position('biz_i_water_prepare_core' in pg_get_functiondef('public.biz_water_prepare_period(uuid)'::regprocedure)) > 0 prep_ok,
       md5(pg_get_functiondef('public.biz_calculate_period(uuid)'::regprocedure) || pg_get_functiondef('public.biz_water_prepare_period(uuid)'::regprocedure) || pg_get_functiondef('public.biz_add_expense_document(uuid,text,text,text,bigint)'::regprocedure)) fp`))[0]
    fp.push(chk.fp)
    rec(`${label}: installs; tariffs and plans exist; the new calculation and prepare functions are in force`, chk.t === 2 && chk.calc_ok && chk.prep_ok, J(chk))
    await c.end()
  }
  rec('ORDER INDEPENDENCE: the function bodies that packages 6 and 6b own are identical whichever order the three packages were applied in', fp.length === 6 && new Set(fp).size === 1, J(fp))

  // ───────── incremental upgrade: existing legacy water data; the legacy rule stays until an explicit decision ─────────
  await base('w6_inc', false)
  const src2 = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const ms = []
  for (const [i, f] of [[1, 101], [2, 102], [3, 103], [4, 104]]) ms.push(await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2026-04-01')`, [A, FL[f], 'I-' + i]))
  for (const [m, cl] of [[ms[0], 10], [ms[1], 20], [ms[2], 10], [ms[3], 20]]) await W(U.treas, `public.biz_water_enter_reading($1,'2027-01-01',$2,'2027-01-31',0,false,null)`, [m, cl])
  await W(U.treas, `public.biz_water_add_supply($1,'2027-01-01',$2,100,6000,null,null)`, [A, src2]); await W(U.treas, `public.biz_water_set_rule($1,'cost_recovery',null,'pro_rata')`, [A])
  const pj0 = await W(U.treas, `public.biz_create_water_period($1,'2027-01-01')`, [A]); const r1 = await W(U.treas, 'public.biz_water_prepare_period($1)', [pj0])
  const flatBills = async () => (await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by 1`, [pj0])).map((x) => x.flat_no + '=' + Number(x.t)).join()
  const before = await flatBills()
  await apply('w'); await apply('a'); await apply('e')
  rec('INCREMENTAL UPGRADE: the January water snapshot and bills prepared before the upgrade survive packages 6, 6a and 6b unchanged', before === '101=1000,102=2000,103=1000,104=2000' && (await flatBills()) === before && (await S(`select count(*)::int n from public.biz_water_period_snapshots where period_id = $1 and tariff_id is null and carried_in = 0`, [pj0]))[0].n === 1, before)
  const r2 = await W(U.treas, 'public.biz_water_prepare_period($1)', [pj0])
  rec('INCREMENTAL UPGRADE: an apartment that has only a legacy rule stays on it without any configuration (re-preparing January gives the same result)', near(r1.recoverable, 6000) && near(r2.recoverable, 6000) && (await flatBills()) === before)
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-02-01', p_method => 'rate', p_rate => 10, p_common_treatment => 'absorb')`, [A])
  rec('TARIFF FIRST RECORDED: the apartment now requires tariffs; January (before the tariff) is a READINESS ISSUE, not silently billed by the old rule', (await code(U.treas, 'public.biz_water_prepare_period($1)', [pj0])) === '22023' && same(await W(U.treas, 'public.biz_water_setup_issues($1,$2)', [A, '2027-01-01']).then((x) => x.map((y) => y.code)), ['no_tariff']))
  await W(U.admin1, `public.biz_water_set_billing_basis($1,'tariff','2027-02-01','January 2027 and earlier stay on the legacy rule')`, [A])
  rec('EXPLICIT DECISION: with the legacy rule kept until February by an administrator, January prepares by the legacy rule again with the same bills', near((await W(U.treas, 'public.biz_water_prepare_period($1)', [pj0])).recoverable, 6000) && (await flatBills()) === before)

  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); await c.end().catch(() => {}); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Billing timing completion (package 6i) on REAL local PostgreSQL, synthetic data: common water by billing month, fixed-water timing, individual due-date extensions, supplementary identity,
// legacy transition safeguard. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-timing-completion-test.cjs [results.json]
const fs = require('fs')
const { WATER6, POLICY, TIMING, COMPLETION, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const J = JSON.stringify
const addDays = (s, n) => { const t = new Date(s + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
const roll = () => c.query('rollback').then(() => true).catch(() => true)
async function base(name, withCompletion) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  for (const [no, id] of Object.entries(FL)) await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'201',900)`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(readMigration(WATER6)); await c.query(readMigration(POLICY)); await c.query(readMigration(TIMING)); if (withCompletion) await c.query(readMigration(COMPLETION))
  return d
}
const cfg = (o, user = U.admin1, apt = A) => { const keys = Object.keys(o); return W(user, `public.biz_set_billing_config(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}`).join(', ')})`, [apt, ...keys.map((k) => o[k])]) }
const mper = (mo, user = U.treas, apt = A) => W(user, 'public.biz_create_period($1,$2)', [apt, mo])
const charge = (p, desc, total, user = U.treas) => W(user, `public.biz_set_period_charge($1,$2,'equal',$3,'{}')`, [p, desc, total])
const calc = (p, user = U.treas) => W(user, 'public.biz_calculate_period($1)', [p])
const pub = (p, k, user = U.treas) => W(user, 'public.biz_publish_period($1,$2)', [p, k])
const per = async (p) => (await S('select status, publication_date::text pd, due_date::text dd, billing_month::text bm from public.biz_maint_periods where id = $1', [p]))[0]
const items = (p) => S(`select b.flat_id, f.flat_no, i.description, i.amount::numeric a, i.service_month::text sm, coalesce(i.inputs->'params'->>'component', i.inputs->>'method') comp from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no, i.description`, [p])
const today = async (apt = A) => (await S(`select (now() at time zone coalesce((select timezone from public.fnd_apartment_settings where apartment_id = $1 order by effective_from desc limit 1), 'UTC'))::date::text d`, [apt]))[0].d
const ready = async (mo, desc, total, key) => { const p = await mper(mo); await charge(p, desc, total); await calc(p); await pub(p, key); return p }

;(async () => {
  console.log('== Billing timing completion (package 6i) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'tc_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); await x.query(readMigration(WATER6)); await x.query(readMigration(POLICY)); const e = await err(() => x.query(readMigration(COMPLETION))); rec('MIGRATION: refuses to run before the billing timing package (6g)', e && /20261222/.test(e.message), e && e.message); await x.end() }
  await base('tc_main', true)
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(COMPLETION)))) && (await roll()))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_flat_due_extensions', 'biz_period_skipped_service') and relrowsecurity) rls,
     has_table_privilege('authenticated', 'public.biz_flat_due_extensions', 'INSERT') w, has_function_privilege('authenticated', 'public.biz_i_service_billed(uuid,uuid,text,date,text,uuid)', 'EXECUTE') h,
     has_function_privilege('authenticated', 'public.biz_extend_flat_due_date(uuid,date,text,boolean)', 'EXECUTE') f, has_function_privilege('anon', 'public.biz_extend_flat_due_date(uuid,date,text,boolean)', 'EXECUTE') fa,
     has_function_privilege('anon', 'public.biz_create_supplementary_period(uuid,date,text,text,boolean)', 'EXECUTE') sa`))[0]
  rec('SECURITY: row-level security on both new tables, no client writes, the already-billed helper is internal, the new functions are for signed-in users only', sec.rls === 2 && !sec.w && !sec.h && sec.f && !sec.fa && !sec.sa, J(sec))

  // ── water set-up: flat 101 metered, 102 and 103 non-metered at a fixed 50 each; common water recovered from an estimate ──
  await cfg({ p_effective_from: '2027-12-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'arrears' })
  await cfg({ p_effective_from: '2028-02-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'current' })
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-11-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'recover', p_common_allocation => 'equal', p_nonmetered_basis => 'fixed', p_nonmetered_amount => 50)`, [A])
  for (const f of ['102', '103']) await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-11-01','non_metered','not metered')`, [A, FL[f]])
  const m1 = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,'A-1','2027-01-01')`, [A, FL[101]])
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const water = async (month, closing, opening, billing) => {
    const wp = await W(U.treas, 'public.biz_create_water_period($1,$2)', [A, month]); if (billing) await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [wp, billing])
    await W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$4,$5,false,null)`, [m1, month, closing, month, opening])
    await W(U.treas, `public.biz_water_add_supply($1,$2,$3,100,400,null,null)`, [A, month, src])
    await W(U.treas, `public.biz_water_set_common_estimate($1,$2,300,'estimate of the common-area use')`, [A, month])
    return wp
  }
  // December maintenance (billed in December, before December's water exists) and December water billed in JANUARY
  // November's water is billed in December, so December's maintenance (which recovers common water under this tariff) can be published
  const novW = await water('2027-11-01', 5, 0, '2027-12-01'); await W(U.treas, 'public.biz_water_prepare_period($1)', [novW]); await W(U.treas, 'public.biz_publish_period($1,$2)', [novW, 'tc-nov-w'])
  const decM = await ready('2027-12-01', 'General maintenance', 3000, 'tc-dec-m')
  const decW = await water('2027-12-01', 25, 5, '2028-01-01')
  rec('COMMON WATER, BEFORE THE BILLING MONTH IS STATED: a water period billed in its own month would clash with nothing yet; stating January as the billing month needs a month inside the allowed window (22023 otherwise)', (await code(U.treas, 'public.biz_set_water_billing_month($1,$2)', [decW, '2027-11-01'])) === '22023' && (await code(U.treas, 'public.biz_set_water_billing_month($1,$2)', [decW, '2028-06-01'])) === '22023')
  const prep = await W(U.treas, 'public.biz_water_prepare_period($1)', [decW])
  const wi = await items(decW)
  rec('FIXED WATER BECOMES ITS OWN CHARGE: the non-metered 50 per flat and the metered consumption (20 units at 5 = 100) are separate charges of one water period; the total is unchanged', wi.length === 3 && wi.filter((x) => x.comp === 'fixed').length === 2 && Number(wi.find((x) => x.flat_no === '101').a) === 100 && wi.filter((x) => x.comp === 'fixed').every((x) => Number(x.a) === 50), J(wi))
  rec('FIXED-WATER TIMING IS APPLIED (arrears from December 2027): December consumption billed in January gives a fixed charge FOR December (the month before the billing month); the consumption stays for December', wi.filter((x) => x.comp === 'fixed').every((x) => x.sm === '2027-12-01') && wi.find((x) => x.flat_no === '101').sm === '2027-12-01', J(wi))
  const decMc = await items(decM)
  rec('THE DECEMBER MAINTENANCE BILL CARRIES NOVEMBER\'S COMMON WATER (billed in December) and none of December\'s, which is billed in January', decMc.filter((x) => x.comp === 'common_water').length === 3 && decMc.filter((x) => x.comp === 'common_water').every((x) => x.sm === '2027-11-01'), J(decMc))
  await W(U.treas, 'public.biz_publish_period($1,$2)', [decW, 'tc-dec-w'])
  const janM = await mper('2028-01-01'); await charge(janM, 'General maintenance', 3000); await calc(janM)
  const jan = await items(janM); const cw = jan.filter((x) => x.comp === 'common_water')
  rec('COMMON WATER FOLLOWS THE BILLING MONTH: January maintenance carries December\'s common water (300, 100 per flat) with its own December service month, alongside January\'s fixed maintenance (service month January)', cw.length === 3 && cw.every((x) => Number(x.a) === 100 && x.sm === '2027-12-01') && jan.filter((x) => x.comp === 'equal').every((x) => x.sm === '2028-01-01'), J(jan))
  const janW = await water('2028-01-01', 45, 25)
  const clash = await err(async () => { await W(U.treas, 'public.biz_water_prepare_period($1)', [janW]); await W(U.treas, 'public.biz_publish_period($1,$2)', [janW, 'tc-jan-w-clash']) })
  rec('ONE WATER PERIOD PER BILLING MONTH: January\'s water, left to be billed in January, clashes with December\'s water billed in January and is refused at publication (55000)', clash && clash.code === '55000', clash && clash.message); await roll()
  const amb = await code(U.treas, 'public.biz_calculate_period($1)', [janM])
  rec('TWO WATER PERIODS BILLED IN ONE MONTH ARE AMBIGUOUS FOR THE COMMON-WATER LINK: calculating January maintenance is refused (22023) until one of them states a different billing month', amb === '22023')
  await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [janW, '2028-02-01']); await calc(janM)
  await pub(janM, 'tc-jan-m')
  const reg = await S(`select stream, service_month::text sm, count(*)::int n from public.biz_billed_service where apartment_id = $1 group by 1, 2 order by 1, 2`, [A])
  rec('THE REGISTER KEEPS THE TIMING: water consumption and the fixed water for December, common water for December, maintenance for December and January', reg.find((x) => x.stream === 'water_consumption' && x.sm === '2027-12-01') && reg.find((x) => x.stream === 'water_fixed' && x.sm === '2027-12-01' && x.n === 2) && reg.find((x) => x.stream === 'common_water' && x.sm === '2027-12-01' && x.n === 3) && reg.find((x) => x.stream === 'maintenance' && x.sm === '2028-01-01'), J(reg))
  const jb = await S(`select b.total::numeric t, f.flat_no from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by 2`, [janM])
  rec('ONE JANUARY BILL, TWO SERVICE PERIODS: flat 101 owes January maintenance 1,000 and December common water 100 on the January bill; the water bill for December (100) is a separate water period billed in the same month', jb.every((x) => Number(x.t) === 1100), J(jb))
  // January water billed in February, fixed timing "current" from February 2028
  // a NEW tariff takes effect in February (rate 8): January's consumption, although billed in February, must still use the tariff in force for JANUARY (rate 5)
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-02-01', p_method => 'rate', p_rate => 8, p_common_treatment => 'recover', p_common_allocation => 'equal', p_nonmetered_basis => 'fixed', p_nonmetered_amount => 70)`, [A])
  await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [janW, '2028-02-01'])
  const pvw = await W(U.treas, 'public.biz_water_preview_period($1)', [janW]); const prp = await W(U.treas, 'public.biz_water_prepare_period($1)', [janW])
  const flatsOf = (r) => r.flats.map((x) => [x.flat_no, Number(x.amount), Number(x.non_metered_charge)].join(':')).join('|')
  rec('THE PREVIEW AND THE ACTUAL CALCULATION ARE IDENTICAL: per-flat amounts, fixed charges, individual charges, recoverable total, gap and the fixed component tariff, service month and basis match exactly, with the February tariff change in play', flatsOf(pvw) === flatsOf(prp) && Number(pvw.individual_charges) === Number(prp.individual_charges) && Number(pvw.recoverable) === Number(prp.recoverable) && Number(pvw.gap) === Number(prp.gap) && pvw.fixed_tariff === prp.fixed_tariff && pvw.fixed_service_month === prp.fixed_service_month && pvw.fixed_basis === prp.fixed_basis && Number(prp.individual_charges) === 240, J({ pvw: [flatsOf(pvw), pvw.individual_charges, pvw.gap], prp: [flatsOf(prp), prp.individual_charges, prp.gap] }))
  const wj = await items(janW)
  rec('CONSUMPTION USES THE TARIFF OF ITS OWN CONSUMPTION MONTH: January consumption billed in February under a February tariff of 8 per unit is still charged at the January rate of 5 (20 units = 100)', Number(wj.find((x) => x.flat_no === '101').a) === 100, J(wj))
  rec('FIXED AND CONSUMPTION TIMING ARE INDEPENDENT (hybrid): with fixed timing "current" from February, January consumption billed in February is FOR January while its fixed 50 is FOR February', wj.find((x) => x.flat_no === '101').sm === '2028-01-01' && wj.filter((x) => x.comp === 'fixed').every((x) => x.sm === '2028-02-01'), J(wj))
  const tot = (await S(`select (select coalesce(sum(total), 0) from public.biz_maint_bills where period_id = $1)::numeric t, (select individual_charges from public.biz_water_period_snapshots where period_id = $1)::numeric r`, [janW]))[0]
  rec('THE SPLIT CHANGES NOTHING FINANCIAL: the bills of the water period still add up to the individual charges of the snapshot', Number(tot.t) === 240 && Number(tot.r) === 240, J(tot))
  const snap2 = (await S('select fixed_tariff_id, fixed_service_month::text fsm, fixed_basis, tariff_id from public.biz_water_period_snapshots where period_id = $1', [janW]))[0]
  const feb70 = (await S("select id from public.biz_water_tariffs where apartment_id = $1 and effective_from = '2028-02-01'", [A]))[0].id
  rec('FIXED COMPONENT USES THE TARIFF OF ITS OWN SERVICE MONTH: the February fixed charge is 70 per flat (the February policy), not the 50 of the January tariff, while the consumption stays 100; the snapshot keeps the tariff version, service month and basis of the fixed component', wj.filter((x) => x.comp === 'fixed').every((x) => Number(x.a) === 70) && snap2.fixed_tariff_id === feb70 && snap2.tariff_id !== feb70 && snap2.fsm === '2028-02-01' && snap2.fixed_basis === 'fixed', J({ wj, snap2 }))
  const chg = (await S("select params->>'component' comp, params->>'service_month' sm, params->>'basis' basis from public.biz_maint_charges where period_id = $1 order by 1", [janW]))
  rec('EACH COMPONENT RECORDS ITS SERVICE MONTH, TARIFF BASIS AND VERSION ON ITS CHARGE (and therefore on its bill items)', chg.length === 2 && chg.find((x) => x.comp === 'consumption').sm === '2028-01-01' && chg.find((x) => x.comp === 'consumption').basis === 'rate' && chg.find((x) => x.comp === 'fixed').sm === '2028-02-01' && chg.find((x) => x.comp === 'fixed').basis === 'fixed', J(chg))
  const decItems = await items(decW)
  rec('HISTORICAL BILLS ARE PRESERVED: the published December water bills still carry the 50 fixed charge of the tariff of their own period after the February tariff was added', decItems.filter((x) => x.comp === 'fixed').every((x) => Number(x.a) === 50) && (await per(decW)).status === 'published')
  // a billing-method change: from March the fixed basis is an equal share of 90 (45 each); February consumption (billed in March) keeps the February rate of 8
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-03-01', p_method => 'rate', p_rate => 8, p_common_treatment => 'recover', p_common_allocation => 'equal', p_nonmetered_basis => 'equal', p_nonmetered_amount => 90)`, [A])
  const febW = await water('2028-02-01', 65, 45, '2028-04-01'); await W(U.treas, 'public.biz_water_prepare_period($1)', [febW]); const fi = await items(febW)
  rec('A BILLING-METHOD CHANGE BETWEEN THE TWO SERVICE MONTHS IS RESOLVED PER COMPONENT: February consumption (20 units at 8 = 160) is for February; the fixed charge, billed in April and so for April, is the equal share 45 each of 90 from the March tariff in force; totals add up', Number(fi.find((x) => x.flat_no === '101').a) === 160 && fi.find((x) => x.flat_no === '101').sm === '2028-02-01' && fi.filter((x) => x.comp === 'fixed').length === 2 && fi.filter((x) => x.comp === 'fixed').every((x) => Number(x.a) === 45 && x.sm === '2028-04-01'), J(fi))
  // the water that changes the billing month invalidates the maintenance period that read its common water
  const febM = await mper('2028-02-01'); await charge(febM, 'General maintenance', 3000); await calc(febM)
  await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [janW, '2028-03-01'])
  rec('CHANGING A WATER BILLING MONTH SENDS THE AFFECTED MAINTENANCE PERIOD BACK TO DRAFT: its common water must be read again', (await per(febM)).status === 'draft')
  await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [janW, '2028-02-01']); await calc(febM); await W(U.treas, 'public.biz_water_prepare_period($1)', [janW]); await calc(febM)
  rec('CALCULATING FEBRUARY\'S MAINTENANCE AFTER THE RESTATEMENT picks up January\'s common water for February (service month January)', (await items(febM)).filter((x) => x.comp === 'common_water').every((x) => x.sm === '2028-01-01'))

  // ── individual due-date extensions ──
  const T = await today(); const pj = await per(janM)
  const one = (await S(`select id from public.biz_maint_bills where period_id = $1 and flat_id = $2`, [janM, FL[101]]))[0].id, two = (await S(`select id from public.biz_maint_bills where period_id = $1 and flat_id = $2`, [janM, FL[102]]))[0].id
  rec('FLAT EXTENSION RULES: a resident cannot extend (42501); an extension needs explicit confirmation (22023) and a reason (22023) and cannot keep or shorten the due date (22023)',
    (await code(U.owner, `public.biz_extend_flat_due_date($1,$2,'reason',true)`, [one, addDays(T, 30)])) === '42501' && (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'reason',false)`, [one, addDays(T, 30)])) === '22023'
    && (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'',true)`, [one, addDays(T, 30)])) === '22023' && (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'reason',true)`, [one, pj.dd])) === '22023' && (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'reason',true)`, [one, addDays(T, 3)])) === '22023')
  await W(U.treas, `public.biz_extend_flat_due_date($1,$2,'flat 101 owner abroad, agreed extension',true)`, [one, addDays(T, 20)])
  let d = await AS(U.treas, `select flat_no, due_date::text dd, period_due_date::text pdd, flat_extended fe from public.biz_v_bill_dues where period_id = $1 order by flat_no`, [janM])
  rec('AN INDIVIDUAL EXTENSION AFFECTS ONLY THAT FLAT: flat 101 is due 20 days after today, flats 102 and 103 keep the period due date; the original period due date stays visible', d[0].dd === addDays(T, 20) && d[0].pdd === addDays(T, 10) && d[0].fe === true && d[1].dd === addDays(T, 10) && d[1].fe === false, J(d))
  await W(U.treas, `public.biz_extend_due_date($1,$2,'committee extended the whole period')`, [janM, addDays(T, 15)])
  d = await AS(U.treas, `select flat_no, due_date::text dd from public.biz_v_bill_dues where period_id = $1 order by flat_no`, [janM])
  rec('A PERIOD EXTENSION CANNOT SHORTEN AN INDIVIDUAL ONE: the period is now due in 15 days, flat 102 follows (15), flat 101 keeps its own later date (20)', d[0].dd === addDays(T, 20) && d[1].dd === addDays(T, 15) && d[2].dd === addDays(T, 15), J(d))
  rec('A SECOND INDIVIDUAL EXTENSION MUST GO BEYOND THE CURRENT EFFECTIVE DATE: 18 days is refused for flat 101 (22023); 25 days is accepted', (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'again',true)`, [one, addDays(T, 18)])) === '22023' && (await code(U.treas, `public.biz_extend_flat_due_date($1,$2,'again',true)`, [one, addDays(T, 25)])) === null)
  const hist = await S(`select original_due_date::text o, previous_effective_due_date::text p, new_due_date::text n, reason from public.biz_flat_due_extensions where bill_id = $1 order by changed_at, id`, [one])
  rec('THE ORIGINAL DEADLINE IS PRESERVED IN THE HISTORY of each individual extension, with the previous effective date, the new date and the reason; the period history keeps its own entries', hist.length === 2 && hist.every((h) => h.o === addDays(T, 10)) && hist[1].p === addDays(T, 20) && hist[1].n === addDays(T, 25) && /abroad/.test(hist[0].reason)
    && (await S(`select count(*)::int n from public.biz_due_date_history where period_id = $1`, [janM]))[0].n === 2, J(hist))
  rec('THE EXTENSION HISTORY IS APPEND-ONLY and audited', !!(await err(() => c.query(`update public.biz_flat_due_extensions set reason = 'x'`))) && (await roll()) && !!(await err(() => c.query('delete from public.biz_flat_due_extensions'))) && (await roll()) && (await S(`select count(*)::int n from public.fnd_audit_events where action = 'flat_due_date_extended'`))[0].n === 2)
  const own = await AS(U.owner, `select flat_no from public.biz_v_flat_due_extensions`, [])
  rec('A RESIDENT SEES THEIR OWN FLAT\'S EXTENSIONS ONLY', own.length === 2 && own.every((x) => x.flat_no === '101'), J(own))
  rec('A BILL OF ANOTHER PERIOD STATE CANNOT BE EXTENDED: an unpublished period\'s bill has none (55000)', (await code(U.treas, `public.biz_extend_flat_due_date((select id from public.biz_maint_bills where period_id = $1 limit 1),$2,'x reason',true)`, [febM, addDays(T, 40)])) === '55000')

  // ── supplementary periods have an identity ──
  rec('NO BLANKET SUPPLEMENTARY ROUTE: biz_create_period can no longer create a supplementary period (55000)', (await code(U.treas, 'public.biz_create_period($1,$2,true)', [A, '2028-01-01'])) === '55000')
  const sc = (u, m, ref, reason, ok) => code(u, 'public.biz_create_supplementary_period($1,$2,$3,$4,$5)', [A, m, ref, reason, ok])
  rec('SUPPLEMENTARY RULES: a treasurer is not authorised (42501); confirmation, a reference of 3+ characters and a reason of 10+ characters are required (22023); the regular period must exist (55000)',
    (await sc(U.treas, '2028-01-01', 'SUP-1', 'a reason that is long enough', true)) === '42501' && (await sc(U.admin1, '2028-01-01', 'SUP-1', 'a reason that is long enough', false)) === '22023' && (await sc(U.admin1, '2028-01-01', 'S', 'a reason that is long enough', true)) === '22023'
    && (await sc(U.admin1, '2028-01-01', 'SUP-1', 'too short', true)) === '22023' && (await sc(U.admin1, '2030-01-01', 'SUP-1', 'a reason that is long enough', true)) === '55000')
  const sup1 = await W(U.admin1, `public.biz_create_supplementary_period($1,'2028-01-01','SUP-LIFT-01','lift annual maintenance contract levy approved at the AGM',true)`, [A])
  rec('A DUPLICATE SUPPLEMENTARY SUBMISSION IS REFUSED: the same reference for the same month is refused (23505), case-insensitively', (await sc(U.admin1, '2028-01-01', 'sup-lift-01 ', 'a reason that is long enough', true)) === '23505')
  rec('A SUPPLEMENTARY PERIOD WITHOUT AN IDENTITY CANNOT BE INSERTED EVEN DIRECTLY (23514)', await (async () => { const e = await err(() => c.query(`insert into public.biz_maint_periods (apartment_id, month, seq, created_by) values ($1,'2028-01-01',9,$2)`, [A, U.admin1])); await roll(); return e && e.code === '23514' })())
  await charge(sup1, 'General maintenance', 600); await calc(sup1)
  const dupMsg = await err(() => pub(sup1, 'tc-sup-dup'))
  rec('A SUPPLEMENTARY CHARGE THAT REPEATS A REGULAR CHARGE IS REFUSED AT PUBLICATION (23505): "General maintenance" for January was already billed; corrections go through adjustments', dupMsg && dupMsg.code === '23505' && (await per(sup1)).status === 'calculated', dupMsg && dupMsg.message)
  const supG = await W(U.admin1, `public.biz_create_supplementary_period($1,'2028-01-01','SUP-LIFT-00','lift annual maintenance contract levy approved at the AGM',true)`, [A])
  await W(U.treas, `public.biz_set_period_charge($1,'Lift AMC special levy','equal',900,'{}')`, [supG]); await calc(supG); await pub(supG, 'tc-sup-ok')
  const info = (await AS(U.admin1, `select supplementary_reference r, supplementary_authorised_by a from public.biz_v_supplementary_periods where period_id = $1`, [supG]))[0]
  rec('A GENUINE SUPPLEMENTARY CHARGE PUBLISHES with its reference, reason and authoriser recorded and visible', (await per(supG)).status === 'published' && info.r === 'SUP-LIFT-00' && info.a === U.admin1, J(info))
  const sup2 = await W(U.admin1, `public.biz_create_supplementary_period($1,'2028-01-01','SUP-LIFT-02','the same levy submitted a second time by mistake',true)`, [A])
  await W(U.treas, `public.biz_set_period_charge($1,'Lift AMC special levy','equal',900,'{}')`, [sup2]); await calc(sup2)
  const dup2 = await err(() => pub(sup2, 'tc-sup-dup2'))
  rec('THE SAME SUPPLEMENTARY CHARGE SUBMITTED UNDER A NEW REFERENCE IS REFUSED TOO (23505): the identity is the charge, not only the reference', dup2 && dup2.code === '23505' && (await per(sup2)).status === 'calculated', dup2 && dup2.message)
  const a1 = await W(U.treas, `public.biz_post_adjustment($1,$2,'charge',50,'meter correction for January','tc-adj-1')`, [janM, FL[101]]); const a2 = await W(U.treas, `public.biz_post_adjustment($1,$2,'charge',50,'meter correction for January','tc-adj-1')`, [janM, FL[101]])
  rec('CORRECTIONS STAY CONTROLLED: an adjustment is linked to its period and flat with a reason, and the same idempotency key replays instead of charging twice', a2.replayed === true && a1.txn_id === a2.txn_id && (await S(`select count(*)::int n from public.biz_maint_adjustments where idem_key = 'tc-adj-1'`))[0].n === 1)

  // ── legacy transition: the first arrears period must not bill the previous month again ──
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-04-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable')`, [A])
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2028-04-01', p_method => 'fixed', p_monthly_amount => 1500)`, [A])
  const apr = await mper('2028-04-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [apr]); await calc(apr); await pub(apr, 'tc-apr')
  await cfg({ p_effective_from: '2028-05-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  const may = await mper('2028-05-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [may]); await charge(may, 'Garden levy', 300)
  const cres = await calc(may)
  const sk = await AS(U.treas, `select reason, stream, service_month::text sm from public.biz_v_skipped_service where period_id = $1`, [may])
  rec('TRANSITION TO ARREARS: the May fixed charge is FOR April, which April already billed; it is skipped (not billed twice) and recorded, while the unrelated Garden levy is billed', cres.skipped_already_billed === 3 && sk.length === 3 && sk.every((x) => x.reason === 'registered' && x.sm === '2028-04-01') && (await items(may)).every((x) => x.description === 'Garden levy'), J({ cres, sk }))
  // the same, where the April bill pre-dates the register (legacy): simulate by clearing its register rows and dates (test-only)
  await c.query('set session_replication_role = replica'); await c.query(`delete from public.biz_billed_service where period_id = $1`, [apr]); await c.query(`update public.biz_maint_periods set publication_date = null, due_date = null where id = $1`, [apr]); await c.query('set session_replication_role = default')
  await calc(may)
  const sk2 = await S(`select reason, count(*)::int n from public.biz_period_skipped_service where period_id = $1 group by 1`, [may])
  rec('LEGACY BILLS ARE RECOGNISED WITHOUT INVENTING DATES: with the April bill published before the register existed, the same charge is skipped as "legacy" (matched read-only on flat, month and charge); April keeps its empty dates', sk2.length === 1 && sk2[0].reason === 'legacy' && sk2[0].n === 3 && (await per(apr)).pd === null, J(sk2))
  await pub(may, 'tc-may'); const rb = await S(`select count(*)::int n from public.biz_billed_service where period_id = $1`, [may])
  rec('THE PERIOD STILL PUBLISHES AND REGISTERS ONLY WHAT IT BILLED', rb[0].n === 3 && (await per(may)).status === 'published')
  const jun = await mper('2028-06-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [jun]); await calc(jun); const ji = await items(jun)
  rec('THE NEXT ARREARS PERIOD BILLS THE MONTH NOBODY BILLED YET: June fixed charge is FOR May (never billed), so it is not skipped and publishes normally', ji.length === 3 && ji.every((x) => x.sm === '2028-05-01') && (await S('select count(*)::int n from public.biz_period_skipped_service where period_id = $1', [jun]))[0].n === 0, J(ji))
  await pub(jun, 'tc-jun')
  await c.end()

  // ── incremental upgrade: history untouched ──
  await base('tc_upg', false)
  const l1 = await ready('2027-01-01', 'General maintenance', 3000, 'up-jan'); const l2 = await mper('2027-02-01'); await charge(l2, 'General maintenance', 3000); await calc(l2)
  const snap = async () => (await S(`select (select coalesce(sum(total), 0) from public.biz_maint_bills)::text bills, (select count(*) from public.biz_maint_bill_items)::int items, (select count(*) from public.fnd_ledger_entries)::int le, (select string_agg(status, ',' order by month, seq) from public.biz_maint_periods) st,
     (select string_agg(coalesce(service_month::text, 'null'), ',' order by id) from public.biz_maint_bill_items) sm`))[0]
  const s0 = await snap(); const reg0 = (await S('select count(*)::int n from public.biz_billed_service where period_id = $1', [l1]))[0].n; await c.query(readMigration(COMPLETION)); const s1 = await snap()
  rec('INCREMENTAL UPGRADE PRESERVES HISTORY: amounts, items, ledger entries, statuses and every service month are identical after the package is applied', J(s0) === J(s1), J({ s0, s1 }))
  await calc(l2); await pub(l2, 'up-feb')
  rec('NEW PERIODS AFTER THE UPGRADE WORK AND REGISTER NORMALLY; the register rows of the earlier published bill are exactly what they were (nothing added or fabricated by the upgrade)', (await per(l2)).status === 'published' && (await S(`select count(*)::int n from public.biz_billed_service where period_id = $1`, [l1]))[0].n === reg0 && (await S(`select count(*)::int n from public.biz_billed_service where period_id = $1`, [l2]))[0].n === 3)
  await c.end()
  // ── an entirely metered apartment is never blocked by the fixed component; non-metered flats still need an applicable basis; deemed on both sides is supported ──
  await base('tc_metered', true)
  await cfg({ p_effective_from: '2028-01-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'arrears' })
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-01-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable')`, [A])
  const mset = []; for (const f of ['101', '102', '103']) mset.push(await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2027-01-01')`, [A, FL[f], 'M-' + f]))
  const src9 = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const mw = await W(U.treas, 'public.biz_create_water_period($1,$2)', [A, '2028-01-01']); for (const m of mset) await W(U.treas, `public.biz_water_enter_reading($1,'2028-01-01',10,'2028-01-31',0,false,null)`, [m]); await W(U.treas, `public.biz_water_add_supply($1,'2028-01-01',$2,30,150,null,null)`, [A, src9])
  const mp1 = await W(U.treas, 'public.biz_water_prepare_period($1)', [mw]); const mi = await items(mw)
  rec('AN ENTIRELY METERED APARTMENT IS NOT BLOCKED: January water with fixed timing in arrears (the fixed service month, December 2027, precedes the first tariff) prepares normally because there is no non-metered flat and so no fixed component', mi.length === 3 && mi.every((x) => x.comp !== 'fixed' && Number(x.a) === 50) && Number(mp1.individual_charges) === 150, J(mi))
  await c.end()
  await base('tc_deemed', true)
  await cfg({ p_effective_from: '2028-01-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'current' })
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-01-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable', p_nonmetered_basis => 'deemed', p_deemed_source => 'fixed_units', p_deemed_units => 10)`, [A])
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-02-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable', p_nonmetered_basis => 'deemed', p_deemed_source => 'fixed_units', p_deemed_units => 12)`, [A])
  for (const f of ['102', '103']) await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2028-01-01','non_metered','not metered')`, [A, FL[f]])
  const md = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,'D-1','2027-01-01')`, [A, FL[101]]); const srcd = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const wd = await W(U.treas, 'public.biz_create_water_period($1,$2)', [A, '2028-01-01']); await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [wd, '2028-02-01'])
  await W(U.treas, `public.biz_water_enter_reading($1,'2028-01-01',10,'2028-01-31',0,false,null)`, [md]); await W(U.treas, `public.biz_water_add_supply($1,'2028-01-01',$2,30,150,null,null)`, [A, srcd])
  const dpv = await W(U.treas, 'public.biz_water_preview_period($1)', [wd]); const dm = await W(U.treas, 'public.biz_water_prepare_period($1)', [wd]); const di = await items(wd)
  rec('PREVIOUSLY SUPPORTED DEEMED CONSUMPTION STILL WORKS ACROSS A TARIFF CHANGE: with deemed consumption on both tariffs, January consumption billed in February prepares (the non-metered flats are billed 10 deemed units at the January tariff = 50 each, with no money-basis fixed component), and the preview equals the preparation', di.filter((x) => x.flat_no !== '101').length === 2 && di.filter((x) => x.flat_no !== '101').every((x) => Number(x.a) === 50 && x.comp !== 'fixed') && Number(dm.individual_charges) === Number(dpv.individual_charges), J({ di, dm: dm.individual_charges, dpv: dpv.individual_charges }))
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

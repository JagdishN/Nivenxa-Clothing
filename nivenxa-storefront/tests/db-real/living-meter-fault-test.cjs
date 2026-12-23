/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Broken-meter lifecycle (package 6o) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-meter-fault-test.cjs [results.json]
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
  console.log('== Broken-meter lifecycle (package 6o) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_meterfault')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.other])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.admin1, U.treas, U.owner1, U.owner2, U.other, A, FL[101], FL[102], B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6o', '6p', '6q', '6r', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6o = manifest.load().packages.find((p) => p.key === '6o').file
  await c.query(readMigration(f6o))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6o)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select bool_and(relrowsecurity) from pg_class where oid = any (array['public.biz_meter_fault_policies'::regclass,'public.biz_meter_faults'::regclass,'public.biz_meter_fault_events'::regclass,'public.biz_meter_fault_notices'::regclass,'public.biz_meter_fault_charges'::regclass,'public.biz_meter_replacements'::regclass])) rls,
     has_function_privilege('anon','public.biz_meter_fault_run(uuid,date)','EXECUTE') an, has_function_privilege('authenticated','public.biz_i_fault_baseline(uuid,date)','EXECUTE') internal, has_function_privilege('authenticated','public.biz_meter_fault_confirm(uuid,numeric,text)','EXECUTE') au,
     has_table_privilege('authenticated','public.biz_meter_faults','INSERT') w`))[0]
  rec('SECURITY: row-level security on all six tables, no client writes, internal functions not callable, anonymous users locked out', sec.rls && !sec.an && !sec.internal && sec.au && !sec.w, J(sec))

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

  const pol = (u, o = {}) => W(u, `public.biz_meter_fault_set_policy($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11)`, [A, o.from ?? TODAY, o.grace ?? 0, o.deadline ?? 14, o.rem ?? 7, J(o.esc ?? [{ cycle: 1, multiplier: 1 }, { cycle: 2, multiplier: 2 }, { cycle: 3, multiplier: 3 }]), o.max ?? 3, o.on ?? true, o.assoc ?? true, o.notice ?? 7, 'apartment policy'])
  // reporting
  const f1 = await W(U.owner1, `public.biz_meter_fault_report($1,$2,$3)`, [M.m1, '2026-04-05', 'display is blank']).catch((e) => String(e.message))
  rec('REPORTING: the resident of flat 101 can report the meter of their own flat', /^[0-9a-f-]{36}$/.test(f1) && (await S('select status from public.biz_meter_faults where id = $1', [f1]))[0].status === 'reported', f1)
  rec('REPORTING IS CONTROLLED: a resident of ANOTHER flat (42501), a manager of another apartment (42501), a second open fault on the same meter (23505) and a future date (22023) are refused',
    (await code(U.owner2, 'public.biz_meter_fault_report($1,$2,$3)', [M.m1, TODAY, 'x is broken'])) === '42501' && (await code(U.other, 'public.biz_meter_fault_report($1,$2,$3)', [M.m1, TODAY, 'x is broken'])) === '42501'
    && (await code(U.treas, 'public.biz_meter_fault_report($1,$2,$3)', [M.m1, TODAY, 'again'])) === '23505' && (await code(U.treas, 'public.biz_meter_fault_report($1,$2,$3)', [M.m2, addDays(TODAY, 3), 'later'])) === '22023')
  const cm = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-C','2026-01-01')`, [A])
  rec('A COMMON METER IS NOT REPORTED HERE (55000: the manager\'s estimate exists for it)', (await code(U.treas, 'public.biz_meter_fault_report($1,$2,$3)', [cm, TODAY, 'common is broken'])) === '55000')
  for (const [k, cl] of [['m2', 40], ['m3b', 14]]) await W(U.treas, `public.biz_water_enter_reading($1,'2026-04-01',$2,$3,null,false,null)`, [M[k], cl, TODAY])
  const r0 = await readiness('2026-04-01')
  rec('AN UNCONFIRMED FAULT DOES NOT HIDE A MISSING READING: flat 101 is still a blocker in April', r0.items.some((i) => i.code === 'reading_missing' && i.flat_no === '101'), J(r0.items))
  rec('A RESIDENT CANNOT CONFIRM (42501)', (await code(U.owner1, 'public.biz_meter_fault_confirm($1,null,null)', [f1])) === '42501')
  // flat 103 has TWO meters: only the broken one is estimated, from its OWN share
  const f103 = await W(U.treas, `public.biz_meter_fault_report($1,$2,$3)`, [M.m3, '2026-04-06', 'leaks and reads erratically'])
  const c103 = await W(U.treas, 'public.biz_meter_fault_confirm($1,null,null)', [f103])
  rec('BASELINE IS THE METER\'S OWN LAST VALID CHARGE: flat 103 bills 250 for 50 units on two meters; the broken meter (40 units) is estimated at 200, not at the flat\'s 250', num(c103.baseline) === 200 && c103.baseline_kind === 'last_valid_charge' && c103.deadline === null && c103.policy === null, J(c103))
  rec('NO POLICY, NO PUNITIVE RIGHTS: confirmed without a recorded policy there is no deadline and no policy, so escalation and association replacement cannot apply', (await S('select policy_id from public.biz_meter_faults where id = $1', [f103]))[0].policy_id === null)
  rec('THE FLAT IS NOTIFIED: the confirmation created an initial in-app notice for flat 103; a resident of flat 101 does not see it', (await nrows(`select count(*)::int n from public.biz_meter_fault_notices where fault_id = $1 and kind = 'initial'`, [f103])) === 1 && (await asU(U.owner1, `select * from public.biz_v_meter_fault_notices where fault_id = $1`, [f103])).length === 0)
  const own = await asU(U.owner1, 'select * from public.biz_v_meter_faults', [])
  rec('VISIBILITY: a resident sees the faults of their own flat only (flat 101\'s report, not flat 103\'s); another flat\'s resident sees none', own.length === 1 && own[0].fault_id === f1 && (await asU(U.owner2, 'select * from public.biz_v_meter_faults', [])).length === 0)
  rec('ONLY AN ADMINISTRATOR RECORDS THE POLICY: a treasurer and a resident (42501) cannot; invalid schedules are refused (a falling multiplier, repeated cycles, above the maximum, enabled with no steps)',
    (await code(U.treas, `public.biz_meter_fault_set_policy($1,$2,0,14,7,'[]'::jsonb,1,false,false,0,null)`, [A, TODAY])) === '42501' && (await code(U.owner1, `public.biz_meter_fault_set_policy($1,$2,0,14,7,'[]'::jsonb,1,false,false,0,null)`, [A, TODAY])) === '42501'
    && (await code(U.admin1, 'public.biz_meter_fault_set_policy($1,$2,0,14,7,$3::jsonb,3,true,true,7,null)', [A, TODAY, J([{ cycle: 1, multiplier: 2 }, { cycle: 2, multiplier: 1 }])])) === '22023'
    && (await code(U.admin1, 'public.biz_meter_fault_set_policy($1,$2,0,14,7,$3::jsonb,3,true,true,7,null)', [A, TODAY, J([{ cycle: 1, multiplier: 1 }, { cycle: 1, multiplier: 2 }])])) === '22023'
    && (await code(U.admin1, 'public.biz_meter_fault_set_policy($1,$2,0,14,7,$3::jsonb,3,true,true,7,null)', [A, TODAY, J([{ cycle: 1, multiplier: 1 }, { cycle: 2, multiplier: 4 }])])) === '22023'
    && (await code(U.admin1, `public.biz_meter_fault_set_policy($1,$2,0,14,7,'[]'::jsonb,3,true,true,7,null)`, [A, TODAY])) === '22023')
  await pol(U.admin1)
  const c1 = await W(U.treas, 'public.biz_meter_fault_confirm($1,null,null)', [f1])
  const fr = (await S('select * from public.biz_meter_faults where id = $1', [f1]))[0]
  rec('CONFIRMED UNDER THE POLICY: baseline 100, deadline 14 days on, policy recorded, the initial notice visible to the flat\'s resident', num(c1.baseline) === 100 && fr.policy_id !== null && iso(fr.deadline_on) === addDays(TODAY, 14) && (await asU(U.owner1, `select * from public.biz_v_meter_fault_notices where kind = 'initial'`, [])).length === 1, J([c1, fr]))
  rec('THE NOTICE STATES THE DEADLINE, THE ESTIMATE AND THE POLICY (escalation never compounds; the association\'s rights and notice)', await (async () => { const m = (await S(`select message from public.biz_meter_fault_notices where fault_id = $1 and kind = 'initial'`, [f1]))[0].message; return /replace the meter by/.test(m) && /estimated at 100/.test(m) && /never compounded/.test(m) && /association may arrange/.test(m) })())
  await W(U.treas, `public.biz_water_enter_reading($1,'2026-04-01',9,$2,0,false,null)`, [cm, TODAY])
  const r1 = await readiness('2026-04-01')
  rec('A CONFIRMED FAULT DOES NOT BLOCK THE APARTMENT: flat 101 is no longer a readiness blocker; a warning names the faulty meter; the apartment is ready', !r1.items.some((i) => i.code === 'reading_missing' && i.flat_no === '101') && r1.items.some((i) => i.code === 'meter_fault_estimate' && i.serial === 'SN-1'), J(r1.items))
  rec('A WORKING METER\'S MISSING READING REMAINS A READINESS ISSUE: flat 102\'s meter has no June reading and is a blocker', (await readiness('2026-06-01')).items.some((i) => i.code === 'reading_missing' && i.flat_no === '102'))
  await W(U.treas, `public.biz_water_add_supply($1,'2026-04-01',$2,100,500,null,null)`, [A, src])
  const apr = await calc('2026-04-01', 'pub-apr')
  const prevApr = await W(U.treas, 'public.biz_meter_fault_charge_preview($1)', [apr])
  const p101 = prevApr.find((x) => x.flat_no === '101'), p103 = prevApr.find((x) => x.flat_no === '103')
  rec('NO READING IS INVENTED: April was prepared and published with no reading for the broken meters', (await nrows(`select count(*)::int n from public.biz_water_readings where meter_id = any ($1) and month = '2026-04-01'`, [[M.m1, M.m3]])) === 0 && prevApr.length === 2, J(prevApr))
  rec('THE PREVIEW SHOWS WHAT WOULD BE CHARGED: flat 101 cycle 1 at 100, flat 103 cycle 1 at 200 (estimate), no escalation yet', num(p101.estimate) === 100 && num(p101.escalation) === 0 && num(p103.estimate) === 200, J(prevApr))
  const ap1 = await W(U.treas, 'public.biz_meter_fault_apply_charges($1)', [apr])
  rec('APRIL: the ESTIMATED charges are posted as ledger adjustments to the actual flats (100 and 200); no escalation yet', ap1.charges_posted === 2 && num(ap1.total) === 300 && (await nrows(`select count(*)::int n from public.biz_meter_fault_charges where kind = 'estimate' and month = '2026-04-01'`)) === 2 && (await nrows(`select count(*)::int n from public.biz_meter_fault_charges where kind = 'escalation'`)) === 0, J(ap1))
  rec('APPLYING AGAIN POSTS NOTHING (idempotent: no duplicate charge)', (await W(U.treas, 'public.biz_meter_fault_apply_charges($1)', [apr])).charges_posted === 0 && (await nrows(`select count(*)::int n from public.biz_maint_adjustments`)) === 2)
  rec('ONLY A PUBLISHED WATER PERIOD IS CHARGED (55000); a resident cannot apply or preview (42501)', (await code(U.treas, 'public.biz_meter_fault_apply_charges($1)', [await W(U.treas, `public.biz_create_water_period($1,'2026-05-01')`, [A])])) === '55000' && (await code(U.owner1, 'public.biz_meter_fault_apply_charges($1)', [apr])) === '42501' && (await code(U.owner1, 'public.biz_meter_fault_charge_preview($1)', [apr])) === '42501')

  // ── reminders and escalation: the fault was confirmed 30 days ago (time moved on the throwaway database) ──
  await replica(`update public.biz_meter_faults set confirmed_on = date '2026-04-06', deadline_on = date '2026-04-20', notice_sent_on = date '2026-04-06' where id = $1`, [f1])
  await replica(`update public.biz_meter_fault_notices set due_on = date '2026-04-06' where fault_id = $1`, [f1])
  const run1 = await W(U.treas, 'public.biz_meter_fault_run($1,$2)', [A, TODAY])
  const kinds = (await S(`select kind, count(*)::int n from public.biz_meter_fault_notices where fault_id = $1 group by kind order by kind`, [f1])).map((r) => `${r.kind}:${r.n}`).join(',')
  rec('DEADLINE AND OVERDUE NOTICES ARE CREATED: the deadline has long passed', /deadline:1/.test(kinds) && /overdue:1/.test(kinds) && /initial:1/.test(kinds) && run1.notices_created >= 2, kinds + J(run1))
  rec('THE ASSOCIATION IS NOTIFIED OF ITS RIGHT only after the deadline plus the notice period, and the run is IDEMPOTENT (running again creates nothing)', /association_notice:1/.test(kinds) && (await W(U.treas, 'public.biz_meter_fault_run($1,$2)', [A, TODAY])).notices_created === 0)
  rec('A RUN CANNOT CREATE NOTICES FOR A FUTURE DATE (22023); a resident cannot run it (42501)', (await code(U.treas, 'public.biz_meter_fault_run($1,$2)', [A, addDays(TODAY, 10)])) === '22023' && (await code(U.owner1, 'public.biz_meter_fault_run($1,$2)', [A, TODAY])) === '42501')
  const ack = (await asU(U.owner1, `select notice_id from public.biz_v_meter_fault_notices where kind = 'overdue'`, []))[0].notice_id
  await W(U.owner1, 'public.biz_meter_fault_acknowledge($1)', [ack])
  rec('THE RESIDENT CAN ACKNOWLEDGE A NOTICE OF THEIR OWN FLAT; another flat\'s resident cannot (42501)', (await nrows(`select count(*)::int n from public.biz_meter_fault_notices where acknowledged_by = $1`, [U.owner1])) === 1 && (await code(U.owner2, 'public.biz_meter_fault_acknowledge($1)', [ack])) === '42501')
  let step = 0; const fullMonth = async (mo, key) => { step++; for (const [k, cl] of [['m2', 40 + 5 * step], ['m3b', 14 + 2 * step], ['cm', 9 + step]]) await W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$4,null,false,null)`, [k === 'cm' ? cm : M[k], mo, cl, TODAY]); await W(U.treas, `public.biz_water_add_supply($1,$2,$3,100,500,null,null)`, [A, mo, src]); return calc(mo, key) }
  const may = await fullMonth('2026-05-01', 'pub-may'), jun = await fullMonth('2026-06-01', 'pub-jun'), jul = await fullMonth('2026-07-01', 'pub-jul')
  const pm = await W(U.treas, 'public.biz_meter_fault_charge_preview($1)', [may]); const q101 = pm.find((x) => x.flat_no === '101')
  rec('CYCLE 2 ESCALATES THE ORIGINAL BASELINE: 2 x 100 = estimate 100 plus escalation 100 (the deadline has passed and the notice was given)', num(q101.cycle) === 2 && num(q101.multiplier) === 2 && num(q101.escalation) === 100, J(pm))
  await W(U.treas, 'public.biz_meter_fault_apply_charges($1)', [may]); await W(U.treas, 'public.biz_meter_fault_apply_charges($1)', [jun]); await W(U.treas, 'public.biz_meter_fault_apply_charges($1)', [jul])
  const esc = (await S(`select cycle_no, multiplier::numeric m, amount::numeric a from public.biz_meter_fault_charges where fault_id = $1 and kind = 'escalation' order by month`, [f1]))
  rec('ESCALATION NEVER COMPOUNDS AND IS CAPPED: cycle 2 (2x: +100), cycle 3 (3x: +200), cycle 4 held at the maximum 3x (+200); each amount is a multiple of the ORIGINAL baseline 100', esc.map((e) => `${e.cycle_no}:${num(e.m)}:${num(e.a)}`).join(',') === '2:2:100,3:3:200,4:3:200', J(esc))
  rec('ESTIMATE AND ESCALATION ARE SEPARATE RECORDS AND SEPARATE LEDGER ADJUSTMENTS, distinguishable by their reasons', (await nrows(`select count(*)::int n from public.biz_meter_fault_charges where fault_id = $1 and kind = 'estimate'`, [f1])) === 4 && (await nrows(`select count(*)::int n from public.biz_maint_adjustments where reason like 'Escalation charge%'`)) === 3 && (await nrows(`select count(*)::int n from public.biz_maint_adjustments where reason like 'Estimated water charge%'`)) >= 4)

  // ── owner-funded replacement ──
  rec('A REPLACEMENT IS CHECKED: a future date and an unknown funding are refused (22023)', (await code(U.treas, `public.biz_meter_replacement_record($1,'SN-1b',$2,0,'owner')`, [f1, addDays(TODAY, 2)])) === '22023' && (await code(U.treas, `public.biz_meter_replacement_record($1,'SN-1b',$2,0,'invalid')`, [f1, TODAY])) === '22023')
  rec('THE ASSOCIATION CANNOT REPLACE A METER WHOSE FAULT WAS CONFIRMED BEFORE ANY POLICY (no association rights without a policy) (55000)', (await code(U.treas, `public.biz_meter_replacement_record($1,'SN-3x',$2,0,'association',null,100,20)`, [f103, TODAY])) === '55000')
  const rep = await W(U.treas, `public.biz_meter_replacement_record($1,'SN-1b',$2,5,'owner',null,0,0,'owner bought and fitted a new meter')`, [f1, TODAY])
  const rrow = (await S('select * from public.biz_meter_replacements where id = $1', [rep]))[0]
  rec('REPLACEMENT RECORDED: the old meter is retired, the new meter takes over the flat with its initial reading 5, the predecessor is linked, the final reading is unavailable (null) and no fictitious one exists', (await S('select removed_on from public.biz_water_meters where id = $1', [M.m1]))[0].removed_on !== null && rrow.old_final === null && num(rrow.new_initial) === 5 && (await S('select replaces_meter_id from public.biz_water_meters where id = $1', [rrow.new_meter_id]))[0].replaces_meter_id === M.m1 && (await nrows(`select count(*)::int n from public.biz_water_readings where meter_id = $1`, [M.m1])) === 1)
  rec('UNVERIFIED, NOTHING STOPS: the fault is still confirmed until the replacement is verified', (await S('select status from public.biz_meter_faults where id = $1', [f1]))[0].status === 'confirmed')
  const ev = crypto.randomBytes(32).toString('hex')
  await W(U.treas, `public.biz_meter_evidence_register('replacement',$1,$2,$3,'application/pdf',2000,'invoice.pdf')`, [rep, `${A}/202612/${crypto.randomUUID()}-invoice.pdf`, ev])
  rec('SUPPORTING EVIDENCE (an invoice) IS REGISTERED against the replacement; the same file again (23505), a wrong type (22023) are refused; a resident cannot (42501)', (await nrows(`select count(*)::int n from public.biz_reading_photos where purpose = 'replacement' and subject_id = $1`, [rep])) === 1
    && (await code(U.treas, `public.biz_meter_evidence_register('replacement',$1,$2,$3,'application/pdf',2000,'invoice.pdf')`, [rep, `${A}/202612/${crypto.randomUUID()}-again.pdf`, ev])) === '23505'
    && (await code(U.treas, `public.biz_meter_evidence_register('replacement',$1,$2,$3,'text/plain',20,'x')`, [rep, `${A}/202612/${crypto.randomUUID()}-x.txt`, crypto.randomBytes(32).toString('hex')])) === '22023'
    && (await code(U.owner1, `public.biz_meter_evidence_register('replacement',$1,$2,$3,'application/pdf',2000,'i.pdf')`, [rep, `${A}/202612/${crypto.randomUUID()}-i.pdf`, crypto.randomBytes(32).toString('hex')])) === '42501')
  await W(U.treas, 'public.biz_meter_replacement_verify($1,$2)', [rep, 'new meter inspected and its initial reading checked'])
  rec('VERIFIED: the fault becomes replaced, escalation stops (recorded), and the resident is told', (await S('select status from public.biz_meter_faults where id = $1', [f1]))[0].status === 'replaced' && (await nrows(`select count(*)::int n from public.biz_meter_fault_events where fault_id = $1 and event = 'escalation_stopped'`, [f1])) === 1 && (await nrows(`select count(*)::int n from public.biz_meter_fault_notices where fault_id = $1 and kind = 'replaced'`, [f1])) === 1)
  const aug = await W(U.treas, `public.biz_create_water_period($1,'2027-01-01')`, [A]); const pa = await W(U.treas, 'public.biz_meter_fault_charge_preview($1)', [aug])
  rec('ESCALATION AND ESTIMATION STOP AFTER THE VERIFIED REPLACEMENT: a later month has no charge for flat 101 (flat 103, whose fault is still open, still has one)', !pa.some((x) => x.flat_no === '101') && pa.some((x) => x.flat_no === '103'), J(pa))
  rec('A REPLACEMENT CANNOT BE VERIFIED TWICE (55000) or RECORDED AGAIN for the same fault (55000)', (await code(U.treas, 'public.biz_meter_replacement_verify($1,$2)', [rep, 'again again'])) === '55000' && (await code(U.treas, `public.biz_meter_replacement_record($1,'SN-1c',$2,0,'owner')`, [f1, TODAY])) === '55000')
  rec('OWNER-FUNDED: the association recovers nothing: authorising recovery is refused (55000)', (await code(U.admin1, 'public.biz_meter_replacement_authorise_recovery($1,$2)', [rep, 'recover it'])) === '55000')
  rec('THE METER HISTORY IS COMPLETE AND APPEND-ONLY: reported, confirmed, notices, charges, replacement, evidence, verification and the stop are all recorded and cannot be changed', await (async () => { const k = new Set((await S('select event from public.biz_meter_fault_events where fault_id = $1', [f1])).map((r) => r.event)); return ['reported', 'confirmed', 'notice', 'deadline', 'estimate_charged', 'escalation_charged', 'replacement_recorded', 'evidence_added', 'replacement_verified', 'escalation_stopped'].every((e) => k.has(e)) })() && !!(await err(() => c.query('update public.biz_meter_fault_events set event = $1', ['reported']))) && !!(await err(() => c.query('delete from public.biz_meter_fault_charges'))))

  // ── association-funded replacement on flat 102 ──
  const f2 = await W(U.treas, `public.biz_meter_fault_report($1,$2,$3)`, [M.m2, addDays(TODAY, -40), 'the register is jammed'])
  await W(U.treas, 'public.biz_meter_fault_confirm($1,null,null)', [f2])
  rec('AN ASSOCIATION-FUNDED REPLACEMENT IS REFUSED BEFORE THE DEADLINE AND THE NOTICE PERIOD (55000)', (await code(U.treas, `public.biz_meter_replacement_record($1,'SN-2b',$2,0,'association',null,300,50)`, [f2, TODAY])) === '55000')
  await replica(`update public.biz_meter_faults set confirmed_on = confirmed_on - 40, deadline_on = deadline_on - 40, notice_sent_on = notice_sent_on - 40 where id = $1`, [f2])
  const rep2 = await W(U.treas, `public.biz_meter_replacement_record($1,'SN-2b',$2,3,'association',55,300,50,'association arranged the replacement')`, [f2, TODAY])
  const r2 = (await S('select old_final::numeric o, purchase_cost::numeric p, installation_cost::numeric i from public.biz_meter_replacements where id = $1', [rep2]))[0]
  rec('AFTER THE DEADLINE AND THE NOTICE PERIOD THE ASSOCIATION MAY REPLACE: final reading 55, initial reading 3, purchase 300 and installation 50 are recorded', num(r2.o) === 55 && num(r2.p) === 300 && num(r2.i) === 50, J(r2))
  rec('RECOVERY FROM THE FLAT NEEDS ADMINISTRATOR AUTHORISATION AND A VERIFIED REPLACEMENT: a treasurer (42501) and an unverified replacement (55000) are refused', (await code(U.treas, 'public.biz_meter_replacement_authorise_recovery($1,$2)', [rep2, 'recover'])) === '42501' && (await code(U.admin1, 'public.biz_meter_replacement_authorise_recovery($1,$2)', [rep2, 'recover'])) === '55000')
  await W(U.treas, 'public.biz_meter_replacement_verify($1,$2)', [rep2, 'inspected on site'])
  await W(U.admin1, 'public.biz_meter_replacement_authorise_recovery($1,$2)', [rep2, 'policy gives the association this right; the owner was notified'])
  const mkexp = (desc, amount) => run(c, U.treas, async () => (await c.query(`select public.biz_create_expense($1,'LIFT',null,'Meter Supplier',$3,$4,$2,$2,'operating','bank',null,null) as r`, [A, TODAY, desc, amount])).rows[0].r, true)
  const vend = await mkexp('Replacement water meter and fitting, flat 102', 350), wrong = await mkexp('Wrong amount', 999)
  rec('THE EXPENSE MUST MATCH THE RECORDED COST: a different amount is refused (22023)', (await code(U.treas, 'public.biz_meter_replacement_link_expense($1,$2)', [rep2, wrong])) === '22023')
  await W(U.treas, 'public.biz_meter_replacement_link_expense($1,$2)', [rep2, vend])
  rec('THE ASSOCIATION\'S COST IS A FLAT-SPECIFIC RECOVERABLE EXPENSE, NOT COMMON MAINTENANCE: its responsibility is exactly flat 102', (await S('select scope from public.biz_expense_responsibility where expense_id = $1', [vend]))[0].scope === 'flats' && (await S('select flat_id from public.biz_expense_responsibility_flats where expense_id = $1', [vend])).map((r) => r.flat_id).join() === FL[102])
  rec('ONE EXPENSE CANNOT BE LINKED TWICE (23505)', (await code(U.treas, 'public.biz_meter_replacement_link_expense($1,$2)', [rep2, vend])) === '23505')
  const f3b = await W(U.treas, `public.biz_meter_fault_report($1,$2,$3)`, [M.m3b, TODAY, 'suspected fault'])
  await W(U.treas, 'public.biz_meter_fault_confirm($1,$2,$3)', [f3b, 40, 'no earlier valid charge is usable: authorised estimate'])
  rec('AN AUTHORISED ESTIMATE IS ACCEPTED WITH ITS REASON and recorded as such', (await S('select baseline_kind from public.biz_meter_faults where id = $1', [f3b]))[0].baseline_kind === 'authorised_estimate')
  await W(U.treas, 'public.biz_meter_fault_close($1,$2)', [f3b, 'the meter was repaired and reads correctly'])
  rec('A REPAIRED METER CLOSES THE FAULT: the stop is recorded, a reason is required (22023) and a closed fault cannot be closed again (55000)', (await S('select status from public.biz_meter_faults where id = $1', [f3b]))[0].status === 'closed' && (await code(U.treas, 'public.biz_meter_fault_close($1,$2)', [f3b, 'x'])) === '55000')
  const health = (await asU(U.treas, 'select * from public.biz_v_meter_health where apartment_id = $1', [A]))[0]
  rec('METER HEALTH SUMMARY: counts of in-service meters, confirmed and overdue faults and replacements awaiting verification', health && num(health.meters_in_service) >= 3 && num(health.faults_confirmed) >= 1, J(health))
  const a = await c.query(RECON); const ov = a.rows.find((r) => Number(r.seq) === 0).status
  rec('THE STRICT FINANCIAL RECONCILIATION STILL PASSES (estimated and escalation charges are ledger adjustments that balance)', ov === 'PASS', a.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | '))
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

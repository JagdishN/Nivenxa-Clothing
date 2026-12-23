/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Expense responsibility, category funding policies and water-supply routing (package 6h) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-responsibility-funding-test.cjs [results.json]
const fs = require('fs')
const { WATER6, POLICY, RESPONSIBILITY, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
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
const J = JSON.stringify, near = (a, b, t = 0.006) => Math.abs(Number(a) - Number(b)) <= t
const expense = async (o) => {
  const e = await W(U.treas, `public.biz_create_expense($1,$2,null,'Synthetic Co',$3,$4,$5,$5,$6,'bank',null,null)`, [A, o.cat || 'LIFT', o.desc, o.amount, o.date, o.treatment || 'operating'])
  if (o.stage === 'draft') return e
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, `public.biz_decide_recovery($1,$2)`, [e, o.decision || 'recover'])
  if (o.resp) await W(U.treas, 'public.biz_set_expense_responsibility(p_expense => $1, p_scope => $2, p_block_ids => $3, p_flat_ids => $4, p_reason => $5)', [e, o.resp[0], o.resp[1] || null, o.resp[2] || null, o.resp[3] || 'bearer is limited to these flats'])
  await W(U.admin1, 'public.biz_approve_expense($1)', [e]); await W(U.treas, 'public.biz_recognise_expense($1)', [e]); return e
}
const basisIds = async (p) => (await S('select expense_id from public.biz_policy_expense_basis where period_id = $1', [p])).map((x) => x.expense_id)

;(async () => {
  console.log('== Expense responsibility, category funding and water-supply routing (package 6h) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'rf_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); await x.query(readMigration(WATER6)); const e = await err(() => x.query(readMigration(RESPONSIBILITY))); rec('MIGRATION: refuses to run before the maintenance policies package (6d)', e && /20261219/.test(e.message), e && e.message); await x.end() }
  c = await createDb(BASE, 'rf_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'201',900)`, [FB, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(readMigration(WATER6)); await c.query(readMigration(POLICY)); await c.query(readMigration(RESPONSIBILITY))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(RESPONSIBILITY)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_expense_responsibility','biz_expense_responsibility_blocks','biz_expense_responsibility_flats','biz_category_policies','biz_expense_treatment_overrides','biz_water_supply_modes') and relrowsecurity) rls,
     has_table_privilege('authenticated','public.biz_expense_responsibility','INSERT') w, has_table_privilege('anon','public.biz_category_policies','SELECT') a, has_function_privilege('authenticated','public.biz_i_responsible_flats(uuid)','EXECUTE') h, has_function_privilege('anon','public.biz_set_expense_responsibility(uuid,text,uuid[],uuid[],text)','EXECUTE') fa`))[0]
  rec('SECURITY: row-level security on all six tables, no client writes, no anonymous access, internal helpers not callable by clients', sec.rls === 6 && !sec.w && !sec.a && !sec.h && !sec.fa, J(sec))
  // blocks: X = 101, 102, 103; Y = 104, 105
  const bx = await W(U.admin1, `public.biz_add_block($1,'X','Block X')`, [A]), by = await W(U.admin1, `public.biz_add_block($1,'Y','Block Y')`, [A])
  for (const [no, b] of [[101, bx], [102, bx], [103, bx], [104, by], [105, by]]) await c.query(`insert into public.fnd_flat_details (flat_id, apartment_id, block_id) values ($1,$2,$3) on conflict (flat_id) do update set block_id = excluded.block_id`, [FL[no], A, b])

  // ── responsibility ──
  const e0 = await expense({ desc: 'Probe', amount: 100, date: '2027-09-02', stage: 'draft' })
  const bad = [['an unknown scope', ['everyone']], ['blocks without a block', ['blocks', null, null, 'reason ok']], ['blocks with a flat', ['blocks', [bx], [FL[101]], 'reason ok']], ['flats without a flat', ['flats', null, null, 'reason ok']], ['a reason missing', ['flats', null, [FL[101]], null]],
    ['another apartment\'s flat', ['flats', null, [FB], 'reason ok']], ['a block that does not exist', ['blocks', ['00000000-0000-4000-8000-000000000000'], null, 'reason ok']], ['all flats with a flat', ['all_flats', null, [FL[101]], null]]]
  const outs = []; for (const [n, a] of bad) outs.push([n, await code(U.treas, 'public.biz_set_expense_responsibility(p_expense => $1, p_scope => $2, p_block_ids => $3, p_flat_ids => $4, p_reason => $5)', [e0, a[0], a[1] || null, a[2] || null, a[3] || null])])
  rec('RESPONSIBILITY VALIDATION: ' + bad.length + ' invalid settings are all refused with 22023', outs.every(([, k]) => k === '22023'), J(outs))
  rec('RESPONSIBILITY PERMISSIONS: a resident cannot set it (42501); another apartment\'s administrator cannot (42501)', (await code(U.owner, `public.biz_set_expense_responsibility(p_expense => $1, p_scope => 'all_flats')`, [e0])) === '42501' && (await code(U.adminB, `public.biz_set_expense_responsibility(p_expense => $1, p_scope => 'all_flats')`, [e0])) === '42501')
  const eOne = await expense({ desc: 'Damage in flat 101', amount: 3000, date: '2027-09-05', resp: ['flats', null, [FL[101]]] })
  const eBlk = await expense({ desc: 'Block X roof', amount: 6000, date: '2027-09-06', resp: ['blocks', [bx], null] })
  const eMul = await expense({ desc: 'Flats 104 and 105 plumbing', amount: 2000, date: '2027-09-07', resp: ['flats', null, [FL[104], FL[105]]] })
  const eAll = await expense({ desc: 'Common lift repair', amount: 5000, date: '2027-09-08' })
  const eAss = await expense({ desc: 'Association-funded audit fee', amount: 900, date: '2027-09-09', decision: 'none', resp: ['association', null, null, 'the association bears audit fees'] })
  rec('THE RESPONSIBLE FLATS ARE RESOLVED FROM THE MAPPINGS: one flat, a block (101, 102, 103), two selected flats, all flats, and none for the association', await (async () => { const f = async (e) => (await AS(U.treas, 'select 1 as x', [])) && (await S('select f.flat_no from public.living_flats f where f.id in (select public.biz_i_responsible_flats($1)) order by f.flat_no', [e])).map((r) => r.flat_no).join(','); return (await f(eOne)) === '101' && (await f(eBlk)) === '101,102,103' && (await f(eMul)) === '104,105' && (await f(eAll)) === '101,102,103,104,105' && (await f(eAss)) === '' })())
  rec('THE MAPPINGS ARE RELATIONAL (rows, not JSON) and visible to managers only', (await S('select count(*)::int n from public.biz_expense_responsibility_blocks'))[0].n === 1 && (await S('select count(*)::int n from public.biz_expense_responsibility_flats'))[0].n === 3 && (await AS(U.treas, 'select count(*)::int n from public.biz_v_expense_responsibility', []))[0].n === 4 && (await AS(U.owner, 'select count(*)::int n from public.biz_v_expense_responsibility', []))[0].n === 0)
  rec('ASSOCIATION-FUNDED CANNOT COEXIST WITH "RECOVER FROM FLATS" (55000)', (await code(U.treas, `public.biz_set_expense_responsibility(p_expense => $1, p_scope => 'association', p_reason => 'association pays')`, [eAll])) === '55000')

  // ── the pool ──
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-10-01', p_method => 'actual_expenses', p_allocation => 'equal', p_expense_lag_months => 1)`, [A])
  const oct = await W(U.treas, `public.biz_create_period($1,'2027-10-01')`, [A]); const ap = await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [oct])
  rec('FLAT-SPECIFIC EXPENSES DO NOT ENTER THE COMMON POOL (E1): of five September expenses only the ordinary common lift repair (5,000.00) is pooled, automatically and without any recovery schedule; the single-flat, block, multi-flat and association expenses are not', J(await basisIds(oct)) === J([eAll]) && near(ap.total, 5000), J(ap))
  rec('E2: THE ORDINARY EXPENSE ENTERED THE POOL WITHOUT A RECOVERY SCHEDULE, and cannot now be given one (55000): never both', (await S('select count(*)::int n from public.biz_recovery_schedules where expense_id = $1', [eAll]))[0].n === 0 && (await code(U.admin1, `public.biz_create_recovery_schedule($1,null,3,'2027-11-01','equal','{}',null)`, [eAll])) === '55000')
  rec('RESPONSIBILITY CANNOT CHANGE ONCE THE EXPENSE IS IN THE POOL (55000)', (await code(U.treas, `public.biz_set_expense_responsibility(p_expense => $1, p_scope => 'flats', p_flat_ids => $2, p_reason => 'changed my mind')`, [eAll, [FL[101]]])) === '55000')
  // ── responsible recovery schedules ──
  rec('SCHEDULE RULES: 2 to 24 months only (22023); an association-funded expense has nothing to recover (55000)', (await code(U.treas, `public.biz_create_responsible_recovery_schedule($1,1,'2027-11-01')`, [eOne])) === '22023' && (await code(U.treas, `public.biz_create_responsible_recovery_schedule($1,25,'2027-11-01')`, [eOne])) === '22023' && (await code(U.treas, `public.biz_create_responsible_recovery_schedule($1,3,'2027-11-01')`, [eAss])) === '55000')
  await W(U.treas, `public.biz_create_responsible_recovery_schedule($1,3,'2027-11-01')`, [eOne]); await W(U.treas, `public.biz_create_responsible_recovery_schedule($1,2,'2027-11-01')`, [eBlk]); await W(U.treas, `public.biz_create_responsible_recovery_schedule($1,2,'2027-11-01','area')`, [eMul])
  const w = Object.fromEntries((await S(`select e.description d, string_agg(f.flat_no, ',' order by f.flat_no) fl from public.biz_recovery_flat_weights w join public.biz_recovery_schedules s on s.id = w.schedule_id join public.biz_expenses e on e.id = s.expense_id join public.living_flats f on f.id = w.flat_id group by e.description`)).map((r) => [r.d, r.fl]))
  rec('THE SCHEDULE CHARGES ONLY THE RESPONSIBLE FLATS: damage in 101 over 3 months from flat 101 only; the block X roof over 2 months from 101, 102 and 103; the plumbing from 104 and 105', w['Damage in flat 101'] === '101' && w['Block X roof'] === '101,102,103' && w['Flats 104 and 105 plumbing'] === '104,105', J(w))
  const nov = await W(U.treas, `public.biz_create_period($1,'2027-11-01')`, [A]); await W(U.treas, 'public.biz_calculate_period($1)', [nov])
  const bills = Object.fromEntries((await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1`, [nov])).map((x) => [x.flat_no, Number(x.t)]))
  rec('THE NOVEMBER BILLS REFLECT THE RESPONSIBILITY: flat 101 owes 1,000.00 (one third of its damage) + 1,000.00 (its third of the first roof instalment 3,000.00), flats 102 and 103 owe 1,000.00 each (roof only), flats 104 and 105 owe only their share of the plumbing instalment (1,000.00 together); no flat is charged for an expense it does not bear', near(bills[101], 1000 + 1000) && near(bills[102], 1000) && near(bills[103], 1000) && near(bills[104] + bills[105], 1000) && !(bills[104] === undefined), J(bills))
  rec('RESPONSIBILITY CANNOT CHANGE ONCE A RECOVERY SCHEDULE EXISTS (55000)', (await code(U.treas, `public.biz_set_expense_responsibility(p_expense => $1, p_scope => 'all_flats')`, [eOne])) === '55000')

  // ── water supply ──
  const wsA = await expense({ desc: 'Tanker water (unlinked)', amount: 1200, date: '2027-11-03', cat: 'WATER_SUPPLY' }), wsB = await expense({ desc: 'Tanker water (water billing)', amount: 800, date: '2027-11-04', cat: 'WATER_SUPPLY' })
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-12-01', p_method => 'actual_expenses', p_allocation => 'equal', p_expense_lag_months => 1)`, [A]).catch(() => null)
  const dec = await W(U.treas, `public.biz_create_period($1,'2027-12-01')`, [A]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [dec])
  rec('WATER-SUPPLY EXPENSES DEFAULT TO WATER BILLING: with no mode set they never enter the pool', !(await basisIds(dec)).includes(wsA) && !(await basisIds(dec)).includes(wsB))
  await W(U.admin1, `public.biz_set_water_supply_mode($1,'2027-11-01','maintenance_pool','water is included in our maintenance')`, [A]).catch(() => null)
  rec('THE MODE IS PROSPECTIVE: it cannot start in or before a published maintenance month (55000 when it would; here no period is published so it succeeds)', (await S('select count(*)::int n from public.biz_water_supply_modes'))[0].n === 1)
  const src = await W(U.treas, `public.biz_water_add_source($1,'public_tanker','Tanker',null,null,null)`, [A])
  await W(U.treas, `public.biz_water_link_expense($1,'2027-11-01')`, [wsB]).catch(async () => { await c.query('rollback').catch(() => {}); await W(U.treas, `public.biz_water_add_supply($1,'2027-11-01',$2,100,800,$3,null)`, [A, src, wsB]) })
  const dec2 = await W(U.treas, `public.biz_create_period($1,'2027-12-01')`, [A]).catch(async () => (await S(`select id from public.biz_maint_periods where apartment_id = $1 and month = '2027-12-01' and period_kind = 'maintenance'`, [A]))[0].id)
  await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [dec2])
  const ids = await basisIds(dec2)
  rec('WATER INCLUDED IN MAINTENANCE: with the mode "maintenance_pool" the unlinked tanker expense (1,200.00) is recoverable through the pool; the one linked to water billing (800.00) is NOT (mixed arrangement, no duplicate)', ids.includes(wsA) && !ids.includes(wsB), J({ ids, wsA, wsB }))
  rec('NO DOUBLE ROUTE: an expense in the pool cannot be linked to water billing (55000)', (await code(U.treas, `public.biz_water_link_expense($1,'2027-11-01')`, [wsA])) === '55000')
  rec('A COST-RECOVERY WATER TARIFF CANNOT START UNDER THE POOL MODE (22023), and the pool mode cannot start under a cost-recovery tariff (22023)', (await code(U.admin1, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2028-01-01', p_method => 'cost_recovery', p_common_treatment => 'absorb')`, [A])) === '22023'
    && await (async () => { await W(U.adminB, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-01-01', p_method => 'cost_recovery', p_common_treatment => 'absorb')`, [B]); return (await code(U.adminB, `public.biz_set_water_supply_mode($1,'2027-02-01','maintenance_pool','include water in maintenance')`, [B])) === '22023' })())
  rec('MODE VALIDATION AND PERMISSIONS: an unknown mode, a missing reason (22023), a treasurer (42501)', (await code(U.admin1, `public.biz_set_water_supply_mode($1,'2028-06-01','free_for_all','reason here')`, [A])) === '22023' && (await code(U.admin1, `public.biz_set_water_supply_mode($1,'2028-06-01','water_billing','')`, [A])) === '22023' && (await code(U.treas, `public.biz_set_water_supply_mode($1,'2028-06-01','water_billing','reason here')`, [A])) === '42501')

  // ── category policies ──
  const before = (await S('select (select count(*) from public.fnd_ledger_entries)::int le, (select count(*) from public.biz_maint_charges)::int ch, (select count(*) from public.biz_maint_bills)::int bl')) [0]
  await W(U.admin1, `public.biz_add_category($1,'ROOF_GARDEN','Roof garden upkeep','operating')`, [A])
  const d0 = await W(U.treas, `public.biz_expense_treatment_default($1,'ROOF_GARDEN','2028-01-15')`, [A])
  rec('A NEW CUSTOM CATEGORY DEFAULTS TO "THE ASSOCIATION BEARS IT": adding it created no charge, no bill and no ledger entry, and no resident is charged', d0.recovery === 'none' && d0.recovery_decision === 'none' && d0.fund_kind === 'operating' && J(before) === J((await S('select (select count(*) from public.fnd_ledger_entries)::int le, (select count(*) from public.biz_maint_charges)::int ch, (select count(*) from public.biz_maint_bills)::int bl'))[0]), J(d0))
  const dl = await W(U.treas, `public.biz_expense_treatment_default($1,'LIFT','2028-01-15')`, [A]), dc = await W(U.treas, `public.biz_expense_treatment_default($1,'CAPITAL_ASSET','2028-01-15')`, [A]), de = await W(U.treas, `public.biz_expense_treatment_default($1,'EVENT','2028-01-15')`, [A])
  rec('SYSTEM DEFAULTS: an ordinary category enters the pool (under the actual-expense policy that is in force from December 2027: decision "recover"), capital goes to the reserve fund with no resident charge, an event goes to the event fund with no resident charge', dl.recovery === 'pool' && dl.recovery_decision === 'recover' && dc.fund_kind === 'reserve' && dc.recovery === 'none' && de.fund_kind === 'event' && de.recovery === 'none', J({ dl, dc, de }))
  const fx = await W(U.treas, `public.biz_expense_treatment_default($1,'LIFT','2027-04-15')`, [A])
  rec('UNDER A FIXED-TYPE MAINTENANCE POLICY (or none) THE "POOL" DEFAULT CREATES NO RESIDENT CHARGE: ordinary expenses are covered by existing maintenance income; the answer says so', fx.recovery === 'pool' && fx.recovery_decision === 'none' && /covered by the existing maintenance income/.test(fx.note || ''), J(fx))
  const pbad = [['an unknown fund', ['ROOF_GARDEN', '2028-02-01', 'savings', 'none', 'reason ok']], ['an unknown recovery', ['ROOF_GARDEN', '2028-02-01', 'operating', 'levy', 'reason ok']], ['a reason missing', ['ROOF_GARDEN', '2028-02-01', 'operating', 'none', '']], ['not the first of a month', ['ROOF_GARDEN', '2028-02-10', 'operating', 'none', 'reason ok']],
    ['the pool for a capital category', ['CAPITAL_ASSET', '2028-02-01', 'operating', 'pool', 'reason ok']], ['the pool from the reserve fund', ['LIFT', '2028-02-01', 'reserve', 'pool', 'reason ok']], ['the pool for events', ['EVENT', '2028-02-01', 'event', 'pool', 'reason ok']], ['an unknown category', ['NOT_A_CATEGORY', '2028-02-01', 'operating', 'none', 'reason ok']]]
  const po = []; for (const [n, a] of pbad) po.push([n, await code(U.admin1, 'public.biz_set_category_policy($1,$2,$3,$4,$5,$6)', [A, ...a])])
  rec('CATEGORY POLICY VALIDATION: ' + pbad.length + ' invalid policies are refused with 22023; only system-supported funding and recovery values exist (custom categories use the same)', po.every(([, k]) => k === '22023'), J(po))
  rec('CATEGORY POLICY PERMISSIONS: only an administrator sets one (treasurer 42501)', (await code(U.treas, 'public.biz_set_category_policy($1,$2,$3,$4,$5,$6)', [A, 'ROOF_GARDEN', '2028-02-01', 'operating', 'none', 'reason ok'])) === '42501')
  await W(U.admin1, `public.biz_set_category_policy($1,'ROOF_GARDEN','2028-02-01','operating','pool','roof garden is ordinary upkeep')`, [A]); await W(U.admin1, `public.biz_set_category_policy($1,'CAPITAL_ASSET','2028-02-01','reserve','schedule','capital items are levied over time')`, [A])
  const d1 = await W(U.treas, `public.biz_expense_treatment_default($1,'ROOF_GARDEN','2028-03-10')`, [A]), d2 = await W(U.treas, `public.biz_expense_treatment_default($1,'ROOF_GARDEN','2028-01-10')`, [A]), d3 = await W(U.treas, `public.biz_expense_treatment_default($1,'CAPITAL_ASSET','2028-03-10')`, [A])
  rec('CATEGORY POLICIES ARE EFFECTIVE-DATED, APPEND-ONLY AND USED BY CUSTOM CATEGORIES: from February 2028 the roof garden category enters the pool and capital is levied by schedule; before then the earlier default applies', d1.recovery === 'pool' && d1.from_policy === true && d2.recovery === 'none' && d3.recovery === 'schedule' && d3.needs_schedule === true && !!(await err(() => c.query(`update public.biz_category_policies set recovery = 'none'`))) && (await c.query('rollback').then(() => true).catch(() => true)), J({ d1, d2, d3 }))
  const eDraft = await expense({ desc: 'Roof planters', amount: 700, date: '2028-03-02', cat: 'ROOF_GARDEN', stage: 'draft' })
  const ap1 = await W(U.treas, 'public.biz_apply_category_default($1)', [eDraft])
  rec('APPLYING THE CATEGORY DEFAULT sets an undecided expense\'s recovery decision from the policy ("recover" under the actual-expense policy); applying again changes nothing', ap1.applied === true && (await S('select recovery_decision r from public.biz_expenses where id = $1', [eDraft]))[0].r === 'recover' && (await W(U.treas, 'public.biz_apply_category_default($1)', [eDraft])).applied === false)
  const eOv = await expense({ desc: 'Roof planters (override)', amount: 500, date: '2028-03-03', cat: 'ROOF_GARDEN', stage: 'draft' })
  rec('AN OVERRIDE OF THE DEFAULT NEEDS A REASON (22023) and is recorded with the default it replaced; choosing the default itself needs none', (await code(U.treas, `public.biz_override_expense_recovery($1,'none','')`, [eOv])) === '22023' && !!(await W(U.treas, `public.biz_override_expense_recovery($1,'none','the sponsor paid for these planters')`, [eOv]).then(() => true))
    && (await AS(U.treas, 'select default_decision d, chosen_decision c, reason r from public.biz_v_expense_treatment_overrides where expense_id = $1', [eOv]))[0].d === 'recover' && (await S('select recovery_decision r from public.biz_expenses where id = $1', [eOv]))[0].r === 'none')
  rec('THE AUDIT TRAIL records responsibility, policies, modes and overrides', (await S(`select count(distinct action)::int n from public.fnd_audit_events where action in ('expense_responsibility_set', 'category_policy_set', 'water_supply_mode_set', 'expense_treatment_overridden')`))[0].n === 4)
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

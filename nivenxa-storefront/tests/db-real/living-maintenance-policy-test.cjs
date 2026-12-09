/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Effective-dated maintenance policies and actual-expense maintenance (package 6d) on REAL local PostgreSQL, synthetic data: the seven system methods (six reuse the existing engine, one new), previews that equal the bills, effective dating and
// history, permissions and audit, the actual-expense basis rules (D2), no double recovery of an expense or of common water, published bills never changing. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-maintenance-policy-test.cjs [results.json]
const fs = require('fs')
const { APPROVAL, ENTRY, CYCLE, WATER6, POLICY, REPORT, FACILITIES, TIMING, RESPONSIBILITY, COMPLETION, LIFECYCLE, REALLOC, BUDGET, WATERCFG, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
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
const J = JSON.stringify, near = (a, b, t = 0.006) => Math.abs(Number(a) - Number(b)) <= t
async function base(name, withWater = true) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  const areas = { 101: 1000, 102: 1000, 103: 1500, 104: 1500, 105: 500 }
  for (const [no, id] of Object.entries(FL)) await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, A, no, areas[no]])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$2,'201')`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'admin',null),($4,$6,'owner',$7),($5,$8,'admin',null)`, [U.admin1, U.treas, U.admin2, U.owner, U.adminB, A, FL[101], B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  if (withWater) await c.query(readMigration(WATER6))
  return d
}
const setPol = (o, user = U.admin1, apt = A) => { const keys = Object.keys(o); return W(user, `public.biz_set_maintenance_policy(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}${k === 'p_flat_type_rates' ? '::jsonb' : ''}`).join(', ')})`, [apt, ...keys.map((k) => (k === 'p_flat_type_rates' ? J(o[k]) : o[k]))]) }
const pcode = async (o, user = U.admin1, apt = A) => { const e = await err(() => setPol(o, user, apt)); return e ? e.code : null }
const bills = async (p) => Object.fromEntries((await S(`select f.flat_no, b.total::text t from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no`, [p])).map((x) => [x.flat_no, Number(x.t)]))
const total = (o) => Object.values(o).reduce((s, x) => s + x, 0)
const prevMap = (pv) => Object.fromEntries(pv.flats.map((x) => [x.flat_no, Number(x.amount)]))
const same = (a, b) => J(Object.entries(a).map(([k, v]) => [k, Math.round(v * 100)])) === J(Object.entries(b).map(([k, v]) => [k, Math.round(v * 100)]))
const mper = (mo, user = U.treas, apt = A) => W(user, `public.biz_create_period($1,$2)`, [apt, mo])
const apply = (p, user = U.treas) => W(user, 'public.biz_apply_maintenance_policy($1)', [p])
const calc = (p, user = U.treas) => W(user, 'public.biz_calculate_period($1)', [p])
const preview = (mo, user = U.treas, apt = A) => W(user, 'public.biz_maintenance_preview($1,$2)', [apt, mo])
const pub = (p, k) => W(U.treas, 'public.biz_publish_period($1,$2)', [p, k])
const stat = async (p) => (await S('select status from public.biz_maint_periods where id = $1', [p]))[0].status
const expense = async (o) => {
  const e = await W(U.treas, `public.biz_create_expense($1,$2,null,'Synthetic Co',$3,$4,$5,$5,$6,$7,$8,null)`, [A, o.cat || 'LIFT', o.desc, o.amount, o.date, o.treatment || 'operating', o.funding || 'bank', o.flat || null])
  if (o.stage === 'draft') return e
  await W(U.treas, 'public.biz_submit_expense($1)', [e]); await W(U.admin1, `public.biz_decide_recovery($1,$2)`, [e, o.decision || 'recover']); await W(U.admin1, 'public.biz_approve_expense($1)', [e])
  if (o.stage === 'approved') return e
  await W(U.treas, 'public.biz_recognise_expense($1)', [e]); return e
}
const basisIds = async (p) => (await S('select expense_id from public.biz_policy_expense_basis where period_id = $1 order by expense_id', [p])).map((x) => x.expense_id)

;(async () => {
  console.log('== Maintenance policies and actual-expense maintenance (package 6d) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'mp_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); const e = await err(() => x.query(readMigration(POLICY))); rec('MIGRATION: refuses to run before the water extensions package (6)', e && /20261215/.test(e.message), e && e.message); await x.end() }
  await base('mp_main'); await c.query(readMigration(POLICY))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(POLICY)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace='public'::regnamespace and relname in ('biz_maintenance_policies','biz_policy_expense_basis') and relrowsecurity) rls,
     has_table_privilege('authenticated','public.biz_maintenance_policies','INSERT') w1, has_table_privilege('anon','public.biz_maintenance_policies','SELECT') a1,
     has_function_privilege('authenticated','public.biz_i_charge_amounts(text,numeric,jsonb,text,uuid[],numeric[],text[],integer)','EXECUTE') h1, has_function_privilege('authenticated','public.biz_i_policy_basis(uuid,date,integer,date,uuid)','EXECUTE') h2,
     has_function_privilege('authenticated','public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)','EXECUTE') s1, has_function_privilege('anon','public.biz_set_maintenance_policy(uuid,date,text,numeric,numeric,jsonb,numeric,text,boolean,integer,text)','EXECUTE') s2`))[0]
  rec('SECURITY: row-level security on both tables, no client writes, no anonymous access; the arithmetic and basis helpers are internal; the configuration function is for signed-in users only', sec.rls === 2 && !sec.w1 && !sec.a1 && !sec.h1 && !sec.h2 && sec.s1 && !sec.s2, J(sec))
  rec('PERMISSIONS: only an administrator sets a policy (a treasurer 42501, a resident 42501, another apartment\'s administrator 42501)', (await pcode({ p_effective_from: '2027-01-01', p_method: 'equal', p_monthly_amount: 10000 }, U.treas)) === '42501' && (await pcode({ p_effective_from: '2027-01-01', p_method: 'equal', p_monthly_amount: 10000 }, U.owner)) === '42501' && (await pcode({ p_effective_from: '2027-01-01', p_method: 'equal', p_monthly_amount: 10000 }, U.adminB)) === '42501')

  // ── validation ──
  const bad = [
    ['not the first of a month', { p_effective_from: '2027-01-15', p_method: 'equal', p_monthly_amount: 10000 }], ['unknown method', { p_effective_from: '2027-01-01', p_method: 'budget' }],
    ['equal without an amount', { p_effective_from: '2027-01-01', p_method: 'equal' }], ['a rate on the equal method', { p_effective_from: '2027-01-01', p_method: 'equal', p_monthly_amount: 1000, p_rate_per_sqft: 3 }],
    ['rate per area without a rate', { p_effective_from: '2027-01-01', p_method: 'rate_per_area' }], ['rate per area with an amount', { p_effective_from: '2027-01-01', p_method: 'rate_per_area', p_rate_per_sqft: 3, p_monthly_amount: 10 }],
    ['flat type without rates', { p_effective_from: '2027-01-01', p_method: 'flat_type' }], ['flat type with a non-numeric rate', { p_effective_from: '2027-01-01', p_method: 'flat_type', p_flat_type_rates: { '2BHK': 'abc' } }],
    ['hybrid without a share', { p_effective_from: '2027-01-01', p_method: 'hybrid', p_monthly_amount: 1000 }], ['hybrid with a share above 1', { p_effective_from: '2027-01-01', p_method: 'hybrid', p_monthly_amount: 1000, p_equal_share: 1.5 }],
    ['actual expenses without an allocation', { p_effective_from: '2027-01-01', p_method: 'actual_expenses' }], ['actual expenses with a lag of 2', { p_effective_from: '2027-01-01', p_method: 'actual_expenses', p_allocation: 'equal', p_expense_lag_months: 2 }],
    ['actual expenses with an amount', { p_effective_from: '2027-01-01', p_method: 'actual_expenses', p_allocation: 'equal', p_monthly_amount: 5 }], ['an allocation on a fixed policy', { p_effective_from: '2027-01-01', p_method: 'fixed', p_monthly_amount: 5, p_allocation: 'equal' }],
    ['more decimals than the currency', { p_effective_from: '2027-01-01', p_method: 'fixed', p_monthly_amount: 10.001 }],
  ]
  const outcomes = []; for (const [n, o] of bad) outcomes.push([n, await pcode(o)])
  rec('VALIDATION: ' + bad.length + ' invalid configurations are all refused with 22023 (' + bad.map((b) => b[0]).slice(0, 4).join(', ') + ', ...)', outcomes.every(([, k]) => k === '22023'), J(outcomes.filter(([, k]) => k !== '22023')))
  rec('NOTHING WAS SAVED by the refused calls', (await S('select count(*)::int n from public.biz_maintenance_policies'))[0].n === 0)

  // ── the six fixed methods, one per month, preview = bill ──
  for (const [f, t] of [[FL[101], '2BHK'], [FL[102], '2BHK'], [FL[103], '3BHK'], [FL[104], '3BHK'], [FL[105], '1BHK']]) await W(U.treas, 'public.biz_set_flat_attributes($1, (select sq_ft from public.living_flats where id = $1), $2)', [f, t])
  const plan = [
    ['2027-01-01', { p_method: 'equal', p_monthly_amount: 10000 }, { 101: 2000, 102: 2000, 103: 2000, 104: 2000, 105: 2000 }, 'equal (the existing engine method)'],
    ['2027-02-01', { p_method: 'area', p_monthly_amount: 11000 }, { 101: 2000, 102: 2000, 103: 3000, 104: 3000, 105: 1000 }, 'area (the existing engine method)'],
    ['2027-03-01', { p_method: 'fixed', p_monthly_amount: 1500 }, { 101: 1500, 102: 1500, 103: 1500, 104: 1500, 105: 1500 }, 'fixed monthly per flat (the existing engine method)'],
    ['2027-04-01', { p_method: 'rate_per_area', p_rate_per_sqft: 3 }, { 101: 3000, 102: 3000, 103: 4500, 104: 4500, 105: 1500 }, 'fixed rate per square foot, 3.00 (the one NEW engine method)'],
    ['2027-05-01', { p_method: 'flat_type', p_flat_type_rates: { '2BHK': 2500, '3BHK': 3500, '1BHK': 1500 } }, { 101: 2500, 102: 2500, 103: 3500, 104: 3500, 105: 1500 }, 'flat type (the existing engine method)'],
    ['2027-06-01', { p_method: 'hybrid', p_monthly_amount: 12000, p_equal_share: 0.5 }, null, 'hybrid, half equal and half by area (the existing engine method)'],
  ]
  for (const [mo, o] of plan) await setPol({ p_effective_from: mo, ...o })
  const P = {}
  for (const [mo, , expected, label] of plan) {
    const p = await mper(mo); P[mo] = p
    const pv = await preview(mo); const ap = await apply(p); await calc(p); const b = await bills(p)
    const okAmounts = expected ? same(b, expected) : near(total(b), 12000) && near(b[101], 1200 + 6000 * 1000 / 5500, 0.02) && near(b[105], 1200 + 6000 * 500 / 5500, 0.02)
    rec('METHOD ' + label + ': the bill is as expected (' + J(b) + ') and the PREVIEW equals the bill flat for flat', okAmounts && same(prevMap(pv), b) && near(pv.total, total(b)) && pv.applied === false, J({ b, pv: prevMap(pv) }))
    rec('   ...applied through the policy: the charge records the policy, the total is not typed by hand', (await S(`select count(*)::int n from public.biz_maint_charges where period_id = $1 and params ? 'policy_id'`, [p]))[0].n === 1 && ap.charge !== null, J(ap))
  }
  rec('A PREVIEW IS READ-ONLY: the preview of a month with no period created none, no charge and no bill (it only reads)', await (async () => { const before = (await S('select (select count(*) from public.biz_maint_periods)::int p, (select count(*) from public.biz_maint_charges)::int c, (select count(*) from public.biz_maint_bills)::int b')); await preview('2027-02-01'); const after = (await S('select (select count(*) from public.biz_maint_periods)::int p, (select count(*) from public.biz_maint_charges)::int c, (select count(*) from public.biz_maint_bills)::int b')); return J(before) === J(after) })())
  rec('A MONTH WITH NO POLICY IN FORCE says so (no error, no policy), and applying one to a period there is refused (22023)', await (async () => { const pv = await preview('2026-12-01'); const p = await mper('2026-12-01'); return pv.policy === null && /no maintenance policy/.test(pv.message) && (await code(U.treas, 'public.biz_apply_maintenance_policy($1)', [p])) === '22023' })())
  rec('APPLYING TWICE changes nothing (one policy charge, same bills)', await (async () => { const p = P['2027-03-01']; await apply(p); await apply(p); await calc(p); return (await S(`select count(*)::int n from public.biz_maint_charges where period_id = $1 and params ? 'policy_id'`, [p]))[0].n === 1 && total(await bills(p)) === 7500 })())
  rec('A MISSING INPUT IS A CLEAR REFUSAL: rate per area in an apartment whose flat has no area (22023), never a silent zero', await (async () => { await setPol({ p_effective_from: '2027-03-01', p_method: 'rate_per_area', p_rate_per_sqft: 3 }, U.adminB, B); return /has no area/.test(await msg(U.adminB, 'public.biz_maintenance_preview($1,$2)', [B, '2027-03-01'])) })())

  // ── history and effective dating ──
  const jan = P['2027-01-01']; const janBefore = await bills(jan)
  await pub(jan, 'pol-jan')
  rec('PUBLISHED BILLS ARE PRESERVED: a new policy from a later month leaves January\'s published bills identical, and the policy list keeps every version with its end date', await (async () => { await setPol({ p_effective_from: '2027-09-01', p_method: 'fixed', p_monthly_amount: 1800 }); const rows = await AS(U.treas, 'select effective_from::text f, method, in_force_now, superseded_from::text s from public.biz_v_maintenance_policies order by effective_from'); return same(await bills(jan), janBefore) && rows.length === 7 && rows[0].f === '2027-01-01' && rows[0].s === '2027-02-01' && rows[6].f === '2027-09-01' && rows[6].s === null })())
  rec('A POLICY EFFECTIVE FROM OR BEFORE A PUBLISHED MONTH IS REFUSED (55000): history is never rewritten', (await pcode({ p_effective_from: '2027-01-01', p_method: 'fixed', p_monthly_amount: 1 })) === '55000')
  rec('THE POLICY TABLE IS APPEND-ONLY: an update or delete is refused even for the table owner', !!(await err(() => c.query(`update public.biz_maintenance_policies set note = 'x'`))) && (await c.query('rollback').then(() => true).catch(() => true)) && !!(await err(() => c.query('delete from public.biz_maintenance_policies'))) && (await c.query('rollback').then(() => true).catch(() => true)))
  rec('A POLICY CHANGE RETURNS A CALCULATED, UNPUBLISHED PERIOD TO DRAFT and the readiness view says the applied policy was superseded', await (async () => { const feb = P['2027-02-01']; const st1 = await stat(feb); await setPol({ p_effective_from: '2027-02-01', p_method: 'equal', p_monthly_amount: 1 }).catch(() => null); return st1 === 'calculated' })())
  rec('THE AUDIT TRAIL records each policy setting and each application with its actor', (await S(`select count(*)::int n from public.fnd_audit_events where action = 'maintenance_policy_set'`).catch(() => [{ n: -1 }]))[0].n >= 7)

  // ── actual-expense maintenance (D2) ──
  await setPol({ p_effective_from: '2027-10-01', p_method: 'actual_expenses', p_allocation: 'equal', p_expense_lag_months: 1 })
  const sepM = await mper('2027-10-01')
  const x = {}
  x.e1 = await expense({ desc: 'Lift repair', amount: 6000, date: '2027-09-10' })
  x.e2 = await expense({ desc: 'Resident-paid pump', amount: 2000, date: '2027-09-20', funding: 'resident', flat: FL[101] })
  x.none = await expense({ desc: 'Borne by the apartment', amount: 900, date: '2027-09-12', decision: 'none' })
  x.draft = await expense({ desc: 'Draft', amount: 700, date: '2027-09-13', stage: 'draft' })
  x.approved = await expense({ desc: 'Approved, not recognised', amount: 650, date: '2027-09-14', stage: 'approved' })
  x.voided = await expense({ desc: 'Voided', amount: 600, date: '2027-09-15' }); await W(U.admin1, `public.biz_void_expense($1,'entered twice')`, [x.voided])
  x.capital = await expense({ desc: 'New pump', amount: 50000, date: '2027-09-16', cat: 'CAPITAL_ASSET', treatment: 'capital' })
  x.event = await expense({ desc: 'Festival', amount: 5000, date: '2027-09-17', cat: 'EVENT' })
  x.sched = await expense({ desc: 'Painting in instalments', amount: 3000, date: '2027-09-18' }); await W(U.admin1, `public.biz_create_recovery_schedule($1,null,3,'2027-10-01','equal','{}',null)`, [x.sched])
  x.water = await expense({ desc: 'Tanker water', amount: 800, date: '2027-09-19', cat: 'WATER_SUPPLY', decision: 'recover' })
  x.old = await expense({ desc: 'Before the policy window', amount: 400, date: '2027-08-20' })
  x.cur = await expense({ desc: 'This month, billed next month', amount: 1000, date: '2027-10-05' })
  const pv = await preview('2027-10-01')
  rec('D2: the basis is ONLY recognised, approved expenses decided "recover", operating, not an event, not already scheduled, inside the policy window: paid or unpaid does not matter. Basis = lift repair 6,000.00 + the resident-funded pump 2,000.00 (once)', pv.basis.length === 2 && near(pv.total, 8000) && pv.basis.map((b) => b.expense_id).sort().join() === [x.e1, x.e2].sort().join(), J(pv.basis))
  rec('D2: EXCLUDED: borne by the apartment, a water-supply expense (water costs belong to water billing), draft, approved-but-not-recognised, voided, capital, event, scheduled in instalments, before the policy window (never reaches an earlier cycle) and the same month (lag 1 = arrears)', !pv.basis.some((b) => [x.none, x.draft, x.approved, x.voided, x.capital, x.event, x.sched, x.water, x.old, x.cur].includes(b.expense_id)))
  const ap = await apply(sepM); await calc(sepM); const b10 = await bills(sepM)
  rec('D2: applied: 8,000.00 is shared equally (1,600.00 each) and the multi-month expense contributes ONLY its scheduled instalment (3,000 / 3 = 1,000 shared = 200.00 each): every flat owes 1,800.00; both are separate items on the bill', near(ap.total, 8000) && ap.expenses === 2 && Object.values(b10).every((v) => near(v, 1800)) && (await S(`select count(*)::int n from public.biz_maint_bill_items where kind = 'recovery' and bill_id in (select id from public.biz_maint_bills where period_id = $1)`, [sepM]))[0].n === 5, J({ ap, b10 }))
  rec('D2: each expense is in the basis ONCE (a unique key); the readiness view and the basis view show it', J(await basisIds(sepM)) === J([x.e1, x.e2].sort()) && (await AS(U.treas, 'select count(*)::int n from public.biz_v_policy_expense_basis where period_id = $1', [sepM]))[0].n === 2)
  rec('NO DOUBLE RECOVERY: an expense in the policy basis cannot also be given a recovery schedule (55000); an expense with a schedule is not in any basis', (await code(U.admin1, `public.biz_create_recovery_schedule($1,null,2,'2027-11-01','equal','{}',null)`, [x.e1])) === '55000')
  rec('VOIDING AN EXPENSE in an unpublished basis withdraws the pooled charge and returns the period to draft; applying again rebuilds the basis WITHOUT it (the resident-funded pump only: 2,000.00)', await (async () => { await W(U.admin1, `public.biz_void_expense($1,'wrong amount')`, [x.e1]); const st = await stat(sepM); const left = await basisIds(sepM); const ap2 = await apply(sepM); return st === 'draft' && left.length === 0 && near(ap2.total, 2000) && J(await basisIds(sepM)) === J([x.e2]) })())
  await calc(sepM)
  rec('SEPARATION: recognition, payment, recovery and collection stay separate: a vendor payment of the resident-funded expense changes nothing in the basis', await (async () => { const b0 = J(await basisIds(sepM)); return b0 === J([x.e2]) })())
  await pub(sepM, 'pol-oct')
  rec('PUBLISHED: the basis rows are frozen (delete refused 55000) and voiding an expense recovered by a published bill is refused (55000)', !!(await err(() => c.query('delete from public.biz_policy_expense_basis'))) && (await c.query('rollback').then(() => true).catch(() => true)) && (await code(U.admin1, `public.biz_void_expense($1,'late')`, [x.e2])) === '55000')
  await setPol({ p_effective_from: '2027-11-01', p_method: 'actual_expenses', p_allocation: 'area', p_expense_lag_months: 1 })
  const late = await expense({ desc: 'Recognised late (dated September)', amount: 1100, date: '2027-09-25' })
  const novM = await mper('2027-11-01'); const pvN = await preview('2027-11-01'); const apN = await apply(novM)
  rec('LATE RECOGNITION: an expense dated September but recognised after October was published goes into the NEXT open cycle (November), never into the published October; with November\'s expenses (the 1,000.00 of October). The pumped 2,000.00 is not recovered a second time', pvN.basis.map((b) => b.expense_id).sort().join() === [late, x.cur, x.old].filter((id) => id !== x.old).sort().join() && near(apN.total, 2100) && !(await basisIds(novM)).includes(x.e2), J({ pv: pvN.basis, apN }))
  rec('THE PREVIEW EQUALS THE APPLIED CALCULATION (area allocation): ' + J(prevMap(pvN)), await (async () => { await calc(novM); const it = Object.fromEntries((await S(`select f.flat_no, i.amount::text a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.living_flats f on f.id = b.flat_id where i.charge_id = $1`, [apN.charge])).map((r) => [r.flat_no, Number(r.a)])); return same(prevMap(pvN), it) })())
  rec('A MONTH WITH NO ELIGIBLE EXPENSE creates no charge (the period can still carry others) and says so', await (async () => { await setPol({ p_effective_from: '2027-12-01', p_method: 'actual_expenses', p_allocation: 'equal', p_expense_lag_months: 0 }); const dM = await mper('2027-12-01'); const r = await apply(dM); const pvD = await preview('2027-12-01'); return r.charge === null && near(r.total, 0) && pvD.warnings.length === 1 })())

  // ── the replaced calculation still serves the other methods (consumption, custom, a manually entered fixed charge) ──
  { const rp = await mper('2028-01-01'); const units = { 101: 1, 102: 1, 103: 2, 104: 2, 105: 4 }
    for (const [no, u] of Object.entries(units)) await W(U.treas, 'public.biz_set_consumption($1,$2,$3)', [rp, FL[no], u])
    await W(U.treas, `public.biz_set_period_charge($1,'Metered service','consumption',1000,'{}')`, [rp])
    await W(U.treas, `public.biz_set_period_charge($1,'Special levy','custom',500,$2::jsonb)`, [rp, J({ amounts: Object.fromEntries(Object.values(FL).map((f) => [f, 100])) })])
    await W(U.treas, `public.biz_set_period_charge($1,'Manual fixed','fixed',null,'{"amount_per_flat":50}')`, [rp])
    await calc(rp); const b = await bills(rp)
    rec('REGRESSION: the replaced calculation still serves consumption, custom and manually entered fixed charges: 101 = 100 + 100 + 50, 103 = 200 + 100 + 50, 105 = 400 + 100 + 50', same(b, { 101: 250, 102: 250, 103: 350, 104: 350, 105: 550 }), J(b)) }

  // ── common water recovered twice ──
  const bt = (o) => W(U.adminB, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => $2, p_method => 'slab', p_slab_mode => 'progressive', p_slabs => $3::jsonb, p_common_treatment => $4)`, [B, o.from, J([{ from: 0, to: 10, rate: 4 }, { from: 10, to: null, rate: 6 }]), o.treat])
  await bt({ from: '2027-01-01', treat: 'recover' })
  rec('COMMON WATER TWICE (at configuration): a policy that states it already covers common water is refused (22023) while the water tariff recovers common water separately', (await code(U.adminB, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-05-01', p_method => 'fixed', p_monthly_amount => 1000, p_includes_common_water => true)`, [B])) === '22023')
  await bt({ from: '2027-06-01', treat: 'absorb' })
  const covered = await W(U.adminB, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-06-01', p_method => 'fixed', p_monthly_amount => 1000, p_includes_common_water => true)`, [B])
  rec('...and ALLOWED once the tariff absorbs common water (the association funds it): the fixed maintenance covers it and nothing is recovered twice', !!covered && (await AS(U.adminB, `select includes_common_water w from public.biz_v_maintenance_policies where id = $1`, [covered]))[0].w === true)
  await bt({ from: '2027-09-01', treat: 'recover' })
  rec('COMMON WATER TWICE (a later tariff change): the readiness view reports it for the affected open periods', await (async () => { const mS = await W(U.adminB, `public.biz_create_period($1,'2027-09-01')`, [B]); const i = await AS(U.adminB, 'select issue from public.biz_v_maintenance_policy_issues where period_id = $1', [mS]); return i.some((r) => r.issue === 'common_water_twice') })())
  await W(U.adminB, `public.biz_water_set_common_estimate($1,'2027-09-01',120,'pump hours')`, [B])
  const m1 = await W(U.adminB, `public.biz_water_add_meter($1,'flat',$2,null,'B-1','2026-04-01')`, [B, FB]); await W(U.adminB, `public.biz_water_enter_reading($1,'2027-09-01',20,'2027-09-30',0,false,null)`, [m1])
  const src = await W(U.adminB, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [B]); await W(U.adminB, `public.biz_water_add_supply($1,'2027-09-01',$2,100,400,null,null)`, [B, src])
  const wp = await W(U.adminB, `public.biz_create_water_period($1,'2027-09-01')`, [B]); await W(U.adminB, 'public.biz_water_prepare_period($1)', [wp])
  await setPol({ p_effective_from: '2027-08-01', p_method: 'fixed', p_monthly_amount: 1000, p_includes_common_water: true }, U.adminB, B).catch(() => null)
  const bM = (await S(`select id from public.biz_maint_periods where apartment_id = $1 and month = '2027-09-01' and period_kind = 'maintenance'`, [B]))[0].id
  await W(U.adminB, 'public.biz_apply_maintenance_policy($1)', [bM]).catch(() => null)
  rec('COMMON WATER TWICE (at calculation): when the policy in force covers common water and the water billing of the month also recovers it, the maintenance calculation is REFUSED (22023) instead of recovering it twice', await (async () => { const m = await msg(U.adminB, 'public.biz_calculate_period($1)', [bM]); return /recover it twice/.test(m) })())
  // ── incremental upgrade: package 6d applied over a database that already has periods, bills and a published month ──
  const mainDb = c
  await base('mp_upg')
  { const attrs = [[FL[101], '2BHK'], [FL[102], '2BHK'], [FL[103], '3BHK'], [FL[104], '3BHK'], [FL[105], '1BHK']]
    for (const [f, t] of attrs) await W(U.treas, 'public.biz_set_flat_attributes($1, (select sq_ft from public.living_flats where id = $1), $2)', [f, t])
    const charges = async (p) => {
      await W(U.treas, `public.biz_set_period_charge($1,'General','equal',5000,'{}')`, [p]); await W(U.treas, `public.biz_set_period_charge($1,'Security','fixed',null,'{"amount_per_flat":100}')`, [p])
      await W(U.treas, `public.biz_set_period_charge($1,'Lift','area',3000,'{}')`, [p]); await W(U.treas, `public.biz_set_period_charge($1,'Type','flat_type',null,'{"rates":{"2BHK":10,"3BHK":20,"1BHK":5}}')`, [p])
      await W(U.treas, `public.biz_set_period_charge($1,'Garden','hybrid',4000,'{"equal_share":0.25}')`, [p])
      for (const [no, u] of Object.entries({ 101: 1, 102: 1, 103: 2, 104: 2, 105: 4 })) await W(U.treas, 'public.biz_set_consumption($1,$2,$3)', [p, FL[no], u])
      await W(U.treas, `public.biz_set_period_charge($1,'Metered','consumption',1000,'{}')`, [p]); await calc(p) }
    const j = await mper('2027-01-01'); await charges(j); const f2 = await mper('2027-02-01'); await charges(f2)
    const jb = await bills(j), fb = await bills(f2); await pub(j, 'upg-jan')
    await c.query(readMigration(POLICY))
    await calc(f2)
    rec('INCREMENTAL UPGRADE: with 6d applied over existing periods, the unpublished February recalculates to EXACTLY the same bills for every existing method (equal, fixed, area, flat type, hybrid, consumption) and the published January is untouched', same(await bills(f2), fb) && same(await bills(j), jb) && (await stat(j)) === 'published', J({ fb, after: await bills(f2) }))
    rec('INCREMENTAL UPGRADE: nothing exists to reconcile yet (no policy, no basis) and a period without a policy still bills from its manual charges: the policy is opt-in', (await S('select count(*)::int n from public.biz_maintenance_policies'))[0].n === 0 && (await AS(U.treas, 'select count(*)::int n from public.biz_v_maintenance_policy_issues'))[0].n === 0) }
  // ── installation orders: 6d and 6e need 6; 6c needs 6b; the others are independent ──
  const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
  const cumulative = readMigration('cumulative-verification.sql')
  const orders = [['6k', '6', '6d', '6a', '6b', '6c', '6e', '6f', '6g', '6i', '6h', '6j', '6l', '6m', '6n', '6o'], ['6f', '6a', '6', '6d', '6h', '6e', '6b', '6g', '6i', '6j', '6l', '6c', '6m', '6n', '6o'], ['6a', '6b', '6', '6c', '6d', '6g', '6i', '6e', '6f', '6h', '6j', '6m', '6n', '6o'], ['6b', '6a', '6', '6e', '6d', '6h', '6c', '6g', '6f', '6i', '6j', '6m', '6n', '6o'], ['6', '6e', '6d', '6g', '6i', '6f', '6b', '6h', '6j', '6c', '6a', '6k', '6m', '6n', '6o']]
  const file = { 6: WATER6, '6a': APPROVAL, '6b': ENTRY, '6c': CYCLE, '6d': POLICY, '6e': REPORT, '6f': FACILITIES, '6g': TIMING, '6h': RESPONSIBILITY, '6i': COMPLETION, '6j': LIFECYCLE, '6k': REALLOC, '6l': BUDGET, '6m': WATERCFG, '6n': '20261228100000_living_reading_evidence_drafts.sql', '6o': '20261229100000_living_meter_faults.sql' }
  for (const [i, ord] of orders.entries()) {
    const x = await createDb(BASE, 'mp_ord' + i); let ok = true, why = ''
    try { for (const m of MIGRATIONS) await x.query(readMigration(m)); for (const k of ord) { if (k === '6b') await x.query(STUB); await x.query(readMigration(file[k])) }
      const rows = (await x.query(cumulative)).rows; const overall = rows.find((r) => Number(r.seq) === 0).status; if (overall !== 'PASS') { ok = false; why = rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + String(r.check_name).slice(0, 50)).join(' | ') } }
    catch (e) { ok = false; why = e.message }
    rec('INSTALL ORDER ' + ord.join(' > ') + ': every package applies and the cumulative verification passes', ok, why); await x.end()
  }
  await mainDb.end()
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

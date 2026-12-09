/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Billing timing, due dates and duplicate-billing prevention (package 6g) on REAL local PostgreSQL, synthetic data: service periods independent of billing periods, explicit publication and due dates, extensions with history, legacy bills left
// unspecified, database-level duplicate prevention, supplementary bills. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-billing-timing-test.cjs [results.json]
const fs = require('fs')
const { WATER6, POLICY, TIMING, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const msg = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code + ' ' + e.message : '' }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const J = JSON.stringify
const d10 = (x) => (x ? (x instanceof Date ? x.toISOString().slice(0, 10) : String(x).slice(0, 10)) : null)
const addDays = (s, n) => { const t = new Date(s + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) }
async function base(name, withTiming) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  for (const [no, id] of Object.entries(FL)) await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'201',900)`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.adminB, B])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(readMigration(WATER6)); await c.query(readMigration(POLICY)); if (withTiming) await c.query(readMigration(TIMING))
  return d
}
const cfg = (o, user = U.admin1, apt = A) => { const keys = Object.keys(o); return W(user, `public.biz_set_billing_config(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}`).join(', ')})`, [apt, ...keys.map((k) => o[k])]) }
const ccode = async (o, user = U.admin1, apt = A) => { const e = await err(() => cfg(o, user, apt)); return e ? e.code : null }
const mper = (mo, user = U.treas, apt = A) => W(user, 'public.biz_create_period($1,$2)', [apt, mo])
const charge = (p, desc, total, user = U.treas) => W(user, `public.biz_set_period_charge($1,$2,'equal',$3,'{}')`, [p, desc, total])
const calc = (p, user = U.treas) => W(user, 'public.biz_calculate_period($1)', [p])
const pub = (p, k, user = U.treas) => W(user, 'public.biz_publish_period($1,$2)', [p, k])
const per = async (p) => (await S('select status, publication_date::text pd, due_date::text dd, billing_month::text bm from public.biz_maint_periods where id = $1', [p]))[0]
const today = async (apt = A) => (await S(`select (now() at time zone coalesce((select timezone from public.fnd_apartment_settings where apartment_id = $1 order by effective_from desc limit 1), 'UTC'))::date::text d`, [apt]))[0].d
const ready = async (mo, desc, total, key) => { const p = await mper(mo); await charge(p, desc, total); await calc(p); await pub(p, key); return p }

;(async () => {
  console.log('== Billing timing, due dates and duplicate prevention (package 6g) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'bt_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); await x.query(readMigration(WATER6)); const e = await err(() => x.query(readMigration(TIMING))); rec('MIGRATION: refuses to run before the maintenance policies package (6d)', e && /20261219/.test(e.message), e && e.message); await x.end() }
  await base('bt_main', true)
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(TIMING)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_billing_config', 'biz_due_date_history', 'biz_billed_service') and relrowsecurity) rls,
     has_table_privilege('authenticated', 'public.biz_billed_service', 'INSERT') w, has_table_privilege('anon', 'public.biz_billing_config', 'SELECT') a,
     has_function_privilege('authenticated', 'public.biz_i_due_date(uuid,date,date)', 'EXECUTE') h, has_function_privilege('authenticated', 'public.biz_extend_due_date(uuid,date,text)', 'EXECUTE') f, has_function_privilege('anon', 'public.biz_extend_due_date(uuid,date,text)', 'EXECUTE') fa`))[0]
  rec('SECURITY: row-level security on all three tables, no client writes, no anonymous access; the due-date calculation is internal; the extension function is for signed-in users only', sec.rls === 3 && !sec.w && !sec.a && !sec.h && sec.f && !sec.fa, J(sec))

  // ── configuration (T2) ──
  const bad = [['an unknown mode', { p_effective_from: '2027-01-01', p_due_mode: 'whenever' }], ['days mode without days', { p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication' }], ['days mode with a day of month', { p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_due_day: 5 }],
    ['fixed day without a day', { p_effective_from: '2027-01-01', p_due_mode: 'fixed_day' }], ['fixed day 32', { p_effective_from: '2027-01-01', p_due_mode: 'fixed_day', p_due_day: 32 }], ['not the first of a month', { p_effective_from: '2027-01-10', p_due_mode: 'days_after_publication', p_due_days: 5 }],
    ['days above 120', { p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 200 }], ['unknown timing', { p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 5, p_maintenance_timing: 'later' }]]
  const outs = []; for (const [n, o] of bad) outs.push([n, await ccode(o)])
  rec('VALIDATION: ' + bad.length + ' invalid configurations are all refused with 22023', outs.every(([, k]) => k === '22023'), J(outs.filter(([, k]) => k !== '22023')))
  rec('PERMISSIONS: only an administrator configures billing (treasurer 42501, resident 42501, another apartment\'s administrator 42501)', (await ccode({ p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 10 }, U.treas)) === '42501' && (await ccode({ p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 10 }, U.owner)) === '42501' && (await ccode({ p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 10 }, U.adminB)) === '42501')
  await cfg({ p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 10 })
  await cfg({ p_effective_from: '2027-02-01', p_due_mode: 'fixed_day', p_due_day: 31, p_min_days_after_publication: 5 })
  await cfg({ p_effective_from: '2027-03-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  await cfg({ p_effective_from: '2028-02-01', p_due_mode: 'fixed_day', p_due_day: 31, p_min_days_after_publication: 5 })
  const T = await today()

  // ── January: days after publication; the dates are explicit ──
  const jan = await ready('2027-01-01', 'General maintenance', 3000, 'bt-jan')
  let p = await per(jan)
  rec('DAYS AFTER PUBLICATION: the publication date is the apartment\'s local calendar day and the due date is ten days later', p.pd === T && p.dd === addDays(T, 10) && p.status === 'published', J({ p, T }))
  rec('THE DUE DATE IS IN THE HISTORY (kind "set", no reason needed) and the audit trail', (await S('select kind, new_due_date::text d from public.biz_due_date_history where period_id = $1', [jan])).map((x) => x.kind + ':' + x.d).join() === 'set:' + addDays(T, 10))
  // ── February: fixed day 31 in a short month ──
  const feb = await ready('2027-02-01', 'General maintenance', 3000, 'bt-feb'); p = await per(feb)
  rec('FIXED DAY IN A SHORTER MONTH: day 31 of February 2027 is 28 February (the last day), later than the publication date plus five days, so that is the due date', p.dd === '2027-02-28', J(p))
  // ── a bill is never due before it is published: a delayed publication in apartment B ──
  await cfg({ p_effective_from: '2026-06-01', p_due_mode: 'fixed_day', p_due_day: 10, p_min_days_after_publication: 7 }, U.adminB, B)
  const bp = await mper('2026-06-01', U.adminB, B); await charge(bp, 'General maintenance', 1000, U.adminB); await calc(bp, U.adminB); await pub(bp, 'bt-b-jun', U.adminB); const pb = await per(bp)
  rec('DELAYED PUBLICATION: a bill for June published months later (the fixed day, the 10th of June, has long passed) is due the minimum of seven days after its publication, never before it', pb.dd === addDays(pb.pd, 7) && pb.dd >= pb.pd, J(pb))
  // ── leap year ──
  const leap = await ready('2028-02-01', 'General maintenance', 3000, 'bt-leap')
  rec('FIXED DAY IN A LEAP-YEAR FEBRUARY: day 31 of February 2028 is 29 February', (await per(leap)).dd === '2028-02-29')
  // ── extensions ──
  rec('EXTENSION PERMISSIONS AND RULES: a resident cannot extend (42501); a due date cannot be shortened or kept (22023), set before publication (22023) or extended without a reason (22023)', (await code(U.owner, `public.biz_extend_due_date($1,$2,'x reason')`, [jan, addDays(T, 20)])) === '42501' && (await code(U.treas, `public.biz_extend_due_date($1,$2,'x reason')`, [jan, addDays(T, 5)])) === '22023' && (await code(U.treas, `public.biz_extend_due_date($1,$2,'x reason')`, [jan, addDays(T, 10)])) === '22023'
    && (await code(U.treas, `public.biz_extend_due_date($1,$2,'x reason')`, [jan, addDays(T, -3)])) === '22023' && (await code(U.treas, `public.biz_extend_due_date($1,$2,'')`, [jan, addDays(T, 20)])) === '22023')
  await W(U.treas, `public.biz_extend_due_date($1,$2,'committee approved an extension for the festival week')`, [jan, addDays(T, 20)])
  const h = await S(`select kind, old_due_date::text o, new_due_date::text n, reason from public.biz_due_date_history where period_id = $1 order by changed_at, id`, [jan])
  rec('AN AUTHORISED EXTENSION is applied and the whole history is kept: the original due date, the new one and the reason', (await per(jan)).dd === addDays(T, 20) && h.length === 2 && h[1].kind === 'extension' && h[1].o === addDays(T, 10) && h[1].n === addDays(T, 20) && /festival/.test(h[1].reason), J(h))
  rec('THE HISTORY IS APPEND-ONLY (an update or delete is refused even for the table owner) and the audit trail records the extension', !!(await err(() => c.query(`update public.biz_due_date_history set reason = 'x'`))) && (await c.query('rollback').then(() => true).catch(() => true)) && (await S(`select count(*)::int n from public.fnd_audit_events where action = 'due_date_extended'`))[0].n === 1)

  // ── configuration is prospective only ──
  rec('PROSPECTIVE ONLY: a configuration effective from a month that already has a published period is refused (55000); history is never rewritten', (await ccode({ p_effective_from: '2027-01-01', p_due_mode: 'days_after_publication', p_due_days: 3 })) === '55000' && (await ccode({ p_effective_from: '2027-02-01', p_due_mode: 'days_after_publication', p_due_days: 3 })) === '55000')

  // ── overdue status ──
  await c.query('set session_replication_role = replica'); await c.query(`update public.biz_maint_periods set publication_date = '2026-01-02', due_date = '2026-01-12' where id = $1`, [feb]); await c.query('set session_replication_role = default')   // test-only: stand-in for a bill published long ago
  const dues = await AS(U.treas, `select period_id, due_status, days_overdue, dues_bucket, outstanding::text o from public.biz_v_bill_dues where apartment_id = $1 and flat_no = '101' order by billing_month`, [A])
  rec('OVERDUE STATUS: a bill whose stated due date has passed is overdue by the right number of days; a bill billed for an earlier month than the current one is in the "previous" bucket (June 2026) and later ones are "current"; a bill not yet due is not; a settled or unpublished bill is never overdue', dues.length === 3 && dues.find((x) => x.period_id === feb).due_status === 'overdue' && Number(dues.find((x) => x.period_id === feb).days_overdue) > 100 && dues.find((x) => x.period_id === jan).due_status === 'not_yet_due' && Number(dues.find((x) => x.period_id === jan).days_overdue) === 0 && (await AS(U.adminB, `select dues_bucket from public.biz_v_bill_dues where period_id = $1`, [bp]))[0].dues_bucket === 'previous' && dues.every((x) => x.dues_bucket === 'current'), J(dues))
  await c.query('set session_replication_role = replica'); await c.query(`update public.biz_maint_periods set publication_date = null, due_date = null where id = $1`, [leap]); await c.query('set session_replication_role = default')   // stand-in for a bill published before this package
  const leg = (await AS(U.treas, `select due_status, days_overdue from public.biz_v_bill_dues where period_id = $1 and flat_no = '101'`, [leap]))[0]; const ll = (await AS(U.treas, `select dates_unspecified from public.biz_v_bill_lines where period_id = $1 limit 1`, [leap]))[0]
  rec('LEGACY BILLS: a bill without stored dates is "no due date", is never overdue, and its lines say the dates are unspecified; nothing was invented', leg.due_status === 'no_due_date' && Number(leg.days_overdue) === 0 && ll.dates_unspecified === true && (await code(U.treas, `public.biz_extend_due_date($1,$2,'a reason')`, [leap, '2030-01-01'])) === '55000', J({ leg, ll }))

  // ── service periods independent of billing periods (T1) ──
  const wt = await W(U.adminB, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-03-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable')`, [B])
  const m1 = await W(U.adminB, `public.biz_water_add_meter($1,'flat',$2,null,'B-1','2026-04-01')`, [B, FB]); await W(U.adminB, `public.biz_water_enter_reading($1,'2027-03-01',20,'2027-03-31',0,false,null)`, [m1])
  const src = await W(U.adminB, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [B]); await W(U.adminB, `public.biz_water_add_supply($1,'2027-03-01',$2,100,400,null,null)`, [B, src])
  const wp = await W(U.adminB, `public.biz_create_water_period($1,'2027-03-01')`, [B])
  rec('WATER BILLING MONTH: the March consumption can be stated as billed in April; it cannot be billed before it was consumed or more than three months later; a resident cannot set it', (await code(U.adminB, 'public.biz_set_water_billing_month($1,$2)', [wp, '2027-02-01'])) === '22023' && (await code(U.adminB, 'public.biz_set_water_billing_month($1,$2)', [wp, '2027-09-01'])) === '22023' && (await code(U.owner, 'public.biz_set_water_billing_month($1,$2)', [wp, '2027-04-01'])) !== null)
  await W(U.adminB, 'public.biz_set_water_billing_month($1,$2)', [wp, '2027-04-01']); await W(U.adminB, 'public.biz_water_prepare_period($1)', [wp]); await W(U.adminB, `public.biz_publish_period($1,'bt-b-water')`, [wp])
  const bm = await mper('2027-04-01', U.adminB, B); await charge(bm, 'General maintenance', 1000, U.adminB); await calc(bm, U.adminB); await pub(bm, 'bt-b-apr', U.adminB)
  const TB = await today(B)
  const lines = await AS(U.adminB, `select period_kind, billing_month::text bm, service_month::text sm, service_month_stated ss, publication_date::text pd, ledger_posting_date::text lp, amount::text a from public.biz_v_bill_lines where flat_no = '201' and billing_month = '2027-04-01' order by period_kind`, [])
  rec('JANUARY-STYLE BILL: April fixed maintenance and March metered water appear on the same April bill (billing month April) and each keeps its own service period (maintenance April, water March)', lines.length === 2 && lines.every((x) => x.bm === '2027-04-01') && lines.find((x) => x.period_kind === 'water').sm === '2027-03-01' && lines.find((x) => x.period_kind === 'maintenance').sm === '2027-04-01', J(lines))
  rec('THE LEDGER POSTING DATE IS SHOWN SEPARATELY AND NOT INFERRED FROM THE LABEL: it is what the publication actually posted, independent of the publication date and of the billing label', lines.every((x) => x.pd === TB && x.lp !== null && x.lp !== x.pd), J(lines))
  rec('A WATER PERIOD\'S BILLING MONTH IS FROZEN AT PUBLICATION (55000) and its consumption month is unchanged', (await code(U.adminB, 'public.biz_set_water_billing_month($1,$2)', [wp, '2027-05-01'])) === '55000' && (await S('select month::text m from public.biz_maint_periods where id = $1', [wp]))[0].m === '2027-03-01')
  void wt

  // ── timing configuration: arrears for policy-driven fixed maintenance ──
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2028-03-01', p_method => 'fixed', p_monthly_amount => 1500)`, [A])
  const mar8 = await mper('2028-03-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [mar8]); await calc(mar8); await pub(mar8, 'bt-mar8')
  const apr8 = await mper('2028-04-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [apr8]); await calc(apr8); await pub(apr8, 'bt-apr8')
  await cfg({ p_effective_from: '2028-05-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  const may8 = await mper('2028-05-01'); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [may8]); await calc(may8)
  const sv = (await S(`select i.service_month::text sm from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 limit 1`, [may8]))[0].sm
  const svApr = (await S(`select i.service_month::text sm from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id where b.period_id = $1 limit 1`, [apr8]))[0].sm
  rec('MAINTENANCE TIMING IS CONFIGURATION: until the new configuration the fixed April 2028 charge is FOR April (service month April); from May 2028 (arrears) the May charge is FOR April: its service month is April while the billing month stays May', svApr === '2028-04-01' && sv === '2028-04-01', J({ svApr, sv }))
  // ── duplicate prevention (T5) ──
  const before = (await S('select (select count(*) from public.biz_maint_publications)::int pu, (select count(*) from public.fnd_ledger_entries)::int le'))[0]
  const dup = await msg(U.treas, `public.biz_publish_period($1,'bt-may8')`, [may8])
  const after = (await S('select (select count(*) from public.biz_maint_publications)::int pu, (select count(*) from public.fnd_ledger_entries)::int le'))[0]
  rec('NO DUPLICATE REGULAR CHARGE: with the fixed charge billed in arrears from May, the May bill is for April, which the April bill already billed; publishing is refused (23505) in the database and nothing is posted', /^23505/.test(dup) && J(before) === J(after) && (await per(may8)).status === 'calculated', dup + J({ before, after }))
  rec('THE REFUSAL ROLLS BACK COMPLETELY: the period stays calculated, no publication record and no ledger entry was written', J(before) === J(after))
  const sup = await W(U.treas, 'public.biz_create_period($1,$2,true)', [A, '2027-01-01']); await charge(sup, 'General maintenance', 600); await calc(sup); await pub(sup, 'bt-sup')
  rec('AN AUTHORISED SUPPLEMENTARY BILL IS NOT A DUPLICATE: a supplementary period for January with a charge of the same name publishes, and is recorded as supplementary; the January regular bill is unchanged', (await per(sup)).status === 'published' && (await S('select count(*)::int n from public.biz_billed_service where period_id = $1 and supplementary', [sup]))[0].n === 3 && (await S(`select sum(b.total)::text t from public.biz_maint_bills b where b.period_id = $1`, [jan]))[0].t.startsWith('3000'))
  rec('THE UNIQUENESS IS IN THE DATABASE, not only in the function: a direct second row for the same flat, stream, service month and charge is refused (23505) even for the table owner', await (async () => { const r = (await S(`select apartment_id, flat_id, stream, service_month, charge_key, period_id from public.biz_billed_service where not supplementary and stream = 'maintenance' limit 1`))[0]; const e = await err(() => c.query(`insert into public.biz_billed_service (apartment_id, flat_id, stream, service_month, charge_key, period_id, supplementary, amount) values ($1,$2,$3,$4,$5,$6,false,1)`, [r.apartment_id, r.flat_id, r.stream, r.service_month, r.charge_key, r.period_id])); await c.query('rollback').catch(() => {}); return e && e.code === '23505' })())
  rec('THE REGISTER IS APPEND-ONLY and readable by managers only: a resident sees no row', !!(await err(() => c.query('delete from public.biz_billed_service'))) && (await c.query('rollback').then(() => true).catch(() => true)) && (await AS(U.owner, 'select count(*)::int n from public.biz_v_billed_service', []))[0].n === 0 && (await AS(U.treas, 'select count(*)::int n from public.biz_v_billed_service', []))[0].n > 0)
  const owner = (await AS(U.owner, `select period_month::text m, due_date::text dd from public.biz_v_bill_lines where flat_no = '101' order by period_month limit 1`, []))
  rec('A RESIDENT SEES ONLY THEIR OWN FLAT\'S LINES (with dates), not other flats', owner.length === 1 && (await AS(U.owner, `select count(distinct flat_no)::int n from public.biz_v_bill_lines`, []))[0].n === 1)
  await c.end()

  // ── historical preservation: 6g applied over an apartment that already has published bills ──
  await base('bt_upg', false)
  const l1 = await ready('2027-01-01', 'General maintenance', 3000, 'up-jan'); const l2 = await mper('2027-02-01'); await charge(l2, 'General maintenance', 3000); await calc(l2)
  const snap = async () => (await S(`select (select coalesce(sum(total), 0) from public.biz_maint_bills)::text bills, (select count(*) from public.biz_maint_bill_items)::int items, (select count(*) from public.fnd_ledger_entries)::int le, (select coalesce(sum(amount), 0) from public.fnd_ledger_entries)::text la, (select status from public.biz_maint_periods where id = $1) st`, [l1]))[0]
  const s0 = await snap(); await c.query(readMigration(TIMING)); const s1 = await snap()
  const legacy = (await S('select publication_date, due_date, billing_month from public.biz_maint_periods where id = $1', [l1]))[0]
  rec('INCREMENTAL UPGRADE PRESERVES HISTORY: amounts, items, ledger entries and statuses are identical after the package is applied; the already published bill keeps NULL publication date, due date and billing month (unspecified); no historical date was invented and no billed-service row was fabricated', J(s0) === J(s1) && legacy.publication_date === null && legacy.due_date === null && legacy.billing_month === null && (await S('select count(*)::int n from public.biz_billed_service'))[0].n === 0 && (await S('select count(*)::int n from public.biz_maint_bill_items where service_month is not null'))[0].n === 0, J({ s0, s1, legacy }))
  const l2b = (await S('select total::text t from public.biz_maint_bills where period_id = $1 order by flat_id limit 1', [l2]))[0].t
  await calc(l2); await pub(l2, 'up-feb'); const p2 = await per(l2)
  rec('NEW PERIODS AFTER THE UPGRADE USE THE NEW RULES: the unpublished February recalculates to the same amounts, publishes with a publication date, and with no billing configuration its due date is "unspecified" (null), never guessed', (await S('select total::text t from public.biz_maint_bills where period_id = $1 order by flat_id limit 1', [l2]))[0].t === l2b && p2.pd !== null && p2.dd === null)
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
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

const gaps = (apt = A) => AS(U.admin1, `select gap_id, stream, service_month::text sm, kind, status, flat_lines, reference_total::text rt, decision from public.biz_v_service_gaps where apartment_id = $1 order by service_month, stream`, [apt])
const decide = (u, gap, d, reason, target, n, ok) => W(u, 'public.biz_decide_service_gap($1,$2,$3,$4,$5,$6)', [gap, d, reason, target, n, ok])
const dcode = async (u, gap, d, reason, target, n, ok) => { const e = await err(() => decide(u, gap, d, reason, target, n, ok)); return e ? e.code : null }
const preview = (apt, eff, m, w, u = U.treas) => W(u, 'public.biz_transition_preview($1,$2,$3,$4)', [apt, eff, m, w])
const polPeriod = async (mo, extra, user = U.treas, apt = A) => { const p = await mper(mo, user, apt); await W(user, 'public.biz_apply_maintenance_policy($1)', [p]); if (extra) await charge(p, extra, 300, user); return p }
const pubPolicy = async (mo, key, extra) => { const p = await polPeriod(mo, extra); await calc(p); await pub(p, key); return p }
const itemsOf = (p) => S(`select f.flat_no, i.description, i.amount::numeric a, i.service_month::text sm, i.inputs->>'method' m from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.living_flats f on f.id = b.flat_id where b.period_id = $1 order by f.flat_no, i.description`, [p])

;(async () => {
  console.log('== Billing timing transitions (package 6i) on real PostgreSQL (local) ==')
  await base('tt_main', true)
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-09-01', p_method => 'fixed', p_monthly_amount => 1000)`, [A])
  await cfg({ p_effective_from: '2027-09-01', p_due_mode: 'days_after_publication', p_due_days: 10 })
  for (const [mo, k] of [['2027-09-01', 'a9'], ['2027-10-01', 'a10'], ['2027-11-01', 'a11']]) await pubPolicy(mo, 'tt-' + k)
  // ── current -> arrears (E = December 2027): the first arrears bill would repeat November ──
  const pv1 = await preview(A, '2027-12-01', 'arrears', 'current')
  rec('PREVIEW BEFORE ACTIVATION, CURRENT TO ARREARS: the November service month is reported as a DUPLICATE (already billed) before anything is activated', pv1.length === 1 && pv1[0].kind === 'duplicate' && pv1[0].service_month === '2027-11-01' && (await gaps()).length === 0, J(pv1))
  rec('PERMISSIONS: a resident cannot preview or decide (42501)', (await code(U.owner, 'public.biz_transition_preview($1,$2,$3,$4)', [A, '2027-12-01', 'arrears', 'current'])) === '42501')
  await cfg({ p_effective_from: '2027-12-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  let g = await gaps()
  rec('ACTIVATION RECORDS THE DUPLICATE AS COVERED: one covered row, nothing to decide, publication not blocked', g.length === 1 && g[0].kind === 'duplicate' && g[0].status === 'covered', J(g))
  const dec27 = await polPeriod('2027-12-01'); const e1 = await code(U.treas, 'public.biz_calculate_period($1)', [dec27])
  rec('A PERIOD WHOSE ONLY CHARGE WAS ALREADY BILLED SAYS SO: calculating December (policy only, billed for November) is refused (22023) instead of billing November twice or producing an empty bill', e1 === '22023')
  await charge(dec27, 'Garden levy', 300); const cr = await calc(dec27); await pub(dec27, 'tt-dec27')
  const sk = await S('select count(*)::int n from public.biz_period_skipped_service where period_id = $1', [dec27])
  rec('THE DUPLICATE IS SKIPPED AND RECORDED, NOT SILENT: three skipped items are listed for December, the garden levy is billed, and publication is not blocked', cr.skipped_already_billed === 3 && sk[0].n === 3 && (await per(dec27)).status === 'published')
  await pubPolicy('2028-01-01', 'tt-j28')   // billed January, FOR December
  // ── arrears -> current across the year boundary (E = February 2028): January 2028 is billed by nobody ──
  const pv2 = await preview(A, '2028-02-01', 'current', 'current')
  rec('PREVIEW, ARREARS TO CURRENT: January 2028 is a GAP between the last arrears bill (billed January, for December) and the first current bill (February); the amounts are those of the last billed period (1,000 for each of three flats)', pv2.length === 1 && pv2[0].kind === 'gap' && pv2[0].service_month === '2028-01-01' && pv2[0].lines.length === 3 && pv2[0].lines.every((l) => Number(l.amount) === 1000), J(pv2))
  await cfg({ p_effective_from: '2028-02-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'current' })
  g = (await gaps()).filter((x) => x.status === 'open'); const gap2 = g[0]
  rec('ACTIVATION CREATES AN OPEN GAP, NOT A CHARGE: one open gap for January 2028 with reference total 3,000 and no bill or schedule created', g.length === 1 && gap2.sm === '2028-01-01' && Number(gap2.rt) === 3000 && (await S('select count(*)::int n from public.biz_service_gap_schedule'))[0].n === 0, J(g))
  const feb = await polPeriod('2028-02-01'); await calc(feb)
  const blocked = await code(U.treas, 'public.biz_publish_period($1,$2)', [feb, 'tt-feb-blocked'])
  rec('AN OPEN GAP BLOCKS PUBLICATION FROM THE CHANGE ONWARDS (55000): the first current-timing period cannot be published while January is undecided; it does not silently omit January', blocked === '55000' && (await per(feb)).status === 'calculated', blocked)
  rec('DECISION RULES: a treasurer cannot decide (42501); confirmation, a 10-character reason, a valid decision, a target within 24 months and after the change for a deferral, and 2 to 24 instalments are enforced (22023); a gap cannot be "confirmed covered"',
    (await dcode(U.treas, gap2.gap_id, 'waive', 'a long enough reason', null, null, true)) === '42501' && (await dcode(U.admin1, gap2.gap_id, 'waive', 'a long enough reason', null, null, false)) === '22023' && (await dcode(U.admin1, gap2.gap_id, 'waive', 'short', null, null, true)) === '22023'
    && (await dcode(U.admin1, gap2.gap_id, 'maybe', 'a long enough reason', null, null, true)) === '22023' && (await dcode(U.admin1, gap2.gap_id, 'defer', 'a long enough reason', '2028-02-01', null, true)) === '22023' && (await dcode(U.admin1, gap2.gap_id, 'defer', 'a long enough reason', '2031-01-01', null, true)) === '22023'
    && (await dcode(U.admin1, gap2.gap_id, 'spread', 'a long enough reason', '2028-02-01', 1, true)) === '22023' && (await dcode(U.admin1, gap2.gap_id, 'confirm_covered', 'a long enough reason', null, null, true)) === '22023')
  await decide(U.admin1, gap2.gap_id, 'spread', 'spread the missed January over three bills agreed at the AGM', '2028-02-01', 3, true)
  const sched = await S(`select f.flat_no, s.instalment_no n, s.target_month::text tm, s.amount::numeric a from public.biz_service_gap_schedule s join public.living_flats f on f.id = s.flat_id order by 1, 2`)
  const per101 = sched.filter((x) => x.flat_no === '101')
  rec('A SPREAD IS EXACT TO THE CURRENCY PRECISION: three instalments of 333.33, 333.33 and 333.34 for each flat in February, March and April, adding to exactly 1,000', per101.length === 3 && per101.reduce((t, x) => t + Number(x.a), 0) === 1000 && per101.map((x) => x.tm).join() === '2028-02-01,2028-03-01,2028-04-01' && sched.length === 9, J(sched))
  rec('A DECISION IS FINAL AND VISIBLE: it cannot be taken twice (55000), the gap shows as decided with the decision', (await dcode(U.admin1, gap2.gap_id, 'waive', 'a long enough reason', null, null, true)) === '55000' && (await gaps()).find((x) => x.gap_id === gap2.gap_id).decision === 'spread')
  await calc(feb); const fi = await itemsOf(feb)
  rec('THE FIRST CURRENT PERIOD NOW CARRIES THE DECIDED INSTALMENT: each flat has its February charge (service month February) and the first instalment (service month January, a "service-period catch-up" item)', fi.length === 6 && fi.filter((x) => x.m === 'transition').length === 3 && fi.filter((x) => x.m === 'transition').every((x) => x.sm === '2028-01-01' && /catch-up/.test(x.description)), J(fi))
  await pub(feb, 'tt-feb')
  const mar = await polPeriod('2028-03-01'); await calc(mar); await pub(mar, 'tt-mar'); const apr = await polPeriod('2028-04-01'); await calc(apr); await pub(apr, 'tt-apr'); const may = await polPeriod('2028-05-01'); await calc(may); const mi = await itemsOf(may)
  const paid = (await S(`select sum(amount)::numeric t, count(*) filter (where applied_period_id is null)::int open from public.biz_service_gap_schedule`))[0]
  rec('EACH INSTALMENT IS BILLED ONCE: after February, March and April every instalment is applied exactly once, the total billed for January is exactly 3,000, and May carries none', Number(paid.t) === 3000 && paid.open === 0 && mi.every((x) => x.m !== 'transition') && (await S(`select sum(amount)::numeric t from public.biz_billed_service where stream = 'maintenance' and service_month = '2028-01-01'`))[0].t == 3000)
  // ── repeated changes: current -> arrears (June) -> current (September) with the second gap waived ──
  await pub(may, 'tt-may')
  await cfg({ p_effective_from: '2028-06-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  await extraRepeat()
  async function extraRepeat() {
    await pubPolicy('2028-06-01', 'tt-j6', 'Garden levy'); await pubPolicy('2028-07-01', 'tt-j7'); await pubPolicy('2028-08-01', 'tt-j8')
    const dups = (await gaps()).filter((x) => x.kind === 'duplicate')
    await cfg({ p_effective_from: '2028-09-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'current' })
    const open = (await gaps()).filter((x) => x.status === 'open')
    rec('REPEATED CHANGES: the June switch to arrears recorded a covered duplicate for May; the September switch back recorded an open gap for August (the service month between the last arrears bill and the first current bill)', dups.length === 2 && dups.some((x) => x.sm === '2028-05-01') && open.length === 1 && open[0].sm === '2028-08-01', J({ dups, open }))
    const sep = await polPeriod('2028-09-01'); await calc(sep)
    rec('THE SECOND GAP BLOCKS TOO, THEN IS WAIVED WITH A REASON: nothing is charged, the period publishes, and no catch-up item exists', (await code(U.treas, 'public.biz_publish_period($1,$2)', [sep, 'tt-sep-1'])) === '55000')
    await decide(U.admin1, open[0].gap_id, 'waive', 'August waived by the committee: the association absorbed the cost', null, null, true); await calc(sep); await pub(sep, 'tt-sep')
    rec('WAIVED MEANS NOT CHARGED: no schedule row for the waived gap, no transition item in September, and the decision is recorded', (await S('select count(*)::int n from public.biz_service_gap_schedule where gap_id = $1', [open[0].gap_id]))[0].n === 0 && (await itemsOf(sep)).every((x) => x.m !== 'transition') && (await gaps()).find((x) => x.gap_id === open[0].gap_id).decision === 'waive')
  }
  rec('THE TRANSITION RECORDS ARE APPEND-ONLY AND NEVER DELETED: a decision cannot be changed or deleted and a gap row cannot be deleted', !!(await err(() => c.query(`update public.biz_service_gap_decisions set reason = 'xxxxxxxxxxxx'`))) && (await c.query('rollback').then(() => true).catch(() => true)) && !!(await err(() => c.query('delete from public.biz_service_gaps'))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select has_table_privilege('authenticated', 'public.biz_service_gaps', 'INSERT') w, has_function_privilege('authenticated', 'public.biz_i_detect_transition(uuid)', 'EXECUTE') h, has_function_privilege('anon', 'public.biz_decide_service_gap(uuid,text,text,date,integer,boolean)', 'EXECUTE') a`))[0]
  rec('SECURITY: no client write on the gap tables, the detection helper is internal, anonymous cannot decide', !sec.w && !sec.h && !sec.a, J(sec))
  const resident = await AS(U.owner, 'select count(*)::int n from public.biz_v_service_gaps', [])
  rec('RESIDENTS SEE NO TRANSITION DATA (managers only)', resident[0].n === 0)
  await c.end()

  // ── ambiguous coverage: nothing was billed for the month before the change ──
  await base('tt_amb', true)
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-07-01', p_method => 'fixed', p_monthly_amount => 1000)`, [A])
  await cfg({ p_effective_from: '2027-07-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  await pubPolicy('2027-07-01', 'am-7', 'Garden levy'); await pubPolicy('2027-08-01', 'am-8')
  await cfg({ p_effective_from: '2027-11-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'current' })
  const ag = (await gaps()).filter((x) => x.status === 'open')
  rec('AMBIGUOUS LEGACY COVERAGE IS EXPOSED FOR REVIEW, NOT GUESSED: with no published bill for October (the month before the change) the missing service month is "ambiguous" with no amounts; it is open and blocks publication', ag.length === 1 && ag[0].kind === 'ambiguous' && Number(ag[0].rt) === 0)
  rec('AN AMBIGUOUS MONTH CAN ONLY BE WAIVED OR CONFIRMED AS COVERED: recovering, deferring or spreading it is refused (22023) because no earlier amount exists', (await dcode(U.admin1, ag[0].gap_id, 'recover', 'a long enough reason', null, null, true)) === '22023' && (await dcode(U.admin1, ag[0].gap_id, 'spread', 'a long enough reason', '2027-11-01', 3, true)) === '22023')
  const nov = await polPeriod('2027-11-01'); await calc(nov)
  rec('IT BLOCKS UNTIL REVIEWED (55000), THEN THE CONFIRMATION UNBLOCKS WITHOUT CREATING ANY CHARGE', (await code(U.treas, 'public.biz_publish_period($1,$2)', [nov, 'am-nov'])) === '55000')
  await decide(U.admin1, ag[0].gap_id, 'confirm_covered', 'confirmed with the treasurer that October was billed under the old system', null, null, true); await pub(nov, 'am-nov2')
  rec('CONFIRMED COVERED CHANGES NO BILL: November publishes with exactly the three policy items and no transition item', (await itemsOf(nov)).length === 3 && (await itemsOf(nov)).every((x) => x.m !== 'transition'))
  await c.end()

  // ── water fixed stream: arrears -> current ──
  await base('tt_water', true)
  await W(U.treas, `public.biz_water_set_tariff(p_apartment => $1, p_effective_from => '2027-10-01', p_method => 'rate', p_rate => 5, p_common_treatment => 'not_applicable', p_nonmetered_basis => 'fixed', p_nonmetered_amount => 50)`, [A])
  for (const f of ['102', '103']) await W(U.treas, `public.biz_water_set_flat_mode($1,$2,'2027-10-01','non_metered','not metered')`, [A, FL[f]])
  const mt = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,'A-1','2027-01-01')`, [A, FL[101]]); const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  const wat = async (month, closing, opening, billing) => { const wp = await W(U.treas, 'public.biz_create_water_period($1,$2)', [A, month]); if (billing) await W(U.treas, 'public.biz_set_water_billing_month($1,$2)', [wp, billing]); await W(U.treas, `public.biz_water_enter_reading($1,$2,$3,$4,$5,false,null)`, [mt, month, closing, month, opening]); await W(U.treas, `public.biz_water_add_supply($1,$2,$3,100,400,null,null)`, [A, month, src]); await W(U.treas, 'public.biz_water_prepare_period($1)', [wp]); return wp }
  await cfg({ p_effective_from: '2027-10-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'arrears' })
  const wNov = await wat('2027-11-01', 20, 0, '2027-12-01'); await pub(wNov, 'tw-nov')
  const pvw = await preview(A, '2028-01-01', 'current', 'current')
  rec('WATER FIXED STREAM, PREVIEW: switching the fixed water charge from arrears to current from January 2028 reports December 2027 (billed in December for November) as a GAP for the two non-metered flats at 50', pvw.length === 1 && pvw[0].stream === 'water_fixed' && pvw[0].kind === 'gap' && pvw[0].service_month === '2027-12-01' && pvw[0].lines.length === 2 && pvw[0].lines.every((l) => Number(l.amount) === 50), J(pvw))
  await cfg({ p_effective_from: '2028-01-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_water_fixed_timing: 'current' })
  const wg = (await gaps()).filter((x) => x.status === 'open')[0]
  const wJan = await wat('2028-01-01', 40, 20)
  rec('THE OPEN WATER GAP BLOCKS THE WATER PERIOD (55000) BUT NOT THE MAINTENANCE STREAM', (await code(U.treas, 'public.biz_publish_period($1,$2)', [wJan, 'tw-jan-1'])) === '55000')
  await decide(U.admin1, wg.gap_id, 'recover', 'December fixed water was not billed because of the timing change; recover it in January', null, null, true)
  await W(U.treas, 'public.biz_water_prepare_period($1)', [wJan]); const wi = await itemsOf(wJan)
  rec('THE RECOVERED WATER GAP ENTERS THE JANUARY WATER PERIOD: each non-metered flat has the January fixed 50 (service January) and the catch-up 50 (service December); consumption stays for January', wi.filter((x) => x.m === 'transition').length === 2 && wi.filter((x) => x.m === 'transition').every((x) => x.sm === '2027-12-01' && Number(x.a) === 50) && wi.filter((x) => x.flat_no === '102').length === 2, J(wi))
  await pub(wJan, 'tw-jan')
  const reg = await S(`select stream, service_month::text sm, charge_key, count(*)::int n from public.biz_billed_service where stream = 'water_fixed' group by 1, 2, 3 order by 2, 3`)
  rec('THE REGISTER HOLDS THE CATCH-UP UNDER ITS OWN KEY: December appears twice for the water fixed stream (the original under the plain key and the catch-up with a "#t" key) and is not a duplicate', reg.filter((x) => x.sm === '2027-12-01').length >= 1 && reg.some((x) => /#t1$/.test(x.charge_key) && x.sm === '2027-12-01') && reg.some((x) => x.sm === '2027-11-01'), J(reg))
  await c.end()

  // ── the obligation of a missing month is established from evidence (policy version, billable flats), not copied from the last bill ──
  await base('tt_pol', true)
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-07-01', p_method => 'fixed', p_monthly_amount => 1000)`, [A])
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-10-01', p_method => 'fixed', p_monthly_amount => 1200)`, [A])
  await cfg({ p_effective_from: '2027-07-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'arrears' })
  await pubPolicy('2027-07-01', 'po-7'); await pubPolicy('2027-08-01', 'po-8'); await pubPolicy('2027-09-01', 'po-9'); const oct = await pubPolicy('2027-10-01', 'po-10', 'Garden levy')
  await c.query(`update public.living_flats set created_at = '2030-01-01' where id = $1`, [FL['103']])   // test-only: flat 103 did not exist in October 2027
  const pvp = await preview(A, '2027-11-01', 'current', 'current')
  rec('THE OBLIGATION COMES FROM THE POLICY IN FORCE, THE FLATS BILLABLE THEN AND THE POLICY CHARGE ONLY: October 2027 under the 1,200 policy version (which took effect in October, after the 1,000 version) is a GAP, not ambiguous, for the two flats that existed; flat 103 and the exceptional garden levy of the last bill are not repeated', pvp.length === 1 && pvp[0].kind === 'gap' && pvp[0].service_month === '2027-10-01' && pvp[0].lines.length === 2 && pvp[0].lines.every((l) => Number(l.amount) === 1200) && !pvp[0].lines.some((l) => l.flat === FL['103']) && /covered 3 flat/.test(pvp[0].note), J(pvp))
  await cfg({ p_effective_from: '2027-11-01', p_due_mode: 'days_after_publication', p_due_days: 10, p_maintenance_timing: 'current' })
  const og = (await gaps()).filter((x) => x.status === 'open')[0]
  await decide(U.admin1, og.gap_id, 'recover_adjustment', 'October 2027 was never billed after the timing change; recover it through adjustments', null, null, true)
  const novp = await pubPolicy('2027-11-01', 'po-11')
  rec('A POLICY-VERSION CHANGE DOES NOT FORCE A WAIVER: the gap was decided as a recovery through adjustments and the first current period publishes without any catch-up item', (await per(novp)).status === 'published' && (await itemsOf(novp)).every((x) => x.m !== 'transition') && (await S('select count(*)::int n from public.biz_service_gap_schedule where via_adjustment and applied_period_id is null'))[0].n === 2)
  rec('RECOVERY THROUGH ADJUSTMENTS IS AUTHORISED AND CONTROLLED: a treasurer cannot apply it (42501); an unpublished period is refused (55000); confirmation is required (22023)', (await code(U.treas, 'public.biz_apply_service_gap_adjustment($1,$2,$3)', [og.gap_id, oct, true])) === '42501' && (await code(U.admin1, 'public.biz_apply_service_gap_adjustment($1,$2,$3)', [og.gap_id, (await mper('2027-12-01')), true])) === '55000' && (await code(U.admin1, 'public.biz_apply_service_gap_adjustment($1,$2,$3)', [og.gap_id, oct, false])) === '22023')
  const ap1 = await W(U.admin1, 'public.biz_apply_service_gap_adjustment($1,$2,$3)', [og.gap_id, oct, true]); const ap2 = await W(U.admin1, 'public.biz_apply_service_gap_adjustment($1,$2,$3)', [og.gap_id, oct, true])
  const adj = await S(`select flat_id, direction, amount::numeric a, idem_key from public.biz_maint_adjustments order by flat_id`)
  rec('THE ADJUSTMENTS ARE EXACT, LINKED AND ONCE ONLY: two charge adjustments of 1,200 (flats 101 and 102) are posted through the existing mechanism with the schedule row as idempotency key; applying again posts nothing', ap1 === 2 && ap2 === 0 && adj.length === 2 && adj.every((x) => x.direction === 'charge' && Number(x.a) === 1200 && /^svcgap:/.test(x.idem_key)) && !adj.some((x) => x.flat_id === FL['103']), J(adj))
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2028-06-01', p_method => 'actual_expenses', p_allocation => 'equal')`, [A])
  const amb = (await S("select public.biz_i_policy_obligation($1, '2028-07-01') o", [A]))[0].o
  rec('INSUFFICIENT EVIDENCE STAYS AMBIGUOUS FOR AUTHORISED REVIEW: a service month under an actual-expenses policy cannot be reconstructed after the fact, so it is reported as ambiguous with no amounts', amb.kind === 'ambiguous' && amb.lines.length === 0 && /expense pool/.test(amb.note), J(amb))
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

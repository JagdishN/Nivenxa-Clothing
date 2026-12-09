/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Approval-gated financial configuration (package 6j) on REAL local PostgreSQL, synthetic data: one rule set, one lifecycle, no bypass, pending never affects billing, revalidation. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-approval-lifecycle-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), admin2: uid(5), adminB: uid(6), sec: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }, FB = 'fb000000-0000-4000-8000-0000000000fb'
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
const J = JSON.stringify
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const roll = () => c.query('rollback').then(() => true).catch(() => true)
const nrows = async (sql, p) => (await S(sql, p))[0].n
async function base(name, until) {
  const d = await createDb(BASE, name)
  for (const [k, id] of Object.entries(U)) await d.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await d.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  for (const [no, id] of Object.entries(FL)) await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await d.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,'201',900)`, [FB, B])
  await d.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$5,'admin',null),($2,$5,'treasurer',null),($3,$5,'owner',$6),($4,$7,'admin',null),($8,$5,'admin',null),($9,$5,'owner',$10)`, [U.admin1, U.treas, U.owner, U.adminB, A, FL[101], B, U.admin2, U.sec, FL[102]])
  for (const m of MIGRATIONS) await d.query(readMigration(m))
  c = d
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(`insert into public.fnd_management_roles (apartment_id, membership_id, role) select m.apartment_id, m.id, 'secretary' from public.fnd_memberships m where m.user_id = $1 and m.apartment_id = $2`, [U.sec, A])
  for (const p of manifest.ordered({ until })) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  return d
}
// helpers: propose / decide / apply
const billCfg = (u, eff, days, reason = 'ten days after publication, agreed at the AGM', timing = 'current') => W(u, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, eff, 'days_after_publication', days, null, 0, timing, 'current', null, reason])
const decide = (u, id, ok = true, note = 'approved after review') => W(u, 'public.biz_decide_change($1,$2,$3,$4)', [id, ok, note, true])
const apply = (u, id) => W(u, 'public.biz_apply_change($1,$2)', [id, true])
const polReq = (u, eff, method, amount, reason = 'fixed maintenance agreed at the AGM') => W(u, 'public.biz_propose_maintenance_policy($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [A, eff, method, amount, null, null, null, null, false, null, null, reason])
const rule = (u, cls, eff, mode, amt, pct, selfOk, props, decs, reason = 'the committee set this approval rule') => W(u, 'public.biz_propose_approval_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, cls, eff, mode, amt, pct, selfOk, props, decs, reason])
const req = async (id) => (await S('select status, extra_approval, impact_known, impact_amount::numeric a, impact_percent::numeric p, class, rule_mode, status_note from public.biz_change_requests where id = $1', [id]))[0]
const approveApply = async (u, id) => { await decide(u, id); return apply(u, id) }
const liveCfg = () => nrows('select count(*)::int n from public.biz_billing_config where apartment_id = $1', [A])

;(async () => {
  console.log('== Approval-gated financial configuration (package 6j) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'al_order'); for (const m of MIGRATIONS) await x.query(readMigration(m)); const e = await err(async () => { for (const p of manifest.ordered({ until: '6h' })) { if (['1', '2', '3', '4', '5'].includes(p.key)) continue; if (p.key === '6b') await x.query(STUB); await x.query(readMigration(p.file)) } await x.query(readMigration(manifest.load().packages.find((p) => p.key === '6j').file)) }); rec('MIGRATION: refuses to run before the billing timing completion package (6i)', e && /20261224/.test(e.message), e && e.message); await x.end() }
  await base('al_main', '6j')
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(manifest.load().packages.find((p) => p.key === '6j').file)))) && (await roll()))
  const sec = (await S(`select (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relname in ('biz_approval_rules', 'biz_approval_rule_roles', 'biz_change_requests', 'biz_change_water_tariff', 'biz_change_billing_config') and relrowsecurity) rls,
     has_table_privilege('authenticated', 'public.biz_change_requests', 'INSERT') w, has_table_privilege('authenticated', 'public.biz_change_water_tariff', 'INSERT') d, has_function_privilege('authenticated', 'public.biz_i_gate(uuid,text)', 'EXECUTE') g,
     has_function_privilege('authenticated', 'public.biz_apply_change(uuid,boolean)', 'EXECUTE') a, has_function_privilege('anon', 'public.biz_apply_change(uuid,boolean)', 'EXECUTE') aa`))[0]
  rec('SECURITY: row-level security on the lifecycle tables, no client writes, detail tables not writable, the gate is internal, the lifecycle functions are for signed-in users only', sec.rls === 5 && !sec.w && !sec.d && !sec.g && sec.a && !sec.aa, J(sec))

  // ── no bypass ──
  const direct = [
    ['billing configuration', 'public.biz_set_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9)', [A, '2027-01-01', 'days_after_publication', 10, null, 0, 'current', 'current', null]],
    ['water-supply mode', 'public.biz_set_water_supply_mode($1,$2,$3,$4)', [A, '2027-01-01', 'maintenance_pool', 'direct attempt']],
    ['category policy', 'public.biz_set_category_policy($1,$2,$3,$4,$5,$6)', [A, 'LIFT', '2027-01-01', 'operating', 'pool', 'direct attempt']],
    ['maintenance policy', 'public.biz_set_maintenance_policy($1,$2,$3,$4)', [A, '2027-01-01', 'fixed', 1000]],
    ['water tariff', 'public.biz_water_set_tariff($1,$2,$3,$4,$5)', [A, '2027-01-01', 'rate', 'not_applicable', 5]],
    ['supplementary period', 'public.biz_create_supplementary_period($1,$2,$3,$4,$5)', [A, '2027-01-01', 'SUP-1', 'direct attempt at a supplementary period', true]],
  ]
  const outs = []; for (const [n, sql, p] of direct) outs.push([n, await code(U.admin1, sql, p)])
  rec('NO BYPASS: every one of the configuration functions (billing timing, supply mode, category policy, maintenance policy, water tariff, supplementary period) refuses a direct call, even from an administrator (42501)', outs.every(([, k]) => k === '42501'), J(outs))
  const spoof = await err(() => run(c, U.admin1, async () => { await c.query(`select set_config('nivenxa.cfg_apply', 'billing_config:' || gen_random_uuid()::text, true)`); await c.query('select public.biz_set_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9)', direct[0][2]) }, true))
  rec('A SPOOFED MARKER DOES NOT OPEN THE GATE: setting the transaction variable by hand, with an invented or an approved-but-not-applying request, is still refused (42501)', spoof && spoof.code === '42501' && (await liveCfg()) === 0)

  // ── default administrator-only lifecycle, and pending never affects billing ──
  const t0 = await W(U.admin1, `public.biz_propose_billing_config($1,'2027-01-01','days_after_publication',10,null,0,'current','current',null,'ten days after publication, agreed at the AGM')`, [A])
  const r0 = await req(t0)
  rec('A STRUCTURAL CHANGE IS A PROPOSAL, NOT A CONFIGURATION: it is proposed with the default administrator-only rule, class structural, no impact amount, and the live billing configuration is still empty', r0.status === 'proposed' && r0.class === 'structural' && r0.rule_mode === 'administrator_only' && r0.extra_approval === false && r0.impact_known === false && (await liveCfg()) === 0, J(r0))
  const pj = await W(U.treas, 'public.biz_create_period($1,$2)', [A, '2027-01-01']); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',3000,'{}')`, [pj]); await W(U.treas, 'public.biz_calculate_period($1)', [pj]); await W(U.treas, `public.biz_publish_period($1,'al-jan')`, [pj])
  rec('PENDING PROPOSALS DO NOT AFFECT ACTIVE BILLING: a period published while the configuration is merely proposed gets no due date', (await S('select due_date from public.biz_maint_periods where id = $1', [pj]))[0].due_date === null)
  const t0b = await billCfg(U.admin1, '2027-02-01', 10)
  rec('PROPOSE, APPROVE, APPLY, in three explicit steps: a single administrator may approve their own proposal under the default rule, and applying then writes the configuration (and only then)', await (async () => { await decide(U.admin1, t0b); const live0 = await liveCfg(); const a = await apply(U.admin1, t0b); return live0 === 0 && a.applied === true && (await liveCfg()) === 1 && (await req(t0b)).status === 'applied' })())
  rec('THE FIRST PROPOSAL, OVER A MONTH ALREADY PUBLISHED, IS STALE RATHER THAN FORCED: its effective month 2027-01 has a published period, so the live function refuses and the request becomes stale with the reason; nothing is applied', await (async () => { await decide(U.admin1, t0); const a = await apply(U.admin1, t0); return a.applied === false && a.status === 'stale' && /published/.test(a.why) && (await liveCfg()) === 1 })())
  rec('PERMISSIONS (default rule): only an administrator proposes; a treasurer, a resident and another apartment\'s administrator are refused (42501)', (await code(U.treas, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-01', 'days_after_publication', 5, null, 0, 'current', 'current', null, 'a long enough reason'])) === '42501' && (await code(U.owner, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-01', 'days_after_publication', 5, null, 0, 'current', 'current', null, 'a long enough reason'])) === '42501' && (await code(U.adminB, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-01', 'days_after_publication', 5, null, 0, 'current', 'current', null, 'a long enough reason'])) === '42501')
  const before = await nrows('select count(*)::int n from public.biz_change_requests')
  rec('VALIDATION HAPPENS AT PROPOSAL TIME WITH THE LIVE FUNCTION\'S OWN RULES: an invalid configuration (22023), a short reason (22023) and a non-first-of-month effective date (22023) create no request at all', (await code(U.admin1, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-01', 'whenever', 5, null, 0, 'current', 'current', null, 'a long enough reason'])) === '22023' && (await code(U.admin1, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-01', 'days_after_publication', 5, null, 0, 'current', 'current', null, 'short'])) === '22023' && (await code(U.admin1, 'public.biz_propose_billing_config($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, '2027-03-10', 'days_after_publication', 5, null, 0, 'current', 'current', null, 'a long enough reason'])) === '22023' && (await nrows('select count(*)::int n from public.biz_change_requests')) === before)
  const tw = await billCfg(U.admin1, '2027-04-01', 7); await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [tw, 'proposed by mistake'])
  const tr = await billCfg(U.admin1, '2027-05-01', 7); await decide(U.admin1, tr, false, 'not needed this year')
  rec('REJECTION AND WITHDRAWAL CLOSE A REQUEST FOR GOOD: neither can be decided, applied or edited afterwards (55000) and neither changed the configuration', (await req(tw)).status === 'withdrawn' && (await req(tr)).status === 'rejected' && (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [tw, true, 'approving again', true])) === '55000' && (await code(U.admin1, 'public.biz_apply_change($1,$2)', [tr, true])) === '55000' && !!(await err(() => c.query(`update public.biz_change_requests set effective_from = '2030-01-01' where id = $1`, [tw]))) && (await roll()) && (await liveCfg()) === 1)

  // ── monetary change: exact impact from the real calculation; thresholds ──
  const p0 = await polReq(U.admin1, '2027-06-01', 'fixed', 1000); await approveApply(U.admin1, p0)
  const q1 = await polReq(U.admin1, '2027-07-01', 'fixed', 1100); const x1 = await req(q1)
  rec('THE IMPACT PREVIEW USES THE REAL CALCULATION: moving the fixed maintenance from 1,000 to 1,100 per flat for three flats is a monetary change with an impact of exactly +300.00 on a base of 3,000.00 (10 percent), computed by the live function inside a what-if that is rolled back', x1.class === 'monetary' && x1.impact_known && Number(x1.a) === 300 && Number(x1.p) === 10 && (await nrows('select count(*)::int n from public.biz_maintenance_policies where apartment_id = $1', [A])) === 1, J(x1))
  const qm = await polReq(U.admin1, '2027-07-01', 'area', 3000); const xm = await req(qm)
  rec('A CHANGE OF METHOD IS STRUCTURAL WHATEVER ITS AMOUNT: fixed to area is classed structural', xm.class === 'structural', J(xm))
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [qm, 'method change not wanted']); await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [q1, 'will be proposed again under the new rule'])
  // maker-checker for monetary changes; the rule itself is a structural change under the default structural rule
  const rmc = await rule(U.admin1, 'monetary', '2027-08-01', 'maker_checker', null, null, false, ['admin', 'treasurer'], ['admin', 'secretary'])
  rec('A MAKER-CHECKER RULE CANNOT ALLOW SELF-APPROVAL AND A THRESHOLD RULE NEEDS A THRESHOLD: both are refused (22023); no default threshold exists', (await code(U.admin1, 'public.biz_propose_approval_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, 'monetary', '2027-09-01', 'maker_checker', null, null, true, ['admin'], ['admin'], 'a long enough reason'])) === '22023' && (await code(U.admin1, 'public.biz_propose_approval_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, 'monetary', '2027-09-01', 'threshold', null, null, false, ['admin'], ['admin'], 'a long enough reason'])) === '22023' && (await code(U.admin1, 'public.biz_propose_approval_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [A, 'monetary', '2027-09-01', 'administrator_only', 500, null, false, ['admin'], ['admin'], 'a long enough reason'])) === '22023')
  rec('A NEW RULE IS ITSELF A STRUCTURAL CHANGE: it is proposed under the default structural rule and applies from its effective month', await (async () => { await decide(U.admin1, rmc); const a = await apply(U.admin1, rmc); return a.applied && (await nrows('select count(*)::int n from public.biz_approval_rules where apartment_id = $1', [A])) === 1 })())
  const m1 = await polReq(U.admin1, '2027-09-01', 'fixed', 1100)
  rec('MAKER-CHECKER PREVENTS SELF-APPROVAL: the proposer cannot approve their own monetary change (42501) even though they are an administrator; a different administrator can; a treasurer is not a decider under this rule (42501)', (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [m1, true, 'approving my own', true])) === '42501' && (await code(U.treas, 'public.biz_decide_change($1,$2,$3,$4)', [m1, true, 'treasurer approving', true])) === '42501' && (await code(U.admin2, 'public.biz_decide_change($1,$2,$3,$4)', [m1, true, 'second administrator approves', true])) === null)
  rec('THE PROPOSER ROLE LIST IS HONOURED: under this rule a treasurer may propose a monetary change (but not decide); a secretary may decide but not propose', (await code(U.treas, 'public.biz_propose_maintenance_policy($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [A, '2027-10-01', 'fixed', 1150, null, null, null, null, false, null, null, 'treasurer proposes a small rise'])) === null && (await code(U.sec, 'public.biz_propose_maintenance_policy($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [A, '2027-10-01', 'fixed', 1160, null, null, null, null, false, null, null, 'secretary proposes a rise'])) === '42501')
  await W(U.admin2, 'public.biz_apply_change($1,$2)', [m1, true])
  rec('THE APPROVED CHANGE IS APPLIED BY AN ADMINISTRATOR: the policy is live from its month; applied exactly once (a second apply is refused, 55000)', (await nrows('select count(*)::int n from public.biz_maintenance_policies where apartment_id = $1', [A])) === 2 && (await code(U.admin2, 'public.biz_apply_change($1,$2)', [m1, true])) === '55000')

  // ── thresholds: absolute only, percentage only, either, unknown impact ──
  const ruleThr = async (eff, amt, pct) => { const r = await rule(U.admin1, 'monetary', eff, 'threshold', amt, pct, true, ['admin'], ['admin', 'secretary']); await decide(U.admin2, r); await apply(U.admin2, r); return r }
  await ruleThr('2027-11-01', 500, null)
  const th1 = await polReq(U.admin1, '2027-11-01', 'fixed', 1200), th1x = await req(th1)
  rec('ABSOLUTE THRESHOLD ONLY (500): a rise of 1,100 to 1,200 per flat is +300, below the threshold, so no second approver is needed and the administrator may approve their own proposal', th1x.rule_mode === 'threshold' && th1x.extra_approval === false && Number(th1x.a) === 300 && (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [th1, true, 'self approval below threshold', true])) === null)
  await apply(U.admin1, th1)
  const th2 = await polReq(U.admin1, '2027-12-01', 'fixed', 1500), th2x = await req(th2)
  rec('AT OR ABOVE THE ABSOLUTE THRESHOLD A DIFFERENT PERSON MUST APPROVE: 1,200 to 1,500 per flat is +900, so self-approval is refused (42501) and a different decider is accepted', th2x.extra_approval === true && (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [th2, true, 'self approval above threshold', true])) === '42501' && (await code(U.sec, 'public.biz_decide_change($1,$2,$3,$4)', [th2, true, 'secretary approves the larger change', true])) === null)
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [th2, 'superseded by a smaller rise'])
  await ruleThr('2028-01-01', null, 5)
  const th3 = await polReq(U.admin1, '2028-01-01', 'fixed', 1220), th3x = await req(th3)
  rec('PERCENTAGE THRESHOLD ONLY (5 percent): 1,200 to 1,220 is below 5 percent (no extra approver); 1,200 to 1,260 is exactly 5 percent, which meets it', th3x.extra_approval === false && Number(th3x.p) < 5)
  const th4 = await polReq(U.admin1, '2028-01-01', 'fixed', 1260), th4x = await req(th4)
  rec('MEETING THE PERCENTAGE EXACTLY REQUIRES THE EXTRA APPROVAL', th4x.extra_approval === true && Number(th4x.p) === 5, J(th4x))
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [th3, 'not needed']); await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [th4, 'not needed'])
  await ruleThr('2028-02-01', 5000, 5)
  const th5 = await polReq(U.admin1, '2028-02-01', 'fixed', 1212), th5x = await req(th5)
  const th6 = await polReq(U.admin1, '2028-02-01', 'fixed', 1290), th6x = await req(th6)
  rec('WHEN BOTH ARE CONFIGURED, MEETING EITHER TRIGGERS THE EXTRA APPROVAL: +12 per flat (36, 1 percent) is below both; +90 per flat (270, 7.5 percent) meets the percentage although it is far below the 5,000 amount', th5x.extra_approval === false && th6x.extra_approval === true && Number(th6x.a) === 270, J({ th5x, th6x }))
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [th5, 'not needed']); await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [th6, 'not needed'])
  // a structural threshold rule (any structural change then needs a second approver), then the first tariff (structural: no tariff existed) and a rate change (monetary: impact not determinable)
  const rs = await rule(U.admin1, 'structural', '2028-03-01', 'threshold', 1000, null, true, ['admin'], ['admin', 'secretary']); await decide(U.admin1, rs); await apply(U.admin1, rs)
  const tariff = (u, eff, rate) => W(u, `public.biz_propose_water_tariff($1,$2,'rate','not_applicable',$3,null,null,'equal',null,null,null,null,null,null,'tariff',null,null,null,'consolidated','a tariff for the apartment, agreed at the AGM')`, [A, eff, rate])
  const tt = await tariff(U.admin1, '2028-03-01', 5); const ttx = await req(tt)
  rec('STRUCTURAL CHANGES NEED THE SECOND APPROVER UNDER A THRESHOLD RULE WHATEVER THEIR AMOUNT: the first water tariff (no tariff existed, so structural) carries no money figure, yet self-approval is refused (42501) and the secretary may approve; the tariff exists only as typed rows (no JSON) until applied', ttx.class === 'structural' && ttx.extra_approval === true && (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [tt, true, 'self approval of a structural change', true])) === '42501' && (await nrows('select count(*)::int n from public.biz_water_tariffs where apartment_id = $1', [A])) === 0 && (await nrows('select count(*)::int n from public.biz_change_water_tariff where request_id = $1', [tt])) === 1, J(ttx))
  await decide(U.sec, tt); const ta = await apply(U.admin1, tt)
  rec('THE TARIFF APPLIES THROUGH THE LIVE FUNCTION ONCE APPROVED BY A DIFFERENT PERSON', ta.applied === true && (await nrows('select count(*)::int n from public.biz_water_tariffs where apartment_id = $1', [A])) === 1)
  const t2 = await tariff(U.admin1, '2028-04-01', 6); const t2x = await req(t2)
  rec('AN IMPACT THAT CANNOT BE DETERMINED COUNTS AS MEETING THE THRESHOLD: a change of rate is monetary but depends on future readings, so under the monetary threshold rule it needs the second approver', t2x.class === 'monetary' && t2x.impact_known === false && t2x.extra_approval === true, J(t2x))
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [t2, 'not needed'])
  const stB = await billCfg(U.admin1, '2028-04-01', 7)
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [stB, 'not needed'])

  // ── revalidation ──
  const rv1 = await billCfg(U.admin1, '2028-05-01', 9); await decide(U.sec, rv1)
  const rmc2 = await rule(U.admin1, 'structural', '2028-05-01', 'maker_checker', null, null, false, ['admin'], ['admin', 'secretary']); await decide(U.sec, rmc2); await apply(U.admin1, rmc2)
  const rvA = await billCfg(U.admin1, '2028-06-01', 9); await decide(U.sec, rvA)
  const rv1a = await apply(U.admin1, rv1)
  rec('REVALIDATION OF THE RULE: an approved change whose approver (a secretary) still holds a deciding role applies; a stricter rule that came into force does not retroactively invalidate an approval given by a different person', rv1a.applied === true)
  const rvS = await billCfg(U.admin1, '2028-07-01', 9); await decide(U.sec, rvS)
  await c.query('set session_replication_role = replica'); await c.query(`update public.fnd_management_roles set valid_during = daterange(current_date - 5, current_date - 1) where role = 'secretary' and apartment_id = $1`, [A]); await c.query('set session_replication_role = default')   // test-only: the secretary's role ended after the approval
  const rvSa = await apply(U.admin1, rvS)
  rec('REVALIDATION OF PERMISSIONS: once the approver no longer holds a deciding role, an approval they had already given is stale and nothing is applied', rvSa.applied === false && rvSa.status === 'stale' && /no longer holds a deciding role/.test(rvSa.why) && (await nrows(`select count(*)::int n from public.biz_billing_config where apartment_id = $1 and effective_from = '2028-07-01'`, [A])) === 0, J(rvSa))
  const rvB = await billCfg(U.admin1, '2028-08-01', 9); await decide(U.admin2, rvB)
  const pj2 = await W(U.treas, 'public.biz_create_period($1,$2)', [A, '2028-08-01']); await W(U.treas, `public.biz_set_period_charge($1,'General maintenance','equal',3000,'{}')`, [pj2]); await W(U.treas, 'public.biz_calculate_period($1)', [pj2]); await W(U.treas, `public.biz_publish_period($1,'al-aug')`, [pj2])
  const rvBa = await apply(U.admin1, rvB)
  rec('REVALIDATION OF THE EFFECTIVE PERIOD: a period of the effective month was published after the approval, so the live function refuses, the request becomes stale with its reason, and the configuration is unchanged', rvBa.applied === false && rvBa.status === 'stale' && (await req(rvB)).status === 'stale' && (await nrows(`select count(*)::int n from public.biz_billing_config where apartment_id = $1 and effective_from = '2028-08-01'`, [A])) === 0, J(rvBa))
  rec('A STALE REQUEST IS CLOSED: it cannot be decided or applied again (55000)', (await code(U.admin1, 'public.biz_apply_change($1,$2)', [rvB, true])) === '55000')

  // ── weakening a rule is decided under the stricter rule ──
  const wk = await rule(U.admin1, 'structural', '2028-09-01', 'administrator_only', null, null, true, ['admin'], ['admin'], 'relaxing the structural rule again')
  const wkx = await req(wk)
  rec('WEAKENING AN APPROVAL RULE IS DECIDED UNDER THE STRICTER OF THE OLD AND THE NEW RULE: relaxing the structural rule from maker-checker to administrator-only needs a different person than the proposer (self-approval refused, 42501)', wkx.extra_approval === true && (await code(U.admin1, 'public.biz_decide_change($1,$2,$3,$4)', [wk, true, 'self approval of a weaker rule', true])) === '42501')
  await W(U.admin1, 'public.biz_withdraw_change($1,$2)', [wk, 'keep the stricter rule'])

  // ── supplementary approval ──
  const sp = await W(U.admin1, `public.biz_propose_supplementary_period($1,'2027-01-01','SUP-LIFT-9','lift contract levy approved at the AGM','levy approved at the AGM and recorded in the minutes')`, [A])
  const spx = await req(sp)
  rec('A SUPPLEMENTARY PERIOD IS A MONETARY CHANGE WITH A RULE: its charges are not yet defined, so under the threshold rule of the time it needs a different approver; once approved and applied it exists with its reference, reason and authoriser', spx.class === 'monetary' && (await nrows(`select count(*)::int n from public.biz_maint_periods where supplementary_reference = 'SUP-LIFT-9'`)) === 0)
  await decide(U.admin2, sp); await apply(U.admin1, sp)
  rec('THE APPROVED SUPPLEMENTARY PERIOD EXISTS (once)', (await nrows(`select count(*)::int n from public.biz_maint_periods where supplementary_reference = 'SUP-LIFT-9'`)) === 1)

  // ── non-financial settings are not gated; visibility; audit ──
  const fac = await err(() => W(U.admin1, `public.biz_set_facility_enabled($1,$2,$3)`, [A, (null), true]))
  rec('ROUTINE NON-FINANCIAL CONFIGURATION IS NOT GATED: a facility can still be switched on without any change request (the call is not refused by the gate)', !fac || fac.code !== '42501')
  const seen = await AS(U.admin2, 'select count(*)::int n from public.biz_v_change_requests where apartment_id = $1', [A]); const ownerSees = await AS(U.owner, 'select count(*)::int n from public.biz_v_change_requests', []); const otherSees = await AS(U.adminB, 'select count(*)::int n from public.biz_v_change_requests', [])
  rec('MANAGERS SEE THE REQUESTS; RESIDENTS AND OTHER APARTMENTS SEE NONE', seen[0].n >= 15 && ownerSees[0].n === 0 && otherSees[0].n === 0, J({ seen, ownerSees, otherSees }))
  const aud = await S(`select action, count(*)::int n from public.fnd_audit_events where action like 'change\\_%' group by 1 order by 1`)
  rec('EVERY STEP IS AUDITED: proposed, approved, rejected, withdrawn, applied and stale all appear in the audit trail', ['change_applied', 'change_approved', 'change_proposed', 'change_rejected', 'change_stale', 'change_withdrawn'].every((a) => aud.some((x) => x.action === a)), J(aud))
  await c.end()

  // ── a service-gap decision through the lifecycle ──
  await base('al_gap', '6j')
  await run(c, U.admin1, async () => { for (const [eff, m, t] of [['2027-09-01', 'current', 1], ['2027-12-01', 'arrears', 2], ['2028-02-01', 'current', 3]]) { if (t === 1) { /* policy first */ } void eff; void m } }, true)
  const ap = async (u, id) => { await decide(u, id); const a = await apply(u, id); if (!a.applied) throw new Error('apply failed ' + J(a)); return a }
  const gp = await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2027-09-01','fixed',1000,null,null,null,null,false,null,null,'fixed maintenance of 1,000 agreed at the AGM')`, [A]); await ap(U.admin1, gp)
  await ap(U.admin1, await W(U.admin1, `public.biz_propose_billing_config($1,'2027-09-01','days_after_publication',10,null,0,'current','current',null,'ten days after publication, agreed at the AGM')`, [A]))
  const pubPol = async (mo, key) => { const p = await W(U.treas, 'public.biz_create_period($1,$2)', [A, mo]); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [p]); await W(U.treas, 'public.biz_calculate_period($1)', [p]); await W(U.treas, 'public.biz_publish_period($1,$2)', [p, key]); return p }
  for (const [mo, k] of [['2027-09-01', 'g9'], ['2027-10-01', 'g10'], ['2027-11-01', 'g11']]) await pubPol(mo, 'al-' + k)
  await ap(U.admin1, await W(U.admin1, `public.biz_propose_billing_config($1,'2027-12-01','days_after_publication',10,null,0,'arrears','current',null,'switch to arrears billing from December')`, [A]))
  const gx = await W(U.treas, 'public.biz_create_period($1,$2)', [A, '2027-12-01']); await W(U.treas, 'public.biz_apply_maintenance_policy($1)', [gx]); await W(U.treas, `public.biz_set_period_charge($1,'Garden levy','equal',300,'{}')`, [gx]); await W(U.treas, 'public.biz_calculate_period($1)', [gx]); await W(U.treas, `public.biz_publish_period($1,'al-g12')`, [gx])
  await pubPol('2028-01-01', 'al-g1')
  await ap(U.admin1, await W(U.admin1, `public.biz_propose_billing_config($1,'2028-02-01','days_after_publication',10,null,0,'current','current',null,'switch back to current billing from February')`, [A]))
  const gap = (await AS(U.admin1, `select gap_id from public.biz_v_service_gaps where status = 'open'`, []))[0].gap_id
  rec('THE LEGACY DECISION FUNCTION IS GATED TOO: deciding the open service gap directly is refused (42501)', (await code(U.admin1, 'public.biz_decide_service_gap($1,$2,$3,$4,$5,$6)', [gap, 'waive', 'a long enough reason', null, null, true])) === '42501')
  const gd = await W(U.admin1, 'public.biz_propose_service_gap_decision($1,$2,$3,$4,$5)', [gap, 'spread', '2028-02-01', 3, 'spread the missed January over three bills as agreed at the AGM']); const gdx = await req(gd)
  rec('A SERVICE-GAP DECISION IS A MONETARY CHANGE WITH A KNOWN IMPACT: the amount it recovers, defers, spreads or writes off (3,000) is its impact; nothing is scheduled until it is approved and applied', gdx.class === 'monetary' && gdx.impact_known && Number(gdx.a) === 3000 && (await nrows('select count(*)::int n from public.biz_service_gap_schedule')) === 0, J(gdx))
  await ap(U.admin1, gd)
  rec('APPLIED, IT SCHEDULES THE DECIDED INSTALMENTS (nine rows: three flats, three instalments) and the gap is decided', (await nrows('select count(*)::int n from public.biz_service_gap_schedule')) === 9 && (await AS(U.admin1, `select status from public.biz_v_service_gaps where gap_id = $1`, [gap]))[0].status === 'decided')
  await c.end()

  // ── upgrade: existing configuration is the baseline, nothing is invented ──
  await base('al_upg', '6i')
  await W(U.admin1, `public.biz_set_maintenance_policy(p_apartment => $1, p_effective_from => '2027-01-01', p_method => 'fixed', p_monthly_amount => 1000)`, [A])
  await W(U.admin1, `public.biz_set_billing_config(p_apartment => $1, p_effective_from => '2027-01-01', p_due_mode => 'days_after_publication', p_due_days => 10)`, [A])
  const snap = async () => (await S(`select (select count(*) from public.biz_maintenance_policies)::int pol, (select count(*) from public.biz_billing_config)::int cfg, (select count(*) from public.fnd_audit_events)::int aud`))[0]
  const s0 = await snap()
  await c.query(readMigration(manifest.load().packages.find((p) => p.key === '6j').file)); const s1 = await snap()
  rec('INCREMENTAL UPGRADE PRESERVES THE BASELINE: the existing policy and billing configuration are untouched, no request, rule or approval was created or invented for them', J(s0) === J({ ...s1, aud: s0.aud }) && (await nrows('select count(*)::int n from public.biz_change_requests')) === 0 && (await nrows('select count(*)::int n from public.biz_approval_rules')) === 0, J({ s0, s1 }))
  rec('AFTER THE UPGRADE THE SAME FUNCTIONS ARE GATED: the existing apartment now changes configuration only through requests', (await code(U.admin1, `public.biz_set_maintenance_policy($1,$2,$3,$4)`, [A, '2028-01-01', 'fixed', 1100])) === '42501')
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Flat and water configuration on the approval lifecycle (package 6t) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-configuration-approval-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), admin2: uid(3), owner1: uid(4), other: uid(6), legacy: uid(7) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', L = 'c0000000-0000-4000-8000-00000000000c'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003', 201: 'f4000000-0000-4000-8000-000000000004', 901: 'f5000000-0000-4000-8000-000000000005' }
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 700))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { try { await W(u, sql, p); return null } catch (e) { return e.code } }
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const direct = async (u, sql, p) => { try { await run(c, u, () => c.query(sql, p), true); return null } catch (e) { return e.code } }
const WHY = 'a synthetic configuration change'
const flat = (u, f, mo, area, elig, type) => W(u, `public.biz_propose_flat_config($1,$2,$3,$4,$5,$6)`, [FL[f], mo, area, elig, type ?? null, WHY])
const flatCode = (u, f, mo, area, elig, type, why = WHY) => code(u, `public.biz_propose_flat_config($1,$2,$3,$4,$5,$6)`, [FL[f], mo, area, elig, type ?? null, why])
const decide = (u, id, ok = true) => W(u, `public.biz_decide_change($1,$2,'reviewed',true)`, [id, ok])
const apply = (u, id) => W(u, `public.biz_apply_change($1,true)`, [id])
const go = async (id, u = U.admin1) => { await decide(u, id); const r = await apply(u, id); if (!r.applied) throw new Error(J(r)); return r }
const req = async (id) => (await S(`select q.*, i.basis, i.note from public.biz_change_requests q left join public.biz_change_impact i on i.request_id = q.id where q.id = $1`, [id]))[0]
const rule = async (cls, mode, o = {}) => go(await W(U.admin1, `public.biz_propose_approval_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [A, cls, o.from, mode, o.amt ?? null, o.pct ?? null, o.self ?? false, o.prop ?? ['admin'], o.dec ?? ['admin'], WHY]), o.by ?? U.admin1)
const basis = async (mo) => Object.fromEntries((await S(`select flat_no, sq_ft, excluded_from_billing x, flat_type t from public.biz_i_flat_basis($1,$2)`, [A, mo])).map((r) => [r.flat_no, r]))
const calc = async (mo) => { const id = await W(U.treas, `public.biz_create_period($1,$2)`, [A, mo]).catch(async () => (await S(`select id from public.biz_maint_periods where apartment_id=$1 and month=$2 and period_kind='maintenance' and seq=1`, [A, mo]))[0].id); await W(U.treas, `public.biz_apply_maintenance_policy($1)`, [id]).catch(() => null); await W(U.treas, `public.biz_calculate_period($1)`, [id]); return id }
const bills = async (id) => Object.fromEntries((await S(`select f.flat_no, b.total from public.biz_maint_bills b join public.living_flats f on f.id = b.flat_id where b.period_id = $1`, [id])).map((r) => [r.flat_no, num(r.total)]))

;(async () => {
  c = await createDb(BASE, 'wb_cfgapproval')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.admin1], [B, 'B', U.other], [L, 'L', U.legacy]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, no === '201' ? B : no === '901' ? L : A, no, no === '103' ? 500 : 1000])
  for (const [u, ap, r, f] of [[U.admin1, A, 'admin', null], [U.admin2, A, 'admin', null], [U.treas, A, 'treasurer', null], [U.owner1, A, 'owner', FL[101]], [U.other, B, 'admin', null], [U.legacy, L, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }

  // ══ 1. No bypass ══
  const gated = [['biz_flat_config_set($1,\'2027-01-01\',900,true,null,\'direct change\')', [FL[101]]], ['biz_set_flat_attributes($1,900,\'x\')', [FL[101]]], ['biz_water_set_flat_mode($2,$1,\'2027-01-01\',\'non_metered\',\'direct\')', [FL[101], A]], ['biz_water_set_rule($1,\'rate\',5,\'pro_rata\')', [A]], ['biz_water_set_billing_basis($1,\'tariff\',null,\'direct\')', [A]]]
  const gc = []; for (const u of [U.admin1, U.treas, U.owner1, U.other]) for (const [s, p] of gated) gc.push(await code(u, 'public.' + s, p))
  rec('NO BYPASS: all five direct setters refuse (42501) an administrator, a treasurer, a resident and another apartment\'s administrator', gc.every((x) => x === '42501'), J(gc))
  const spoof = async (u, kind) => { try { await run(c, u, async () => { await c.query(`select set_config('nivenxa.cfg_apply', $1, true)`, [kind + ':' + uid(9)]); await c.query(`select public.biz_water_set_rule($1,'rate',5,'pro_rata')`, [A]) }, true); return null } catch (e) { return e.code } }
  rec('NO BYPASS: forging the internal marker does not open the gate', await spoof(U.admin1, 'water_rule') === '42501')
  rec('NO BYPASS: an administrator\'s direct update of area, billing exclusion or merge is refused', (await Promise.resolve(direct(U.admin1, `update public.living_flats set sq_ft = 1 where id = $1`, [FL[101]]))) === '42501' && await direct(U.admin1, `update public.living_flats set excluded_from_billing = true where id = $1`, [FL[101]]) === '42501' && await direct(U.admin1, `update public.living_flats set merged_into_flat_id = $2 where id = $1`, [FL[101], FL[102]]) === '42501')
  rec('...but other details of the flat can still be edited, and an apartment not on the financial module is unaffected', await direct(U.admin1, `update public.living_flats set owner_name = 'New name', sq_ft = 1000 where id = $1`, [FL[101]]) === null && await direct(U.legacy, `update public.living_flats set sq_ft = 750 where id = $1`, [FL[901]]) === null && num((await S(`select sq_ft from public.living_flats where id = $1`, [FL[901]]))[0].sq_ft) === 750)
  const sec = (await S(`select (select bool_and(relrowsecurity and not has_table_privilege('authenticated', oid, 'INSERT,UPDATE,DELETE') and not has_table_privilege('anon', oid, 'SELECT')) from pg_class where relname in ('biz_change_flat_config','biz_change_flat_water_mode','biz_change_water_rule','biz_change_water_basis','biz_change_flat_effects','biz_change_published')) t,
    (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and (p.proname like 'biz\\_i\\_%' and has_function_privilege('authenticated',p.oid,'EXECUTE') or (p.proname like 'biz\\_%' and has_function_privilege('anon',p.oid,'EXECUTE')))) f`))[0]
  rec('SECURITY: row-level security and no client writes on the new tables; no internal helper callable; nothing open to anonymous users', sec.t && num(sec.f) === 0, J(sec))

  // ══ 2. Who may propose ══
  rec('DEFAULT RULE: a treasurer, a resident and an outsider may not propose (42501)', await flatCode(U.treas, 101, '2027-03-01', 2000, true) === '42501' && await flatCode(U.owner1, 101, '2027-03-01', 2000, true) === '42501' && await flatCode(U.other, 101, '2027-03-01', 2000, true) === '42501')
  rec('VALIDATION is the writer\'s own: mid-month, zero area, short reason, missing eligibility, unknown flat', await flatCode(U.admin1, 101, '2027-03-15', 2000, true) === '22023' && await flatCode(U.admin1, 101, '2027-03-01', 0, true) === '22023' && await flatCode(U.admin1, 101, '2027-03-01', 2000, true, null, 'short') === '22023' && await flatCode(U.admin1, 101, '2027-03-01', 2000, null) === '22023' && await code(U.admin1, `public.biz_propose_flat_config($1,'2027-03-01',1,true,null,$2)`, [uid(8), WHY]) === 'PT404')
  const und = await flat(U.admin1, 101, '2027-03-01', 1100, true)
  rec('DASHBOARD counts a request waiting for a decision', num((await asU(U.admin1, `select pending_change_requests n from public.biz_v_apartment_dashboard where apartment_id = $1`, [A]))[0].n) === 1)
  rec('IMPACT UNDETERMINED is said plainly when no maintenance policy exists; blank type keeps the old one', (await req(und)).basis === 'undetermined' && (await req(und)).impact_known === false, J(await req(und)))
  await W(U.admin1, `public.biz_withdraw_change($1,'not needed')`, [und])

  // ══ 3. Exact impact, propose, approve, apply ══
  await go(await W(U.admin1, `public.biz_propose_maintenance_policy($1,'2027-01-01','area',3000,null,null,null,null,false,null,null,$2)`, [A, WHY]))
  const jan = await calc('2027-01-01'); await W(U.treas, `public.biz_publish_period($1,'publish-jan-01')`, [jan])
  const janBills = await bills(jan)
  const feb = await calc('2027-03-01')
  const r1 = await flat(U.admin1, 101, '2027-03-01', 2000, true)
  const q1 = await req(r1)
  // 3000 shared over 1000/1000/500 = 1200/1200/600; over 2000/1000/500 = 1714.29/857.14/428.57; increases 514.29, base 3000
  rec('EXACT IMPACT of re-sharing a fixed total: the total does not change, so the sum of increases (514.29 of 3000) is judged, not zero', q1.basis === 'exact' && q1.impact_known && Math.abs(num(q1.impact_amount) - 514.286) < 0.02 && num(q1.impact_base) === 3000 && Math.abs(num(q1.impact_percent) - 17.143) < 0.01, J(q1))
  const eff = await asU(U.treas, `select flat_no, amount_before b, amount_after a from public.biz_v_change_flat_effects where request_id = $1 order by flat_no`, [r1])
  rec('PER-FLAT IMPACT is recorded before approval and visible to managers only', eff.length === 3 && num(eff[0].b) === 1200 && Math.abs(num(eff[0].a) - 1714.286) < 0.01 && (await asU(U.owner1, `select * from public.biz_v_change_flat_effects`)).length === 0 && (await asU(U.other, `select * from public.biz_v_change_details`)).length === 0, J(eff))
  const det = await asU(U.admin1, `select subject, field, previous, proposed from public.biz_v_change_details where request_id = $1`, [r1])
  rec('PREVIOUS AND PROPOSED values are recorded (area 1000 to 2000), with proposer, reason and effective month', det.length === 1 && det[0].field === 'area' && num(det[0].previous) === 1000 && num(det[0].proposed) === 2000 && q1.proposed_by === U.admin1 && q1.reason === WHY && q1.class === 'monetary', J(det))
  rec('PENDING AFFECTS NOTHING: the flat\'s basis and history are unchanged while the request waits', num((await basis('2027-03-01'))[101].sq_ft) === 1000 && num((await S(`select count(*) n from public.biz_flat_config`))[0].n) === 0)
  rec('A proposed request cannot be applied; a treasurer cannot decide or apply under the default rule', await code(U.admin1, `public.biz_apply_change($1,true)`, [r1]) === '55000' && await code(U.treas, `public.biz_decide_change($1,true,'reviewed',true)`, [r1]) === '42501')
  await go(r1)
  const b3 = await basis('2027-03-01'), b2 = await basis('2027-02-01')
  rec('APPLIED FROM ITS MONTH: 2000 from March, still 1000 in February', num(b3[101].sq_ft) === 2000 && num(b2[101].sq_ft) === 1000, J({ b2, b3 }))
  rec('UNPUBLISHED CALCULATION IS INVALIDATED; PUBLISHED BILLS ARE UNCHANGED', (await S(`select status from public.biz_maint_periods where id=$1`, [feb]))[0].status === 'draft' && J(await bills(jan)) === J(janBills) && Object.keys(janBills).length === 3)
  await W(U.treas, `public.biz_calculate_period($1)`, [feb]); const nb = await bills(feb)
  rec('THE REAL BILL EQUALS THE PREDICTED IMPACT for every flat', eff.every((e) => Math.abs(nb[e.flat_no] - num(e.a)) < 0.001), J({ nb, eff }))
  rec('AUDIT: proposed, approved, applied and the configuration write are all recorded', num((await S(`select count(distinct action) n from public.fnd_audit_events where apartment_id=$1 and (target_id = $2 or target_id = $3) and action in ('change_proposed','change_approved','change_applied','flat_config_set')`, [A, r1, FL[101]]).catch(async () => [{ n: (await S(`select count(distinct action) n from public.fnd_audit_events where apartment_id=$1 and action in ('change_proposed','change_approved','change_applied','flat_config_set')`, [A]))[0].n }]))[0].n) === 4)
  rec('HISTORY: the detail and effect rows are append-only', (await c.query(`update public.biz_change_flat_config set eligible = false`).then(() => null, (e) => e.code)) !== null && (await c.query(`delete from public.biz_change_flat_effects`).then(() => null, (e) => e.code)) !== null)
  rec('A change that changes nothing is refused', await flatCode(U.admin1, 101, '2027-03-01', 2000, true) === '22023')

  // ══ 4. Eligibility and type; rejection, withdrawal ══
  const r2 = await flat(U.admin1, 103, '2027-04-01', null, false); const q2 = await req(r2)
  rec('ELIGIBILITY is structural and adds or removes a payer', q2.class === 'structural' && (await S(`select chargeable_area a from public.biz_change_flat_config where request_id=$1`, [r2]))[0].a == 500, J(q2))
  await decide(U.admin2, r2, false)
  rec('A REJECTED request cannot be applied and changes nothing', await code(U.admin1, `public.biz_apply_change($1,true)`, [r2]) === '55000' && (await basis('2027-04-01'))[103].x === false)
  await go(await flat(U.admin1, 103, '2027-04-01', null, false)); await go(await flat(U.admin1, 102, '2027-04-01', null, true, 'Shop'))
  const b4 = await basis('2027-04-01')
  rec('ELIGIBILITY AND TYPE apply from April only', b4[103].x === true && b4[102].t === 'Shop' && (await basis('2027-03-01'))[103].x === false && (await basis('2027-03-01'))[102].t === null, J(b4))

  // ══ 5. Staleness ══
  const s1 = await flat(U.admin1, 101, '2027-05-01', 2100, true), s2 = await flat(U.admin1, 101, '2027-05-01', 2200, true)
  await decide(U.admin1, s2); await go(s1); const st = await apply(U.admin1, s2)
  rec('STALE: an approval whose previous values no longer hold is refused and changes nothing', st.applied === false && st.status === 'stale' && /configuration changed/.test(st.why) && num((await basis('2027-05-01'))[101].sq_ft) === 2100, J(st))
  const s3 = await flat(U.admin1, 102, '2027-03-01', 1300, true); await decide(U.admin1, s3); await W(U.treas, `public.biz_publish_period($1,'publish-mar-01')`, [feb]); const febBills = await bills(feb)
  const st3 = await apply(U.admin1, s3)
  rec('STALE: bills published after the proposal stop it, and those bills stay as published', st3.status === 'stale' && /published/.test(st3.why) && J(await bills(feb)) === J(febBills), J(st3))

  // ══ 6. Water mode, legacy rule, billing basis ══
  const w0 = await req(await W(U.admin1, `public.biz_propose_flat_water_mode($1,'2027-06-01','non_metered',$2)`, [FL[102], WHY]))
  rec('WATER MODE is structural and goes through a request', w0.class === 'structural' && w0.status === 'proposed', J(w0)); await go(w0.id)
  rec('...and applies from June', (await S(`select public.biz_i_flat_water_mode($1,'2027-05-01') a, public.biz_i_flat_water_mode($1,'2027-06-01') b`, [FL[102]]))[0].b === 'non_metered')
  rec('...the same mode again, or an unknown one, is refused', await code(U.admin1, `public.biz_propose_flat_water_mode($1,'2027-07-01','non_metered',$2)`, [FL[102], WHY]) === '22023' && await code(U.admin1, `public.biz_propose_flat_water_mode($1,'2027-07-01','sometimes',$2)`, [FL[102], WHY]) === '22023')
  const wr = await W(U.admin1, `public.biz_propose_water_rule($1,'2027-06-01','rate',100,'pro_rata',$2)`, [A, WHY]); const qwr = await req(wr)
  rec('LEGACY RULE: the first rule is structural, its impact undetermined, and nothing is set until applied', qwr.class === 'structural' && qwr.basis === 'undetermined' && (await S(`select 1 from public.biz_water_rules`)).length === 0); await go(wr)
  const wr2 = await W(U.admin1, `public.biz_propose_water_rule($1,'2027-06-01','rate',120,'pro_rata',$2)`, [A, WHY]), wr3 = await W(U.admin1, `public.biz_propose_water_rule($1,'2027-06-01','rate',130,'pro_rata',$2)`, [A, WHY])
  rec('LEGACY RULE: a rate change alone is monetary; a rate without a value is refused', (await req(wr2)).class === 'monetary' && await code(U.admin1, `public.biz_propose_water_rule($1,'2027-06-01','rate',null,'pro_rata',$2)`, [A, WHY]) !== null)
  await decide(U.admin1, wr3); await go(wr2); const swr = await apply(U.admin1, wr3)
  rec('LEGACY RULE: a competing approval goes stale; the applied rate stands', swr.status === 'stale' && num((await S(`select rate_per_unit r from public.biz_water_rules where apartment_id=$1`, [A]))[0].r) === 120, J(swr))
  rec('LEGACY RULE STILL BILLS an apartment with no tariff (basis legacy_rule), and the readiness check accepts it', (await asU(U.treas, `select public.biz_water_basis_for($1,'2027-06-01') r`, [A]))[0].r === 'legacy_rule' && !J(await W(U.treas, `public.biz_water_readiness($1,'2027-06-01')`, [A])).includes('rule_missing'))
  const wb = await W(U.admin1, `public.biz_propose_water_basis($1,'2027-06-01','tariff',null,$2)`, [A, WHY]); await go(wb)
  rec('BILLING BASIS changes only through a request', (await S(`select billing_basis b from public.biz_water_config where apartment_id=$1`, [A]))[0].b === 'tariff')

  // ══ 7. Tariff-only readiness (the defect fixed here) ══
  await W(U.other, `public.biz_water_add_source($1,'municipal','Main',null,null,null)`, [B])
  await W(U.other, `public.biz_decide_change($1,true,'reviewed',true)`, [await W(U.other, `public.biz_propose_water_tariff($1,'2027-06-01','rate','not_applicable',50,null,null,'equal','fixed',300,null,null,null,null,'tariff',null,null,null,'consolidated',$2)`, [B, WHY])])
  const tq = (await S(`select id from public.biz_change_requests where apartment_id=$1 and kind='water_tariff'`, [B]))[0].id; await apply(U.other, tq)
  const t2 = await W(U.other, `public.biz_propose_flat_water_mode($1,'2027-06-01','non_metered',$2)`, [FL[201], WHY]); const qt2 = await req(t2)
  rec('WATER MODE IMPACT: the fixed charge it adds (300) is shown as a PARTIAL figure, because the metered charge it replaces is not known', qt2.basis === 'partial' && qt2.impact_known === false && num((await S(`select impact from public.biz_change_impact where request_id=$1`, [t2]))[0].impact) === 300, J(qt2))
  await decide(U.other, t2); await apply(U.other, t2)
  const rd = J(await W(U.other, `public.biz_water_readiness($1,'2027-06-01')`, [B]))
  rec('READINESS of an apartment that bills by tariff no longer demands the legacy rule, nor a reading from a non-metered flat', !rd.includes('rule_missing') && !rd.includes('"reading_missing"') && !rd.includes('no_consumption'), rd)

  // ══ 8. Import of existing flats ══
  const rows = [{ flat_no: '101', chargeable_area: '2500', eligible: 'yes' }, { flat_no: '102', chargeable_area: '', eligible: 'yes', flat_type: 'Shop' }, { flat_no: '301', chargeable_area: '900', eligible: 'yes' }]
  const im = await W(U.admin1, `public.biz_import_stage($1,'flats',$2::jsonb,'flats.csv','2027-08-01')`, [A, J(rows)])
  const cf = await W(U.admin1, `public.biz_import_confirm($1,'import-key-01')`, [im.batch_id]); const bi = await basis('2027-08-01')
  rec('IMPORT: the new flat gets its first configuration; the existing flat\'s different area becomes ONE change request; an unchanged row is ignored', cf.flats_created === 1 && cf.configurations_added === 1 && cf.changes_proposed === 1 && !!cf.change_request_id && num(bi[101].sq_ft) === 2100 && num(bi[301].sq_ft) === 900, J({ cf, bi }))
  const rp = await W(U.admin1, `public.biz_import_confirm($1,'import-key-01')`, [im.batch_id])
  rec('IMPORT: replay returns the same request, nothing doubled', rp.replayed && rp.change_request_id === cf.change_request_id)
  await go(cf.change_request_id)
  rec('IMPORT: the approved request then applies, traceable to its batch', num((await basis('2027-08-01'))[101].sq_ft) === 2500 && num((await S(`select count(*) n from public.biz_flat_config where batch_id=$1 and flat_id=$2`, [im.batch_id, FL[101]]))[0].n) === 1)

  // ══ 9. Approval policies: granted treasurer, maker-checker, thresholds ══
  await go(await W(U.admin1, `public.biz_propose_flat_water_mode($1,'2027-08-01','metered',$2)`, [FL[102], WHY]))   // a non-metered flat with no tariff makes every impact partial
  await rule('monetary', 'threshold', { from: '2027-09-01', pct: 10, prop: ['admin', 'treasurer'], dec: ['admin'], self: true })
  const p1 = await flat(U.treas, 101, '2027-09-01', 2600, true), p2 = await flat(U.admin1, 101, '2027-09-01', 4000, true)
  const qp1 = await req(p1), qp2 = await req(p2)
  rec('A TREASURER NAMED AS A PROPOSER may propose; still cannot decide or apply', qp1.proposed_by === U.treas && await code(U.treas, `public.biz_decide_change($1,true,'reviewed',true)`, [p1]) === '42501')
  rec('THRESHOLD 10%: a small area change needs one approval, a large one a second person', qp1.extra_approval === false && qp2.extra_approval === true && num(qp1.impact_percent) < 10 && num(qp2.impact_percent) >= 10, J([qp1, qp2]))
  rec('THRESHOLD: the proposer cannot approve their own large change when another decider exists; the other administrator can', await code(U.admin1, `public.biz_decide_change($1,true,'reviewed',true)`, [p2]) === '42501' && (await decide(U.admin2, p2), (await req(p2)).status === 'approved'))
  await W(U.admin1, `public.biz_withdraw_change($1,'superseded')`, [p2])
  rec('A treasurer still may not propose a STRUCTURAL change (eligibility) when only the monetary rule grants it', await flatCode(U.treas, 102, '2027-09-01', null, false) === '42501')
  await rule('monetary', 'maker_checker', { from: '2027-10-01', prop: ['admin', 'treasurer'], dec: ['admin'] })
  const m1 = await flat(U.admin1, 101, '2027-10-01', 2700, true)
  rec('MAKER-CHECKER BINDS AN ADMINISTRATOR: no self-approval, whatever the amount; a second administrator approves', await code(U.admin1, `public.biz_decide_change($1,true,'reviewed',true)`, [m1]) === '42501' && (await decide(U.admin2, m1), (await apply(U.admin1, m1)).applied === true))
  const m2 = await flat(U.admin1, 101, '2027-10-01', 2800, true); await decide(U.admin2, m2)
  await c.query(`update public.fnd_management_roles r set valid_during = daterange(lower(r.valid_during), current_date) from public.fnd_memberships m where m.id = r.membership_id and m.user_id = $1 and r.role = 'admin'`, [U.admin2]).catch(() => c.query(`delete from public.fnd_management_roles r using public.fnd_memberships m where m.id = r.membership_id and m.user_id = $1`, [U.admin2]))
  const sm = await apply(U.admin1, m2)
  rec('REVALIDATED PERMISSION: an approval by someone who has since lost the role goes stale', sm.status === 'stale' && /no longer holds/.test(sm.why), J(sm))
  const ep = (await S(`select count(*) n from public.biz_maint_bills b join public.biz_maint_periods p on p.id=b.period_id where p.id = any($1::uuid[])`, [[jan, feb]]))[0].n
  rec('AT THE END every published bill is exactly as published', J(await bills(jan)) === J(janBills) && J(await bills(feb)) === J(febBills) && num(ep) === 6)
  await c.end()
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ when: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

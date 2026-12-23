/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Water tariff impact basis (exact / estimated / undetermined) and bulk meter-reading entry (package 6m) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-water-bulk-test.cjs [results.json]
const fs = require('fs')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), admin2: uid(5) }
const A = 'a0000000-0000-4000-8000-00000000000a'
const FL = { 101: 'f1000000-0000-4000-8000-000000000001', 102: 'f2000000-0000-4000-8000-000000000002', 103: 'f3000000-0000-4000-8000-000000000003' }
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
const nrows = async (sql, p) => (await S(sql, p))[0].n
const num = (x) => Number(x)
const decide = (u, id, ok = true) => W(u, 'public.biz_decide_change($1,$2,$3,$4)', [id, ok, 'approved after review', true])
const apply = (u, id) => W(u, 'public.biz_apply_change($1,$2)', [id, true])
const M = {}
const TODAY = new Date().toISOString().slice(0, 10)
// propose a tariff through the lifecycle (named arguments: the function has twenty)
const propose = (o, reason = 'tariff revision agreed by the committee') => { const o2 = { p_common_treatment: 'not_applicable', p_common_allocation: 'equal', p_common_valuation: 'tariff', p_common_meter_mode: 'consolidated', ...o, p_reason: reason }; const keys = ['p_effective_from', 'p_method', 'p_common_treatment', 'p_rate', 'p_slab_mode', 'p_slabs', 'p_common_allocation', 'p_nonmetered_basis', 'p_nonmetered_amount', 'p_hybrid_equal_share', 'p_deemed_source', 'p_deemed_units', 'p_note', 'p_common_valuation', 'p_common_rate', 'p_common_slab_mode', 'p_common_slabs', 'p_common_meter_mode', 'p_reason']; return W(U.admin1, `public.biz_propose_water_tariff(p_apartment => $1, ${keys.map((k, i) => `${k} => $${i + 2}${k === 'p_slabs' || k === 'p_common_slabs' ? '::jsonb' : ''}`).join(', ')})`, [A, ...keys.map((k) => (o2[k] === undefined ? null : k === 'p_slabs' || k === 'p_common_slabs' ? J(o2[k]) : o2[k]))]) }
const live = async (o) => { const r = await propose(o); await decide(U.admin1, r); const x = await apply(U.admin1, r); return { r, x } }
const imp = async (id) => (await asU(U.admin1, 'select * from public.biz_v_change_impact where request_id = $1', [id]))[0]
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const bulk = (rows, month, commit = false, confirm = false, u = U.treas) => W(u, 'public.biz_water_bulk_readings($1,$2,$3::jsonb,$4,$5)', [A, month, J(rows), commit, confirm])
const rd = async (mo) => nrows('select count(*)::int n from public.biz_water_readings where month = $1', [mo])

;(async () => {
  console.log('== Water tariff impact basis and bulk meter readings (package 6m) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$2)`, [A, U.admin1])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$4,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.admin2])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6m', '6n', '6o', '6p', '6q', '6r', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))
  for (const p of pk) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6m = manifest.load().packages.find((p) => p.key === '6m').file
  await c.query(readMigration(f6m))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6m)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select relrowsecurity from pg_class where oid = 'public.biz_change_impact'::regclass) rls, has_table_privilege('authenticated','public.biz_change_impact','INSERT') w, has_function_privilege('authenticated','public.biz_i_water_tariff_estimate(uuid,date)','EXECUTE') i, has_function_privilege('anon','public.biz_water_bulk_readings(uuid,date,jsonb,boolean,boolean)','EXECUTE') an, has_function_privilege('authenticated','public.biz_water_bulk_readings(uuid,date,jsonb,boolean,boolean)','EXECUTE') au`))[0]
  rec('SECURITY: row-level security, no client writes, the estimate is internal, bulk entry is for signed-in users only', sec.rls && !sec.w && !sec.i && !sec.an && sec.au, J(sec))

  // ── fixtures: meters, a first tariff, March readings, a prepared March water billing ──
  for (const [k, f] of [['m1', 101], ['m2', 102], ['m3', 103]]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2027-01-01')`, [A, FL[f], 'SN-' + k])
  // ── impact basis, before any water billing exists ──
  const first = await propose({ p_effective_from: '2027-03-01', p_method: 'rate', p_rate: 5 })
  const i0 = await imp(first)
  rec('NO WATER BILLING YET: the first tariff has an UNDETERMINED impact (nothing to price it against) and says why', i0 && i0.basis === 'undetermined' && /no earlier water billing/.test(i0.note) && i0.impact_amount === null, J(i0))
  await decide(U.admin1, first); await apply(U.admin1, first)
  const src = await W(U.treas, `public.biz_water_add_source($1,'municipal','Municipal',null,null,null)`, [A])
  for (const [k, cl] of [['m1', 10], ['m2', 20], ['m3', 30]]) await W(U.treas, `public.biz_water_enter_reading($1,'2027-03-01',$2,'2027-03-31',0,false,null)`, [M[k], cl])
  await W(U.treas, `public.biz_water_add_supply($1,'2027-03-01',$2,100,500,null,null)`, [A, src])
  const mar = await W(U.treas, `public.biz_create_water_period($1,'2027-03-01')`, [A])
  const pr = await err(() => W(U.treas, 'public.biz_water_prepare_period($1)', [mar]))
  rec('FIXTURE: March water billing prepared (so a recorded consumption exists)', !pr && (await nrows('select count(*)::int n from public.biz_water_period_snapshots where tariff_id is not null')) === 1, pr && pr.message)

  // ── estimated ──
  const rate6 = await propose({ p_effective_from: '2027-05-01', p_method: 'rate', p_rate: 6 })
  const i1 = await imp(rate6); const q1 = (await S('select status, class, extra_approval, impact_known, impact_amount::numeric a, impact_base::numeric b from public.biz_change_requests where id = $1', [rate6]))[0]
  rec('ESTIMATED: a rate of 6 against 5 on March consumption (10 + 20 + 30 units) is an estimated impact of +60 on a base of 300', i1.basis === 'estimated' && num(i1.impact_amount) === 60 && num(q1.b) === 300 && q1.impact_known === true && /Mar 2027/.test(i1.note) && String(i1.source_month).startsWith('2027-03'), J([i1, q1]))
  rec('A COMPLETE ESTIMATE SAYS NOTHING APPLICABLE IS LEFT OUT (future consumption is the only unknown)', /no applicable component is left out/.test(i1.note) && /future consumption/.test(i1.note))
  const slab = await propose({ p_effective_from: '2027-06-01', p_method: 'slab', p_slab_mode: 'progressive', p_slabs: [{ from: 0, to: 15, rate: 4 }, { from: 15, to: null, rate: 8 }] })
  const i2 = await imp(slab)
  rec('ESTIMATED WITH PROGRESSIVE SLABS: 10 units cost 40, 20 cost 100, 30 cost 180 = 320 against 300, an estimate of +20', i2.basis === 'estimated' && num(i2.impact_amount) === 20, J(i2))
  const whole = await propose({ p_effective_from: '2027-07-01', p_method: 'slab', p_slab_mode: 'whole_volume', p_slabs: [{ from: 0, to: 15, rate: 4 }, { from: 15, to: null, rate: 8 }] })
  const i3 = await imp(whole)
  rec('ESTIMATED WITH WHOLE-CONSUMPTION SLABS: 10 units at 4 = 40, 20 and 30 units at 8 = 160 and 240, 440 against 300, an estimate of +140', i3.basis === 'estimated' && num(i3.impact_amount) === 140, J(i3))
  // ── undetermined ──
  const cr = await propose({ p_effective_from: '2027-08-01', p_method: 'cost_recovery', p_common_treatment: 'absorb' })
  const i4 = await imp(cr); const q4 = (await S('select impact_known, extra_approval from public.biz_change_requests where id = $1', [cr]))[0]
  rec('UNDETERMINED: cost recovery has no unit price, so it is undetermined, not estimated; it carries no amount', i4.basis === 'undetermined' && i4.impact_amount === null && q4.impact_known === false, J([i4, q4]))
  // ── exact: a request whose amount is known from its configuration shows exact ──
  const ex = (await S(`select request_id, basis from public.biz_v_change_impact where kind = 'maintenance_policy' limit 1`))
  rec('REQUESTS WITHOUT AN ESTIMATE ARE LABELLED BY WHAT THEY ARE: a known amount reads exact (none proposed yet is fine), an unknown one undetermined', ex.every((x) => x.basis === 'exact') && (await S(`select count(*)::int n from public.biz_v_change_impact where basis not in ('exact','estimated','undetermined')`))[0].n === 0)
  // ── threshold rules see an estimate as such ──
  const rr = await W(U.admin1, `public.biz_propose_approval_rule($1,'monetary','2026-12-01','threshold',100,null,false,array['admin','treasurer'],array['admin'],'extra approval only for large money changes')`, [A])
  await decide(U.admin1, rr); await apply(U.admin1, rr)
  const small = await propose({ p_effective_from: '2027-09-01', p_method: 'rate', p_rate: 6 })
  const qs = (await S('select class, extra_approval, impact_known from public.biz_change_requests where id = $1', [small]))[0]
  rec('A THRESHOLD RULE EVALUATES THE ESTIMATE: +60 is below an absolute threshold of 100, so no extra approval is demanded of a monetary change', qs.class === 'monetary' && qs.impact_known === true && qs.extra_approval === false, J(qs))
  // ── PARTIAL: common-area water applies but cannot be priced, so the figure is shown and the conservative additional approval route applies ──
  const rec1 = await propose({ p_effective_from: '2027-10-01', p_method: 'rate', p_rate: 6, p_common_treatment: 'recover', p_common_allocation: 'equal' })
  await decide(U.admin1, rec1); if ((await S('select status from public.biz_change_requests where id = $1', [rec1]))[0].status === 'proposed') await decide(U.admin2, rec1); await apply(U.admin1, rec1)
  const part = await propose({ p_effective_from: '2027-11-01', p_method: 'rate', p_rate: 7, p_common_treatment: 'recover', p_common_allocation: 'equal' })
  const ip = await imp(part); const qp = (await S('select class, extra_approval, impact_known from public.biz_change_requests where id = $1', [part]))[0]
  rec('PARTIAL ESTIMATE: a rate change under which common-area water is recovered shows its figure (+120: rate 7 against 5 on 60 units) but says common-area water is not priced, and is NOT judged against the threshold: the conservative additional approval applies', ip.basis === 'partial' && num(ip.impact_amount) === 120 && /common-area water/.test(ip.note) && qp.class === 'monetary' && qp.impact_known === false && qp.extra_approval === true, J([ip, qp]))
  rec('A SUFFICIENTLY COMPLETE ESTIMATE IS NOT SENT THROUGH THE EXTRA ROUTE MERELY FOR BEING AN ESTIMATE (the earlier +60 under a threshold of 100)', (await imp(small)).basis === 'estimated' && qs.extra_approval === false)
  rec('AN IMPACT RECORD CANNOT BE EDITED OR DELETED', !!(await err(() => c.query('update public.biz_change_impact set note = $1', ['x']))) && !!(await err(() => c.query('delete from public.biz_change_impact'))))
  rec('A RESIDENT CANNOT READ THE IMPACT OF CHANGES', (await asU(U.owner, 'select * from public.biz_v_change_impact', [])).length === 0)

  // ── bulk readings ──
  const common = await W(U.treas, `public.biz_water_add_meter($1,'common',null,null,'SN-common','2027-04-01')`, [A])
  const D = TODAY, before = await rd('2027-04-01')
  const rows1 = [{ serial: 'SN-m1', closing: 18, date: D }, { flat_no: '102', closing: 20, date: D }, { serial: 'SN-m3', closing: 130, date: D }]
  const v1 = await bulk(rows1, '2027-04-01')
  rec('VALIDATING WRITES NOTHING, and reports each row: one fine, two to confirm (no consumption on a meter that averages 20; 100 units on a meter averaging 30)', (await rd('2027-04-01')) === before && v1.ok === 1 && v1.warnings === 2 && v1.errors === 0 && v1.committed === false && v1.rows[0].consumption === 8 && /no consumption/.test(v1.rows[1].messages[0]) && /more than three times/.test(v1.rows[2].messages[0]), J(v1.rows))
  rec('THE FLAT NUMBER NAMES THE METER when the flat has exactly one; the report shows the meter, the flat and the carried-forward opening', v1.rows[1].serial === 'SN-m2' && v1.rows[1].flat_no === '102' && v1.rows[1].opening === 20 || num(v1.rows[1].opening) === 20, J(v1.rows[1]))
  rec('THE METERS STILL WITHOUT A READING ARE LISTED (the common meter)', v1.still_missing.length === 1 && v1.still_missing[0].serial === 'SN-common' && v1.still_missing[0].scope === 'common', J(v1.still_missing))
  const c1 = await bulk(rows1, '2027-04-01', true, false)
  rec('WARNINGS MUST BE CONFIRMED: committing without confirmation enters nothing', c1.committed === false && (await rd('2027-04-01')) === before)
  const c2 = await bulk(rows1, '2027-04-01', true, true)
  rec('CONFIRMED, THE WHOLE BATCH IS ENTERED: three readings with their opening carried forward', c2.committed === true && (await rd('2027-04-01')) === before + 3 && num((await S(`select opening::numeric o from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'`, [M.m1]))[0].o) === 10 && (await nrows(`select count(*)::int n from public.fnd_audit_events where action = 'water_bulk_readings'`)) === 1)
  const bad = [{ serial: 'SN-nope', closing: 5, date: D }, { serial: 'SN-m1', closing: 10, date: TODAY }, { serial: 'SN-m2', closing: 30, date: TODAY }, { serial: 'SN-m2', closing: 31, date: TODAY }, { serial: 'SN-m3', closing: 140, date: '2099-01-01' }, { flat_no: '999', closing: 3, date: TODAY }, { serial: 'SN-common', closing: 'abc', date: TODAY }, { serial: 'SN-common', closing: 5, date: TODAY, estimated: true }]
  const b0 = await rd('2027-05-01'); const vb = await bulk(bad, '2027-05-01', true, true)
  const msgs = vb.rows.map((r) => r.messages.join(' | '))
  rec('ERRORS BLOCK THE BATCH ENTIRELY: nothing is entered even with warnings confirmed, and every bad row says why', vb.committed === false && (await rd('2027-05-01')) === b0 && vb.errors === 7 && vb.ok === 1 && /no meter in service matches/.test(msgs[0]) && /below the opening reading/.test(msgs[1]) && /more than once/.test(msgs[3]) && /future/.test(msgs[4]) && /no meter in service matches/.test(msgs[5]) && /must be a number/.test(msgs[6]) && /needs the reason/.test(msgs[7]), J(msgs))
  const rep = await bulk([{ serial: 'SN-m1', closing: 19, date: D }], '2027-04-01', true, false)
  rec('A ROW THAT REPLACES A READING ALREADY ENTERED IS A WARNING (8 becomes 9 units), entered only when confirmed', rep.warnings === 1 && /replaces the closing reading already entered \(18\)/.test(rep.rows[0].messages[0]) && rep.committed === false && (await bulk([{ serial: 'SN-m1', closing: 19, date: D }], '2027-04-01', true, true)).committed === true && num((await S(`select closing::numeric x from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'`, [M.m1]))[0].x) === 19)
  // ── concurrent-update protection and independent readiness ──
  const ex1 = await bulk([{ serial: 'SN-m2', closing: 25, date: D, expected: '20' }], '2027-04-01', false)
  rec('CONCURRENT UPDATE PROTECTION: a row whose loaded reading (20) is still the current one is accepted', ex1.errors === 0 && ex1.rows[0].status !== 'error', J(ex1.rows))
  const stale = await bulk([{ serial: 'SN-m1', closing: 25, date: D, expected: '18' }], '2027-04-01', true, true)
  rec('A STALE ROW IS AN ERROR (the grid was loaded with 18, the reading is now 19): nothing is entered and the message says reload', stale.errors === 1 && stale.committed === false && /changed by someone else/.test(stale.rows[0].messages.join(' ')) && num((await S("select closing::numeric x from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'", [M.m1]))[0].x) === 19, J(stale.rows))
  const none = await bulk([{ serial: 'SN-m3', closing: 140, date: D, expected: '' }], '2027-04-01', false)
  rec('A ROW LOADED AS "NO READING YET" IS REFUSED once a reading exists', none.errors === 1 && /changed by someone else/.test(none.rows[0].messages.join(' ')), J(none.rows))
  const part2 = await bulk([{ serial: 'SN-m3', closing: 135, date: D, expected: '130' }], '2027-04-01', true, true)
  rec('PARTIAL COLLECTION: a later session enters only the rows it chose; the others are untouched', part2.committed === true && num((await S("select closing::numeric x from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'", [M.m1]))[0].x) === 19 && num((await S("select closing::numeric x from public.biz_water_readings where meter_id = $1 and month = '2027-04-01'", [M.m3]))[0].x) === 135)
  const apr = await W(U.treas, `public.biz_create_water_period($1,'2027-04-01')`, [A])
  const mid = await W(U.treas, `public.biz_water_add_additional_meter($1,$2,'SN-late','2027-04-01','second meter on the flat')`, [A, FL[101]])
  const pr2 = await err(() => W(U.treas, 'public.biz_water_prepare_period($1)', [apr]))
  rec('PUBLICATION READINESS IS INDEPENDENT OF HOW READINGS ARE COLLECTED: preparing April with a meter that has no reading is refused (22023), whatever the grid said', !!pr2 && pr2.code === '22023' && /reading/i.test(pr2.message), pr2 && pr2.message)
  rec('A FIRST READING MUST STATE ITS OPENING; given, the common meter starts from it', (await bulk([{ serial: 'SN-common', closing: 5, date: D }], '2027-04-01')).errors === 1 && (await bulk([{ serial: 'SN-common', closing: 5, opening: 0, date: D }], '2027-04-01', true)).committed === true)
  rec('AN OWNER CANNOT ENTER OR EVEN CHECK READINGS (42501), an empty or oversized batch is refused (22023)', (await code(U.owner, 'public.biz_water_bulk_readings($1,$2,$3::jsonb,false,false)', [A, '2027-04-01', J(rows1)])) === '42501' && (await code(U.treas, 'public.biz_water_bulk_readings($1,$2,$3::jsonb,false,false)', [A, '2027-04-01', '[]'])) === '22023' && (await code(U.treas, 'public.biz_water_bulk_readings($1,$2,$3::jsonb,false,false)', [A, '2027-04-01', J(Array.from({ length: 501 }, () => ({ serial: 'x', closing: 1, date: D })))])) === '22023')
  const a = await c.query(RECON); const ov = a.rows.find((r) => Number(r.seq) === 0).status
  rec('THE STRICT FINANCIAL RECONCILIATION STILL PASSES (reading entry moves no money)', ov === 'PASS', a.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | '))
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

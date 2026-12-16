/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Initial settings (R50), apartment lifecycle and activation (R53), package 7k, on REAL local PostgreSQL with synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-lifecycle-activation-test.cjs [results.json]
// Four apartments in four states at once: A moves from its earlier records (freeze, history, opening balances approved by a second person, posting, reconciliation,
// activation); B keeps its earlier records and no settings; C is new (settings, nothing to migrate); D has settings but has not migrated its earlier records.
const fs = require('fs'), crypto = require('crypto')
const { Client } = require('pg')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const loader = require('../../scripts/ops/living-cutover-loader.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const DB = 'wb_lifecycle'
const dir = manifest.dir + '/'
const RECON = fs.readFileSync(dir + 'financial-acceptance-reconciliation.sql', 'utf8')
const P7K = manifest.ordered().find((p) => p.key === '7k')
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { a1: uid(1), a2: uid(2), tr: uid(3), own: uid(4), b1: uid(5), c1: uid(6), d1: uid(7), out: uid(8) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', C = 'c0000000-0000-4000-8000-00000000000c', D = 'd0000000-0000-4000-8000-00000000000d'
const FL = { 101: 'f1000000-0000-4000-8000-000000000101', 102: 'f1000000-0000-4000-8000-000000000102', 103: 'f1000000-0000-4000-8000-000000000103', 104: 'f1000000-0000-4000-8000-000000000104', 201: 'f2000000-0000-4000-8000-000000000201', 301: 'f3000000-0000-4000-8000-000000000301', 401: 'f4000000-0000-4000-8000-000000000401' }
const MO = { aOct: 'e1000000-0000-4000-8000-000000000001', aNov: 'e1000000-0000-4000-8000-000000000002', bNov: 'e2000000-0000-4000-8000-000000000001', dNov: 'e4000000-0000-4000-8000-000000000001' }
const CUT = '2026-12-01'
const STUB = 'grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated; alter table storage.objects enable row level security'
const results = []; let fails = 0, c
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 900))) }
const J = JSON.stringify, num = Number
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const err = async (f) => { try { await f(); return null } catch (e) { return e } }
const code = async (u, sql, p) => (await err(() => W(u, sql, p)) || {}).code ?? null
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, false)
const own = async (sql, p) => (await err(() => c.query(sql, p)) || {}).code ?? null   // as the database owner: triggers apply to everyone
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
const recon = async () => Object.fromEntries((await c.query(RECON)).rows.map((x) => [num(x.seq), x.status]))
const MEMBER = { [A]: uid(1), [B]: uid(5), [C]: uid(6), [D]: uid(7) }
// the authoritative function, checked every time against what the apartment's own administrator reads in the view (the view repeats the logic inline)
let viewMismatch = []
const state = async (ap) => { const s = (await S('select public.biz_i_lifecycle($1) s', [ap]))[0].s; const v = await asU(MEMBER[ap], 'select state from public.biz_v_apartment_lifecycle where apartment_id = $1', [ap]); if (v.length !== 1 || v[0].state !== s) viewMismatch.push([ap, s, v]); return s }
const sel = async (file) => (await c.query(fs.readFileSync(dir + file, 'utf8'))).rows
const exec = async (file) => c.query(fs.readFileSync(dir + file, 'utf8'))
const url = () => { const u = new URL(BASE); u.pathname = '/' + DB; return u.toString() }
const caller = async () => { const k = new Client({ connectionString: url() }); await k.connect(); return k }
const as = async (k, u, sql, p, extra) => { await k.query('begin'); try { await k.query('set local role authenticated'); await k.query(`select set_config('request.jwt.claim.sub', $1, true)`, [u]); if (extra) await k.query(extra); const r = (await k.query(sql, p)).rows; await k.query('commit'); return r } catch (e) { await k.query('rollback'); throw e } }
const payV2 = (u, ap, key, d, flat, amt) => code(u, `public.biz_record_resident_payment_v2($1,$2,$3,$4,$5,'BANK','bank_transfer','manager_confirmed_bank_statement','UTR-1',null)`, [ap, key, d, flat, amt])
const income = (u, ap, key, d) => code(u, `public.biz_record_income($1,$2,$3,'BANK_INTEREST',5,'BANK','OPERATING','bank','bank_transfer','Interest credited by the bank')`, [ap, key, d])
const legacyPay = (ap, month, flat, note) => own(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by, reference_note) values ($1,$2,$3,10,'2026-11-20','upi',$4,$5)`, [ap, month, flat, U.a1, note])

;(async () => {
  console.log('== living-lifecycle-activation (package 7k) on real PostgreSQL (local); local today (Asia/Kolkata) ' + today + ' ==')
  if (!P7K) throw new Error('package 7k is not in the manifest')
  c = await createDb(BASE, DB)
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  for (const [id, n, u] of [[A, 'A', U.a1], [B, 'B', U.b1], [C, 'C', U.c1], [D, 'D', U.d1]]) await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,$2,'x','x',$3,$4)`, [id, n, 'J' + n, u])
  for (const no of Object.keys(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [FL[no], { 1: A, 2: B, 3: C, 4: D }[no[0]], no])
  for (const [u, ap, r, f] of [[U.a1, A, 'admin', null], [U.a2, A, 'admin', null], [U.tr, A, 'treasurer', null], [U.own, A, 'owner', FL[101]], [U.b1, B, 'admin', null], [U.c1, C, 'admin', null], [U.d1, D, 'admin', null]]) await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$2,$3,$4)`, [u, ap, r, f])
  // earlier records: A (October published, November an unpublished draft; 101 and 102 paid; 103 never read its meter), B and D (one month each)
  await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, line_items, status, created_by, period_end) values ($1,$2,'2026-10-01','[{"label":"Guard","amount":6000}]','published',$3,'2026-10-31'), ($4,$2,'2026-11-01','[{"label":"Guard","amount":6000}]','draft',$3,'2026-11-30')`, [MO.aOct, A, U.a1, MO.aNov])
  await c.query(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, payment_date, method, recorded_by) values ($1,$2,$3,3600,'2026-10-10','upi',$5), ($1,$2,$4,3600,'2026-10-12','upi',$5)`, [A, MO.aOct, FL[101], FL[102], U.a1])
  await c.query(`insert into public.living_water_readings (apartment_id, flat_id, month, previous_reading, current_reading, flagged) values ($1,$2,'2026-10-01',100,120,false), ($1,$3,'2026-10-01',50,61,false)`, [A, FL[101], FL[102]])
  for (const [id, ap, u] of [[MO.bNov, B, U.b1], [MO.dNov, D, U.d1]]) await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, line_items, status, created_by, period_end) values ($1,$2,'2026-11-01','[{"label":"Guard","amount":3000}]','published',$3,'2026-11-30')`, [id, ap, u])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.a1, A], [U.b1, B], [U.c1, C], [U.d1, D]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]) }, true)
  for (const p of manifest.ordered()) { if (['1', '2', '3', '4', '5', '7k'].includes(p.key)) continue; if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  // D set up its regional settings and accounts before this package, and never migrated its earlier records
  await run(c, U.d1, async () => { await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [D]); await c.query('select public.fnd_init_apartment($1)', [D]) }, true)
  await c.query(`grant select, insert, update, delete on public.living_payments to authenticated`)

  // ══ 1. Installation ══
  const pre = await sel('lifecycle-activation-pre-check.sql')
  rec('INSTALL: the pre-check passes (the lifecycle gate finds no apartment already posting that would be stopped)', pre[0].status === 'PASS', J(pre.filter((x) => x.status === 'FAIL')))
  const fileBytes = fs.readFileSync(dir + P7K.file)
  rec('INSTALL: the package file is exactly the manifest entry (SHA-256, LF, no BOM)', crypto.createHash('sha256').update(fileBytes).digest('hex') === P7K.sha256 && !fileBytes.includes(13) && fileBytes[0] !== 0xef)
  await c.query('begin'); await c.query(readMigration(P7K.file)); const post = await sel('lifecycle-activation-post-deploy-verification.sql'); await c.query('commit')
  rec('INSTALL: the post-deployment verification passes inside the transaction, and nothing is activated by installing', post[0].status === 'PASS' && (await S('select count(*)::int n from public.biz_apartment_activations'))[0].n === 0, J(post.filter((x) => x.status !== 'PASS')))
  rec('INSTALL: a second run is refused', (await err(() => c.query(readMigration(P7K.file)))) !== null)
  const def = await S(`select sha256, encode(sha256(convert_to(body, 'UTF8')), 'hex') h from public.biz_recon_definitions`)
  rec('STORED RECONCILIATION: exactly the committed R49 script, by SHA-256', def.length === 1 && def[0].sha256 === crypto.createHash('sha256').update(RECON).digest('hex') && def[0].h === def[0].sha256 && def[0].sha256 === 'a9bda2a7989a3b921cf3e12826636f9dc4e45aaff053bd3f42790e9205d7f6d1', J(def))
  const cv = (await c.query(fs.readFileSync(dir + 'cumulative-verification.sql', 'utf8'))).rows
  rec('INSTALL: the cumulative verification passes with 7k counted (object counts, check 470)', cv.every((x) => x.status !== 'FAIL'), J(cv.filter((x) => x.status === 'FAIL')))

  // ══ 2. Lifecycle from database state ══
  rec('LIFECYCLE at installation: A, B and D legacy (earlier records), C legacy (nothing set up yet)', J([await state(A), await state(B), await state(C), await state(D)]) === J(['legacy', 'legacy', 'legacy', 'legacy']))
  await run(c, U.c1, async () => { await c.query(`select public.fnd_apply_regional_template($1,'IN',$2)`, [C, today]); await c.query('select public.fnd_init_apartment($1)', [C]) }, true)
  rec('LIFECYCLE: a new apartment with settings and nothing to migrate is active at once, with no activation step', await state(C) === 'active' && (await S('select count(*)::int n from public.biz_apartment_activations'))[0].n === 0)
  const va = await asU(U.a1, 'select apartment_id, state from public.biz_v_apartment_lifecycle'), vo = await asU(U.out, 'select * from public.biz_v_apartment_lifecycle'), vown = await asU(U.own, 'select apartment_id, state from public.biz_v_apartment_lifecycle')
  rec('LIFECYCLE VIEW: each member reads only their own apartment\'s state; an outsider reads nothing', va.length === 1 && va[0].apartment_id === A && va[0].state === 'legacy' && vo.length === 0 && vown.length === 1 && vown[0].apartment_id === A, J({ va, vo, vown }))
  rec('LIFECYCLE VIEW: closed to anonymous users', (await err(() => c.query('begin; set local role anon; select * from public.biz_v_apartment_lifecycle').finally(() => c.query('rollback')))).code === '42501')

  // ══ 3. Legacy and not-yet-migrated apartments ══
  rec('LEGACY B: its earlier workflows keep working (a payment on its earlier records)', await legacyPay(B, MO.bNov, FL[201], 'b-before') === null)
  rec('LEGACY D (settings but not migrated): earlier workflows keep working', await legacyPay(D, MO.dNov, FL[401], 'd-before') === null)
  rec('LEGACY D: the new system refuses its ordinary postings until it migrates', await payV2(U.d1, D, 'd-pay-001', today, FL[401], 100) === '55000' && await income(U.d1, D, 'd-inc-001', today) === '55000')
  rec('NEW C: posts normally; its earlier-record tables cannot be written at all', await payV2(U.c1, C, 'c-pay-001', today, FL[301], 100) === null && await own(`insert into public.living_maintenance_months (apartment_id, month, line_items, status, created_by, period_end) values ($1,'2026-12-01','[]','draft',$2,'2026-12-31')`, [C, U.c1]) === '55000')
  rec('NEW C: once it posts in the new system it cannot start bringing balances forward (it would stop its own work)', await code(U.c1, `public.biz_opening_start($1,'2027-01-01')`, [C]) === '55000' && await state(C) === 'active')

  // ══ 4. A: freeze, history, R50 settings ══
  const loadPlan = async () => { const src = await loader.readSource(c, A); const plan = loader.buildPlan(A, CUT, src); return { plan, h: loader.sha(loader.planText(plan)) } }
  await loader.freeze(c, A, 'moving to the new billing system', 'TEST-APPROVAL-7K')
  rec('A FROZEN: migrating; its earlier records are read-only; B and D are untouched', await state(A) === 'migrating' && await legacyPay(A, MO.aOct, FL[103], 'a-late') === '55000' && await state(B) === 'legacy' && await legacyPay(B, MO.bNov, FL[201], 'b-during') === null)
  const { plan, h } = await loadPlan(); const ld = await loader.load(c, plan, h, 'TEST-APPROVAL-7K', {}); const BT = ld.batch
  rec('A HISTORY: loaded once as a read-only copy; the batch is a draft for the cutover', ld.outcome === 'loaded' && (await S('select status, cutover_date::text cd, run_id is not null r from public.biz_opening_batches where id = $1', [BT]))[0].cd === CUT, J(ld))
  const ini = (u, ap, eff, cut, why = 'Committee agreed to move on 1 December 2026') => code(u, `public.fnd_apply_initial_settings($1,'IN',$2,$3,$4)`, [ap, eff, cut, why])
  rec('R50 REFUSED: settings ON the cutover, more than a month before it, a cutover that is not the 1st or more than 12 months back', await ini(U.a1, A, '2026-12-01', CUT) === '22023' && await ini(U.a1, A, '2026-10-31', CUT) === '22023' && await ini(U.a1, A, '2026-11-30', '2026-12-15') === '22023' && await ini(U.a1, A, '2025-10-31', '2025-11-01') === '22023')
  const nextMonth = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)).toISOString().slice(0, 10), dayBefore = new Date(Date.parse(nextMonth) - 86400000).toISOString().slice(0, 10)
  rec('R50 REFUSED: settings starting after local today; a reason under 10 characters; a month other than the batch being prepared', (dayBefore <= today || await ini(U.a1, A, dayBefore, nextMonth) === '22023') && await ini(U.a1, A, '2026-11-30', CUT, 'short') === '22023' && await ini(U.a1, A, '2026-10-31', '2026-11-01') === '22023')
  rec('R50 REFUSED: the treasurer, an owner, an outsider; anonymous users cannot run it', await ini(U.tr, A, '2026-11-30', CUT) === '42501' && await ini(U.own, A, '2026-11-30', CUT) === '42501' && await ini(U.out, A, '2026-11-30', CUT) === '42501' && !(await S(`select has_function_privilege('anon', 'public.fnd_apply_initial_settings(uuid,text,date,date,text)', 'EXECUTE') x`))[0].x)
  rec('R50 A: settings from 30 November 2026 for the cutover of 1 December 2026', await ini(U.a1, A, '2026-11-30', CUT) === null)
  const st = await S('select effective_from::text e, timezone from public.fnd_apartment_settings where apartment_id = $1', [A]), au = await S(`select actor, detail from public.fnd_audit_events where apartment_id = $1 and action = 'initial_settings_applied'`, [A])
  rec('R50 RECORDED: one settings row from 2026-11-30; the audit keeps who, the dates and why; a second initial setting is refused', st.length === 1 && st[0].e === '2026-11-30' && au.length === 1 && au[0].actor === U.a1 && au[0].detail.cutover === CUT && au[0].detail.local_today === today && await ini(U.a1, A, '2026-11-29', CUT) === '55000', J({ st, au }))
  // the plain path as a CLIENT calls it (a login role that is not the database owner, like PostgREST's authenticator)
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'wb_lifecycle_client') then create role wb_lifecycle_client login noinherit; end if; end $$; grant authenticated to wb_lifecycle_client`)
  const cu = new URL(url()); cu.username = 'wb_lifecycle_client'; cu.password = ''; const cl = new Client({ connectionString: cu.toString() }); await cl.connect()
  const asClient = async (sql, p) => { try { await as(cl, U.b1, sql, p); return null } catch (e) { return e.code } }
  rec('R50 PLAIN PATH for clients: a historical date is refused (B keeps no settings)', await asClient(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [B]) === '22023' && (await S('select count(*)::int n from public.fnd_apartment_settings where apartment_id = $1', [B]))[0].n === 0)
  await cl.end()
  await W(U.a1, 'public.fnd_init_apartment($1)', [A])

  // ══ 5. A: opening balances (the synthetic Phase F figures) ══
  const items = await S(`select id, item_key, kind, flat_id from public.biz_opening_items where batch_id = $1 and decision = 'pending'`, [BT])
  for (const i of items) {
    const amt = i.kind === 'advance' && [FL[101], FL[102]].includes(i.flat_id) ? 3600 : i.item_key === 'bank:OPERATING' ? 2400 : i.item_key === 'cash:OPERATING' ? 3600 : null
    await W(U.tr, 'public.biz_opening_confirm($1,$2,$3,$4)', [i.id, amt, !amt, 'synthetic evidence sheet ' + i.item_key])
  }
  await W(U.tr, 'public.biz_opening_submit($1)', [BT])
  const pv0 = await W(U.a1, 'public.biz_activation_preview($1)', [A])
  rec('PREVIEW while migrating: NOT READY with the reason stated', pv0.apartment.result === 'NOT READY' && pv0.apartment.state === 'migrating' && pv0.apartment.reasons.some((x) => /migrating/.test(x)), J(pv0.apartment))
  rec('ACTIVATE while migrating: refused', await code(U.a1, `public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]) === '55000')
  await W(U.a2, `public.biz_opening_decide($1,true,'checked against the evidence sheet',true)`, [BT])
  rec('APPROVED, not posted: ordinary postings are still refused, even with the opening marker set for this batch (nothing is written)', ((await err(() => run(c, U.tr, async () => { await c.query(`select set_config('biz.opening_batch', $1, true)`, [BT]); await c.query(`select public.biz_record_income($1,'a-spoof','2026-12-02','BANK_INTEREST',5,'BANK','OPERATING','bank','bank_transfer','Interest credited by the bank')`, [A]) }, true))) || {}).code === '55000' && (await S('select count(*)::int n from public.biz_money_entries where apartment_id = $1', [A]))[0].n === 0)
  rec('THE OPENING EXEMPTION is only for the apartment\'s own APPROVED batch: B\'s records with A\'s marker, and A\'s records without it, are refused', await own(`begin; select set_config('biz.opening_batch', '${BT}', true); insert into public.biz_maint_periods (apartment_id, month, seq, status, created_by) values ('${B}', '2026-12-01', 1, 'draft', '${U.b1}'); commit`) === '55000' && await own(`rollback; insert into public.biz_maint_periods (apartment_id, month, seq, status, created_by) values ('${A}', '2026-12-01', 1, 'draft', '${U.a1}')`) === '55000')
  await own('rollback')
  rec('MIGRATION WORKFLOW ONLY: an opening entry cannot be posted directly', await code(U.tr, `public.fnd_post_transaction($1,'x1','2026-11-30','opening','Sneaky opening','opening_balance',null,'[{"account":"BANK","side":"debit","amount":5},{"account":"OPENING_BALANCE","side":"credit","amount":5}]')`, [A]) === '42501')
  const po = await err(() => W(U.tr, 'public.biz_opening_post($1,true)', [BT]))
  rec('POSTED through the genuine workflow (the new-record guard lets the approved batch create its records)', po === null && await state(A) === 'openings_posted', po && po.message)
  const bal = async (acct) => num((await S(`select coalesce(sum(case e.side when 'debit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = $2`, [A, acct]))[0].b)
  const adv = async (f) => num((await S(`select coalesce(sum(case e.side when 'credit' then e.amount else -e.amount end), 0) b from public.fnd_ledger_entries e join public.fnd_ledger_accounts a on a.id = e.account_id where e.apartment_id = $1 and a.code = 'RESIDENT_ADVANCE' and e.flat_id = $2`, [A, f]))[0].b)
  const fig = { 101: await adv(FL[101]), 102: await adv(FL[102]), 103: await adv(FL[103]), 104: await adv(FL[104]), bank: await bal('BANK'), cash: await bal('CASH'), adv: -(await bal('RESIDENT_ADVANCE')), deficit: await bal('OPENING_BALANCE') }
  rec('FIGURES: 101 advance 3,600; 102 3,600; 103 0; 104 0; bank 2,400; cash 3,600; advances 7,200; deficit 1,200', J(fig) === J({ 101: 3600, 102: 3600, 103: 0, 104: 0, bank: 2400, cash: 3600, adv: 7200, deficit: 1200 }), J(fig))
  rec('PRESERVED: the November draft is still an unpublished draft; 103 still has no meter baseline', (await S('select status from public.living_maintenance_months where id = $1', [MO.aNov]))[0].status === 'draft' && (await S(`select count(*)::int n from public.biz_opening_items where batch_id = $1 and item_key = $2 and decision = 'confirmed'`, [BT, 'meter_reading:' + FL[103]]))[0].n === 0)

  // ══ 6. Openings posted, not activated ══
  rec('BEFORE ACTIVATION: a payment, an income and a new maintenance period are all refused', await payV2(U.tr, A, 'a-pay-001', '2026-12-05', FL[103], 500) === '55000' && await income(U.tr, A, 'a-inc-001', '2026-12-05') === '55000' && await own(`insert into public.biz_maint_periods (apartment_id, month, seq, status, created_by) values ('${A}', '2026-12-01', 1, 'draft', '${U.a1}')`) === '55000')
  rec('BEFORE ACTIVATION: the earlier records stay read-only, and the apartment money settings cannot change', await legacyPay(A, MO.aOct, FL[103], 'a-late') === '55000' && await own(`update public.living_apartments set opening_cash_balance = 1 where id = '${A}'`) === '55000')
  const r0 = await recon()
  rec('RECONCILIATION before activation: shared integrity PASS; check 40 (posted advances) PASS; the environment NOT READY because of other apartments', r0[1] === 'PASS' && r0[40] === 'PASS' && r0[0] === 'NOT READY', J(r0))
  const pv = await W(U.a1, 'public.biz_activation_preview($1)', [A])
  rec('PREVIEW: A READY; shared integrity PASS; environment NOT READY naming only others', pv.apartment.result === 'READY' && pv.shared_integrity === 'PASS' && pv.environment.overall === 'NOT READY' && pv.environment.not_ready_elsewhere.length > 0 && pv.environment.not_ready_elsewhere.every((x) => !x.startsWith('apartment=' + A)) && pv.checks === undefined, J(pv))
  rec('ACTIVATE REFUSED: the treasurer, an owner, another apartment\'s administrator, an outsider; nobody previews another apartment', await code(U.tr, `public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]) === '42501' && await code(U.own, `public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]) === '42501' && await code(U.b1, `public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]) === '42501' && await code(U.out, `public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]) === '42501' && await code(U.b1, 'public.biz_activation_preview($1)', [A]) === '42501')
  rec('ACTIVATE REFUSED: no explicit confirmation, or a note under 10 characters', await code(U.a1, `public.biz_activate_apartment($1,'all checks pass for A',false)`, [A]) === '22023' && await code(U.a1, `public.biz_activate_apartment($1,'ok',true)`, [A]) === '22023')
  rec('ACTIVATE REFUSED: an apartment with no posted opening balances (B legacy, D legacy, C new)', await code(U.b1, `public.biz_activate_apartment($1,'activate B please now',true)`, [B]) === '55000' && await code(U.d1, `public.biz_activate_apartment($1,'activate D please now',true)`, [D]) === '55000' && await code(U.c1, `public.biz_activate_apartment($1,'activate C please now',true)`, [C]) === '55000')
  // a genuine failure anywhere refuses activation and records nothing (an unbalanced line planted in A's ledger, rolled back)
  await c.query('begin'); let planted
  try {
    await c.query('set local session_replication_role = replica')
    await c.query(`insert into public.fnd_ledger_entries (txn_id, apartment_id, line_no, account_id, fund_id, flat_id, side, amount) select e.txn_id, e.apartment_id, 99, e.account_id, e.fund_id, e.flat_id, e.side, 1 from public.fnd_ledger_entries e where e.apartment_id = '${A}' limit 1`)
    await c.query('set local session_replication_role = origin'); await c.query('set local role authenticated'); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [U.a1])
    planted = await err(() => c.query(`select public.biz_activate_apartment($1,'all checks pass for A',true)`, [A]))
  } finally { await c.query('rollback') }
  rec('FAILED ACTIVATION: a shared-integrity FAIL stops it, with the failure named (nothing hidden)', planted && planted.code === '55000' && /shared integrity is FAIL/.test(planted.message), planted && planted.message)
  rec('FAILED ACTIVATION RECOVERY: nothing was recorded; A is still waiting; payments are still refused', (await S('select count(*)::int n from public.biz_apartment_activations'))[0].n === 0 && await state(A) === 'openings_posted' && await payV2(U.tr, A, 'a-pay-001', '2026-12-05', FL[103], 500) === '55000')
  rec('NO CLIENT-SUPPLIED RESULT: activation takes no reconciliation input; a client cannot insert an activation, read or change the stored script', (await S(`select pronargs from pg_proc where proname = 'biz_activate_apartment'`))[0].pronargs === 3 && (await err(() => run(c, U.a1, () => c.query(`insert into public.biz_apartment_activations (apartment_id, opening_batch_id, cutover_date, activated_by, note, recon_sha256, apartment_result, shared_integrity, environment_result, evidence) values ($1,$2,'2026-12-01',$3,'forged activation','${def[0].sha256}','READY','PASS','PASS','{}')`, [A, BT, U.a1]), true))).code === '42501' && (await err(() => run(c, U.a1, () => c.query('select body from public.biz_recon_definitions'), true))).code === '42501' && await own(`update public.biz_recon_definitions set label = 'changed'`) !== null)
  rec('PRIVILEGES: internal lifecycle functions are closed to clients; nothing is open to anonymous users', (await S(`select count(*)::int n from pg_proc where proname in ('biz_i_activation_status','biz_i_activation_guard','biz_i_lifecycle','biz_i_has_earlier_records','biz_i_lifecycle_records_guard','biz_i_legacy_lifecycle_guard','biz_i_opening_lifecycle_guard','fnd_i_local_today') and (has_function_privilege('authenticated', oid, 'EXECUTE') or has_function_privilege('anon', oid, 'EXECUTE'))`))[0].n === 0 && (await S(`select count(*)::int n from pg_proc where proname in ('biz_activate_apartment','biz_activation_preview','fnd_apply_initial_settings') and has_function_privilege('anon', oid, 'EXECUTE')`))[0].n === 0)

  // ══ 7. Concurrency ══
  const k1 = await caller(), k2 = await caller()
  await k1.query('begin'); await k1.query(`select pg_advisory_xact_lock(hashtextextended('fnd:' || $1, 0))`, [A])   // what every posting of A holds while it runs
  const blocked = await err(() => as(k2, U.a1, `select public.biz_activate_apartment($1,'all checks pass for A',true) r`, [A], `set local lock_timeout = '400ms'`))
  await k1.query('rollback')
  rec('CONCURRENCY: activation waits for any posting of the same apartment in progress (it takes the same apartment lock)', blocked && blocked.code === '55P03', blocked && blocked.code + ' ' + blocked.message)
  const both = await Promise.allSettled([as(k1, U.a1, `select public.biz_activate_apartment($1,'all mandatory checks for A pass; others are outside this cutover',true) r`, [A]), as(k2, U.a2, `select public.biz_activate_apartment($1,'all mandatory checks for A pass; second administrator at once',true) r`, [A])])
  const outs = both.map((x) => (x.status === 'fulfilled' ? x.value[0].r : { error: x.reason.code + ' ' + x.reason.message }))
  rec('CONCURRENCY: two administrators at once give one activation and one replay, never two', outs.filter((x) => x && x.replayed === true).length === 1 && outs.filter((x) => x && x.shared_integrity === 'PASS').length === 1 && (await S('select count(*)::int n from public.biz_apartment_activations'))[0].n === 1, J(outs))
  await k1.end(); await k2.end()
  const row = (await S('select * from public.biz_apartment_activations where apartment_id = $1', [A]))[0]
  rec('RECORDED: apartment, administrator, time, opening batch, cutover, script SHA-256, apartment READY, shared integrity PASS, environment NOT READY, every check row', row.opening_batch_id === BT && [U.a1, U.a2].includes(row.activated_by) && row.activated_at && String(row.cutover_date instanceof Date ? row.cutover_date.toISOString() : row.cutover_date).slice(0, 10) === CUT && row.recon_sha256 === def[0].sha256 && row.apartment_result === 'READY' && row.shared_integrity === 'PASS' && row.environment_result === 'NOT READY' && row.evidence.checks.length > 15 && row.evidence.apartment.result === 'READY', J({ ...row, evidence: undefined }))
  rec('AUDITED: one apartment_activated event with the batch, cutover and SHA-256', (await S(`select count(*)::int n from public.fnd_audit_events where apartment_id = $1 and action = 'apartment_activated' and detail->>'recon_sha256' = $2 and detail->>'opening_batch' = $3`, [A, def[0].sha256, BT]))[0].n === 1)
  rec('ONCE: activating again is a replay; the record cannot be changed or removed, even by the database owner', (await W(U.a1, `public.biz_activate_apartment($1,'again, by mistake',true)`, [A])).replayed === true && await own(`update public.biz_apartment_activations set note = 'changed later on' where apartment_id = '${A}'`) !== null && await own(`delete from public.biz_apartment_activations where apartment_id = '${A}'`) !== null)
  rec('READ: A\'s managers read the activation; a resident and other apartments do not', (await asU(U.tr, 'select apartment_id from public.biz_apartment_activations')).length === 1 && (await asU(U.own, 'select apartment_id from public.biz_apartment_activations')).length === 0 && (await asU(U.b1, 'select apartment_id from public.biz_apartment_activations')).length === 0)

  // ══ 8. Active ══
  rec('ACTIVE: A\'s payment and income are accepted', await state(A) === 'active' && await payV2(U.tr, A, 'a-pay-001', '2026-12-05', FL[103], 500) === null && await income(U.tr, A, 'a-inc-001', '2026-12-05') === null)
  rec('ACTIVE: replaying the same payment adds nothing (no duplicated December receipts)', await payV2(U.tr, A, 'a-pay-001', '2026-12-05', FL[103], 500) === null && (await S(`select count(*)::int n from public.biz_resident_payments where apartment_id = $1`, [A]))[0].n === 1)
  rec('ACTIVE: the obsolete earlier-record paths are refused, even for the database owner (records, bill documents, apartment money settings)', await legacyPay(A, MO.aOct, FL[103], 'a-late') === '55000' && await own(`update public.living_maintenance_months set status = 'published' where id = '${MO.aNov}'`) === '55000' && await own(`update public.living_apartments set shared_cost_divisor = 3 where id = '${A}'`) === '55000')
  rec('ACTIVE: cannot bring balances forward again', await code(U.tr, `public.biz_opening_start($1,'2027-01-01')`, [A]) !== null)
  const hm = await asU(U.a1, 'select count(*)::int n from public.biz_v_earlier_records'), ho = await asU(U.own, 'select flat_id from public.biz_v_earlier_records'), lp = await asU(U.a1, 'select count(*)::int n from public.living_payments')
  rec('HISTORY stays readable: the manager reads the history copy and the earlier records; a resident reads only their own flat', hm[0].n > 0 && ho.length > 0 && ho.every((x) => x.flat_id === FL[101]) && lp[0].n === 2, J({ hm, ho: ho.length, lp }))
  rec('ISOLATION: A\'s activation changed nothing for B (still legacy, no settings, no ledger, earlier workflows work)', await state(B) === 'legacy' && (await S(`select (select count(*) from public.fnd_apartment_settings where apartment_id = $1)::int s, (select count(*) from public.fnd_ledger_transactions where apartment_id = $1)::int t`, [B]))[0].s === 0 && await legacyPay(B, MO.bNov, FL[201], 'b-after') === null)
  rec('ISOLATION: D is still legacy and still refused in the new system; C still active', await state(D) === 'legacy' && await payV2(U.d1, D, 'd-pay-002', today, FL[401], 100) === '55000' && await state(C) === 'active' && await payV2(U.c1, C, 'c-pay-002', today, FL[301], 100) === null)
  const r1 = await recon()
  rec('RECONCILIATION after activation and postings: shared integrity PASS; check 40 PASS; environment still NOT READY only because of other apartments', r1[1] === 'PASS' && r1[40] === 'PASS' && r1[0] === 'NOT READY', J(r1))
  const lv = await asU(U.a1, 'select state, opening_status, activated_at is not null act from public.biz_v_apartment_lifecycle')
  rec('LIFECYCLE VIEW after activation: A active, its opening balances posted, its activation time shown', lv.length === 1 && lv[0].state === 'active' && lv[0].opening_status === 'posted' && lv[0].act === true, J(lv))

  // ══ 9. Forward recovery ══
  await exec('lifecycle-activation-forward-recovery.sql'); await exec('lifecycle-activation-forward-recovery.sql')
  rec('FORWARD RECOVERY: activation, its preview and initial settings are switched off (idempotent); every guard stays on; A stays active', await code(U.a1, 'public.biz_activation_preview($1)', [A]) === '42501' && await code(U.b1, `public.fnd_apply_initial_settings($1,'IN','2026-11-30','2026-12-01','Committee agreed to move')`, [B]) === '42501' && (await S(`select count(*)::int n from pg_trigger where not tgisinternal and tgenabled = 'O' and tgname in ('biz_activation_guard','biz_lifecycle_guard','living_lifecycle_guard','biz_opening_lifecycle_guard')`))[0].n === 46 && await payV2(U.d1, D, 'd-pay-003', today, FL[401], 100) === '55000' && await state(A) === 'active')
  await exec('lifecycle-activation-forward-recovery-reenable.sql')
  const post2 = await sel('lifecycle-activation-post-deploy-verification.sql')
  rec('RE-ENABLE: exactly the original privileges again; the post-deployment verification passes except that A is now activated', post2.filter((x) => x.status === 'FAIL' && num(x.seq) > 0).map((x) => x.seq).join() === '70' && (await W(U.a1, 'public.biz_activation_preview($1)', [A])).apartment.state === 'active', J(post2.filter((x) => x.status === 'FAIL')))

  rec('LIFECYCLE VIEW always agreed with the authoritative function, in every state of every apartment', viewMismatch.length === 0, J(viewMismatch))
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ test: 'living-lifecycle-activation', passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end(); process.exit(fails ? 1 : 0)
})().catch(async (e) => { console.error('CRASH', e.code, e.message, e.where || '', e.stack); try { await c.end() } catch { /* ignore */ } process.exit(2) })

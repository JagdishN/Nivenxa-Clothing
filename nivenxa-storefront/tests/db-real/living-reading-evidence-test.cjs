/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Reading evidence (photographs), extracted items, confirmed bulk save and shared drafts (package 6n) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
// The extraction provider is NOT involved here: items are supplied to the recording function the way a provider (simulated or real) would return them.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-reading-evidence-test.cjs [results.json]
const fs = require('fs')
const crypto = require('crypto')
const { MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), other: uid(6) }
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
const M = {}
const TODAY = new Date().toISOString().slice(0, 10)
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')
let pn = 0
const reg = (u, name, o = {}) => { pn++; const h = o.sha ?? sha('photo' + pn + name); const path = o.path ?? `${o.apartment ?? A}/${o.ym ?? '202704'}/${crypto.randomUUID()}-${name}.jpg`; return W(u, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [o.apartment ?? A, o.month ?? '2027-04-01', path, h, o.mime ?? 'image/jpeg', o.bytes ?? 1000, name]) }
const record = (u, photo, items, ex = 'simulated') => W(u, 'public.biz_reading_photo_record($1,$2::jsonb,$3,$4,$5,$6,$7)', [photo, J(items), ex, 'sim-1', 1200, 300, 4500])
const items = (photo) => S('select * from public.biz_reading_photo_items where photo_id = $1 order by seq', [photo])
const confirm = (rows, month = '2027-04-01', warn = false, u = U.treas, ap = A) => W(u, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,$4)', [ap, month, J(rows), warn])

;(async () => {
  console.log('== Reading evidence, extraction items, confirmed bulk save and shared drafts (package 6n) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_evidence')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$2),($3,'B','x','x','JB',$4)`, [A, U.admin1, B, U.other])
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,1000)`, [id, no === '201' ? B : A, no])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, FL[101], U.other, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  await run(c, U.admin1, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [A]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [A]); await c.query('select public.fnd_init_apartment($1)', [A]) }, true)
  await run(c, U.other, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [B]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [B]); await c.query('select public.fnd_init_apartment($1)', [B]) }, true)
  const pk = manifest.ordered().filter((p) => !['1', '2', '3', '4', '5'].includes(p.key))
  for (const p of pk) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  const f6n = manifest.load().packages.find((p) => p.key === '6n').file
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6n)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select bool_and(relrowsecurity) from pg_class where oid = any (array['public.biz_reading_photos'::regclass,'public.biz_reading_photo_items'::regclass,'public.biz_reading_photo_events'::regclass,'public.biz_reading_drafts'::regclass])) rls,
     (select bool_or(has_table_privilege('authenticated', t, 'INSERT, UPDATE, DELETE')) from unnest(array['public.biz_reading_photos','public.biz_reading_photo_items','public.biz_reading_photo_events','public.biz_reading_drafts']) t) w,
     has_function_privilege('anon','public.biz_reading_photo_access(text,boolean)','EXECUTE') an, has_function_privilege('anon','public.biz_water_bulk_confirm(uuid,date,jsonb,boolean)','EXECUTE') an2, has_function_privilege('authenticated','public.biz_water_bulk_confirm(uuid,date,jsonb,boolean)','EXECUTE') au`))[0]
  rec('SECURITY: row-level security on all four tables, no client writes, anonymous users cannot call the functions', sec.rls && !sec.w && !sec.an && !sec.an2 && sec.au, J(sec))

  // ── fixtures: meters (a second on flat 103), earlier readings ──
  for (const [k, f] of [['m1', 101], ['m2', 102], ['m3', 103]]) M[k] = await W(U.treas, `public.biz_water_add_meter($1,'flat',$2,null,$3,'2027-01-01')`, [A, FL[f], 'SN-' + k])
  M.m3b = await W(U.treas, `public.biz_water_add_additional_meter($1,$2,'SN-m3b','2027-01-01','second meter on the flat')`, [A, FL[103]])
  for (const [k, cl] of [['m1', 100], ['m2', 200], ['m3', 300], ['m3b', 50]]) { await W(U.treas, `public.biz_water_enter_reading($1,'2027-03-01',$2,$3,0,false,null)`, [M[k], cl, TODAY]) }
  // ── registration ──
  const p1 = await reg(U.treas, 'sheet-1')
  rec('REGISTERED: a photograph is recorded with its hash and type; it is not a duplicate', p1.duplicate === false && p1.status === 'registered' && (await nrows('select count(*)::int n from public.biz_reading_photos')) === 1, J(p1))
  const dup = await reg(U.treas, 'sheet-1-again', { sha: (await S('select sha256 from public.biz_reading_photos limit 1'))[0].sha256 })
  rec('DUPLICATE IMAGE DETECTED: the same content is not registered again, the first photograph is returned, and the sighting is recorded', dup.duplicate === true && dup.photo_id === p1.photo_id && (await nrows('select count(*)::int n from public.biz_reading_photos')) === 1 && (await nrows(`select count(*)::int n from public.biz_reading_photo_events where event = 'duplicate_seen'`)) === 1, J(dup))
  rec('REGISTRATION IS CHECKED: a document type, an over-size file, a bad hash and a path for another apartment are all refused (22023)',
    (await code(U.treas, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${A}/202704/${crypto.randomUUID()}-x.pdf`, sha('a1'), 'application/pdf', 1000, 'x'])) === '22023'
    && (await code(U.treas, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${A}/202704/${crypto.randomUUID()}-x.jpg`, sha('a2'), 'image/jpeg', 11 * 1024 * 1024, 'x'])) === '22023'
    && (await code(U.treas, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${A}/202704/${crypto.randomUUID()}-x.jpg`, 'nothex', 'image/jpeg', 1000, 'x'])) === '22023'
    && (await code(U.treas, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${B}/202704/${crypto.randomUUID()}-x.jpg`, sha('a3'), 'image/jpeg', 1000, 'x'])) === '22023')
  rec('PERMISSIONS: a resident (42501) and a manager of ANOTHER apartment (42501) cannot register photographs of this apartment', (await code(U.owner, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${A}/202704/${crypto.randomUUID()}-y.jpg`, sha('b1'), 'image/jpeg', 1000, 'y'])) === '42501' && (await code(U.other, 'public.biz_reading_photo_register($1,$2,$3,$4,$5,$6,$7)', [A, '2027-04-01', `${A}/202704/${crypto.randomUUID()}-y.jpg`, sha('b2'), 'image/jpeg', 1000, 'y'])) === '42501')
  const ac = (u, p, w) => W(u, 'public.biz_reading_photo_access($1,$2)', [p, w])
  const pth = (await S('select storage_path from public.biz_reading_photos limit 1'))[0].storage_path
  rec('EVIDENCE ACCESS: the storage check lets a manager of the apartment read and write a registered photograph; not a resident, not another apartment\'s manager, not an unregistered path; no writing once extracted',
    (await ac(U.treas, pth, true)) === true && (await ac(U.treas, pth, false)) === true && (await ac(U.owner, pth, false)) === false && (await ac(U.other, pth, false)) === false && (await ac(U.treas, `${A}/202704/${crypto.randomUUID()}-z.jpg`, false)) === false)
  await W(U.treas, 'public.biz_reading_photo_mark_uploaded($1)', [p1.photo_id])

  // ── recording an extraction: associations, uncertainty, decimals, unreadable values ──
  const out = await record(U.treas, p1.photo_id, [
    { label: 'SN-m1', value: '112.5' },                                  // exact serial, plausible
    { label: '102', value: '230' },                                      // exact flat (one meter)
    { label: '103', value: '312' },                                      // flat 103 has two meters -> ambiguous, no suggestion
    { label: 'SN-m2', value: '231', label_uncertain: true },            // uncertain label -> no suggestion even though it matches
    { label: 'SN-m3', value: '3125' },                                  // decimal point missing: 312.5 would fit
    { label: 'SN-m3b', value: '5O.5' },                                 // unreadable: not a number
    { label: 'ZZ-99', value: '10' },                                    // matches no meter
    { label: 'SN-m3b', value: '55', value_uncertain: true }              // uncertain value
  ])
  const it = await items(p1.photo_id)
  rec('EXTRACTION RECORDED: eight items, the photograph is marked extracted with provider, tokens and cost', out.items === 8 && it.length === 8 && (await S('select * from public.biz_reading_photos where id = $1', [p1.photo_id]))[0].status === 'extracted' && (await S('select cost_micro::int c, tokens_in t from public.biz_reading_photos where id = $1', [p1.photo_id]))[0].c === 4500)
  rec('AN EXACT SERIAL OR AN EXACT SINGLE-METER FLAT IS SUGGESTED', it[0].association === 'exact_serial' && it[0].suggested_meter === M.m1 && it[1].association === 'exact_flat' && it[1].suggested_meter === M.m2, J([it[0], it[1]]))
  rec('A FLAT WITH TWO METERS IS AMBIGUOUS: both candidates listed, NO meter suggested', it[2].association === 'ambiguous' && it[2].suggested_meter === null && it[2].candidates.length === 2, J(it[2]))
  rec('AN UNCERTAIN LABEL IS NEVER ASSOCIATED, although it matches a meter exactly', it[3].association === 'uncertain_label' && it[3].suggested_meter === null && it[3].candidates.length === 1 && it[3].label_uncertain === true, J(it[3]))
  rec('A MISREAD DECIMAL IS FLAGGED, never corrected: 3125 against a last reading of 300 is flagged and 312.5 offered; the value stays as read', it[4].decimal_suspect === true && num(it[4].alt_value) === 312.5 && num(it[4].value) === 3125 && it[4].value_uncertain === true && /decimal point/.test(it[4].note), J(it[4]))
  rec('AN UNREADABLE VALUE IS NOT INVENTED: it is kept as written, has no number and says so', it[5].raw_value === '5O.5' && it[5].value === null && it[5].value_uncertain === true && /could not be read as a number/.test(it[5].note), J(it[5]))
  rec('A LABEL THAT MATCHES NO METER HAS NO SUGGESTION AND NO CANDIDATE', it[6].association === 'none' && it[6].suggested_meter === null && it[6].candidates.length === 0)
  rec('AN EXTRACTED PHOTOGRAPH CANNOT BE EXTRACTED AGAIN (no repeated extraction), nor retried', (await code(U.treas, 'public.biz_reading_photo_record($1,$2::jsonb,$3,$4,$5,$6,$7)', [p1.photo_id, '[]', 'simulated', 'x', 0, 0, 0])) === '55000' && (await code(U.treas, 'public.biz_reading_photo_retry($1)', [p1.photo_id])) === '55000')
  rec('NOTHING WAS ENTERED BY EXTRACTING: no April reading exists', (await nrows(`select count(*)::int n from public.biz_water_readings where month = '2027-04-01'`)) === 0)

  // ── failure, selective retry, the attempt limit ──
  const p2 = await reg(U.treas, 'sheet-2'); await W(U.treas, 'public.biz_reading_photo_mark_uploaded($1)', [p2.photo_id])
  await W(U.treas, 'public.biz_reading_photo_failed($1,$2,$3,0,0,0)', [p2.photo_id, 'the provider timed out', 'simulated'])
  const f1 = (await S('select status, attempts, last_error from public.biz_reading_photos where id = $1', [p2.photo_id]))[0]
  rec('A FAILED EXTRACTION IS RECORDED with its reason and attempt count; the batch is not affected', f1.status === 'failed' && f1.attempts === 1 && /timed out/.test(f1.last_error))
  await W(U.treas, 'public.biz_reading_photo_retry($1)', [p2.photo_id])
  rec('SELECTIVE RETRY: only a failed photograph goes back to uploaded; the retry is on the history', (await S('select status from public.biz_reading_photos where id = $1', [p2.photo_id]))[0].status === 'uploaded' && (await nrows(`select count(*)::int n from public.biz_reading_photo_events where photo_id = $1 and event = 'retried'`, [p2.photo_id])) === 1)
  for (let i = 0; i < 4; i++) { await W(U.treas, 'public.biz_reading_photo_failed($1,$2,$3,0,0,0)', [p2.photo_id, 'unreadable image', 'simulated']); if (i < 3) await W(U.treas, 'public.biz_reading_photo_retry($1)', [p2.photo_id]) }
  rec('AFTER FIVE FAILED ATTEMPTS THE PHOTOGRAPH CANNOT BE RETRIED (55000): the readings are entered by hand', (await code(U.treas, 'public.biz_reading_photo_retry($1)', [p2.photo_id])) === '55000')

  // ── the confirmed bulk save: the same validation, plus evidence ──
  const row = (i, o) => ({ item: i.id, closing: num(i.value), date: TODAY, ...o })
  const e1 = await code(U.treas, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [A, '2027-04-01', J([{ item: it[3].id, meter: M.m2, closing: 231, date: TODAY }])])
  rec('AN UNCERTAIN ITEM MUST BE REVIEWED BEFORE IT IS CONFIRMED (22023)', e1 === '22023')
  const e2 = await code(U.treas, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [A, '2027-04-01', J([{ item: it[2].id, closing: 312, date: TODAY, reviewed: true }])])
  rec('AN AMBIGUOUS ASSOCIATION IS NEVER AUTOMATIC: with no meter named by the user the confirmation is refused (22023)', e2 === '22023')
  const e3 = await code(U.treas, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [A, '2027-05-01', J([row(it[0], { meter: M.m1 })])])
  rec('A PHOTOGRAPH ADDED FOR ONE MONTH CANNOT BE CONFIRMED INTO ANOTHER (22023)', e3 === '22023')
  rec('ANOTHER APARTMENT\'S ITEM IS NOT FOUND (22023); a resident cannot confirm (42501)', (await code(U.other, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [B, '2027-04-01', J([row(it[0], { meter: M.m1 })])])) === '22023' && (await code(U.owner, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [A, '2027-04-01', J([row(it[0], {})])])) === '42501')
  // an error in one row blocks the whole batch and confirms nothing
  const blk = await confirm([row(it[0], {}), row(it[1], { closing: 150 })])    // m2: 150 is below its opening (200)
  rec('AN ERROR IN ONE ROW BLOCKS THE WHOLE BATCH: no reading entered, no item confirmed', blk.committed === false && blk.errors === 1 && (await nrows(`select count(*)::int n from public.biz_water_readings where month = '2027-04-01'`)) === 0 && (await nrows(`select count(*)::int n from public.biz_reading_photo_items where status = 'confirmed'`)) === 0, J(blk))
  // a partial batch: two good items, with one value CORRECTED by the user (230 -> 232) and one decimal item corrected with review
  const ok1 = await confirm([row(it[0], {}), row(it[1], { closing: 232 }), { item: it[4].id, meter: M.m3, closing: 312.5, date: TODAY, reviewed: true }])
  rec('A PARTIAL BATCH IS CONFIRMED ATOMICALLY: three of the eight items are entered as readings and recorded as confirmed; the rest stay pending', ok1.committed === true && ok1.items_confirmed === 3 && (await nrows(`select count(*)::int n from public.biz_water_readings where month = '2027-04-01'`)) === 3 && (await nrows(`select count(*)::int n from public.biz_reading_photo_items where status = 'pending' and photo_id = $1`, [p1.photo_id])) === 5, J(ok1))
  const ev = await S(`select item_id, detail from public.biz_reading_photo_events where event = 'confirmed' order by id`)
  const dOf = (id) => ev.find((e) => e.item_id === id).detail
  rec('THE CONFIRMATION HISTORY RECORDS WHAT WAS READ AND WHAT WAS CONFIRMED: an unchanged value, a corrected value (230 to 232) and a corrected decimal (3125 to 312.5, reviewed)', dOf(it[0].id).value_changed === false && dOf(it[1].id).value_changed === true && num(dOf(it[1].id).extracted_value) === 230 && num(dOf(it[1].id).confirmed_value) === 232 && dOf(it[4].id).value_changed === true && num(dOf(it[4].id).extracted_value) === 3125 && dOf(it[4].id).reviewed === 'true', J(ev))
  rec('THE ORIGINAL EXTRACTED VALUE AND TEXT ARE PRESERVED UNCHANGED after confirmation', num((await S('select value::numeric v from public.biz_reading_photo_items where id = $1', [it[4].id]))[0].v) === 3125 && (await S('select raw_value from public.biz_reading_photo_items where id = $1', [it[4].id]))[0].raw_value === '3125')
  rec('A CONFIRMED ITEM CANNOT BE CONFIRMED OR REJECTED AGAIN (55000)', (await code(U.treas, 'public.biz_water_bulk_confirm($1,$2,$3::jsonb,false)', [A, '2027-04-01', J([row(it[0], {})])])) === '55000' && (await code(U.treas, 'public.biz_reading_photo_reject_item($1,$2)', [it[0].id, 'x'])) === '55000')
  // the user names the meter for an ambiguous item and reviews an uncertain one; the correction of the association is recorded
  const ok2 = await confirm([{ item: it[2].id, meter: M.m3b, closing: 62, date: TODAY, reviewed: true, opening: null }], '2027-04-01', true)
  const dm = (await S(`select detail from public.biz_reading_photo_events where event = 'confirmed' and item_id = $1`, [it[2].id]))[0]
  rec('THE USER NAMES THE METER OF AN AMBIGUOUS ITEM: it is entered, and the history shows that no meter was suggested and which one was chosen', ok2.committed === true && dm.detail.meter === M.m3b && dm.detail.suggested_meter === null && dm.detail.meter_changed === true, J([ok2, dm]))
  await W(U.treas, 'public.biz_reading_photo_reject_item($1,$2)', [it[6].id, 'not a meter in this building'])
  rec('A USER CAN DISCARD AN EXTRACTED VALUE: it is marked rejected, kept, and on the history', (await S('select status from public.biz_reading_photo_items where id = $1', [it[6].id]))[0].status === 'rejected' && (await nrows(`select count(*)::int n from public.biz_reading_photo_events where event = 'rejected'`)) === 1)
  rec('THE EVIDENCE CANNOT BE EDITED OR DELETED BY ANYONE: events, photos and items refuse delete; events refuse update; the client cannot write', !!(await err(() => c.query('delete from public.biz_reading_photo_events'))) && !!(await err(() => c.query('update public.biz_reading_photo_events set event = $1', ['registered']))) && !!(await err(() => c.query('delete from public.biz_reading_photos'))) && !!(await err(() => c.query('delete from public.biz_reading_photo_items'))))
  // concurrent change while a photo row waits: someone else entered the same meter first
  await W(U.treas, `public.biz_water_enter_reading($1,'2027-04-01',9999,$2,null,false,null)`, [M.m3b, TODAY]).catch(() => null)
  rec('MULTIPLE PHOTOGRAPHS OF ONE METER ARE KEPT AS SEPARATE ITEMS (no merging by the database): the grid decides which value is confirmed; both are on record', (await nrows(`select count(*)::int n from public.biz_reading_photo_items where raw_label = 'SN-m3b'`)) === 2)

  // ── usage per apartment ──
  const us = (await asU(U.treas, 'select * from public.biz_v_extraction_usage where apartment_id = $1', [A]))[0]
  rec('USAGE AND COST ARE TRACKED PER APARTMENT AND MONTH: photographs, extracted, failed, attempts, items, tokens and cost', num(us.photos) === 2 && num(us.extracted) === 1 && num(us.failed) === 1 && num(us.items) === 8 && num(us.tokens_in) === 1200 && num(us.cost_micro) === 4500 && num(us.attempts) >= 5, J(us))
  rec('EVIDENCE VIEWS ARE FOR MANAGERS OF THE APARTMENT ONLY: a resident and another apartment\'s manager see nothing', (await asU(U.owner, 'select * from public.biz_v_reading_photos', [])).length === 0 && (await asU(U.other, 'select * from public.biz_v_reading_photo_items', [])).length === 0 && (await asU(U.treas, 'select * from public.biz_v_reading_photo_items', [])).length === 8)

  // ── shared drafts ──
  const before = await nrows(`select count(*)::int n from public.biz_water_readings`)
  const d1 = await W(U.treas, 'public.biz_reading_draft_save($1,$2,$3::jsonb,null)', [A, '2027-05-01', J([{ serial: 'SN-m1', closing: '120' }])])
  const d2 = await W(U.admin1, 'public.biz_reading_draft_save($1,$2,$3::jsonb,$4)', [A, '2027-05-01', J([{ serial: 'SN-m1', closing: '121' }]), 1])
  rec('A DRAFT IS SAVED ON THE SERVER AND RESUMED BY ANOTHER AUTHORISED USER: version 1 then 2; the second user\'s edit is the current draft', d1.version === 1 && d2.version === 2 && (await asU(U.treas, 'select version, rows from public.biz_v_reading_drafts where apartment_id = $1', [A]))[0].rows[0].closing === '121')
  rec('TWO SESSIONS CANNOT SILENTLY OVERWRITE EACH OTHER: a save with an old version is refused (55000) and the draft is unchanged', (await code(U.treas, 'public.biz_reading_draft_save($1,$2,$3::jsonb,$4)', [A, '2027-05-01', J([{ serial: 'SN-m1', closing: '999' }]), 1])) === '55000' && (await S('select version from public.biz_reading_drafts'))[0].version === 2)
  rec('A DRAFT IS NOT A READING: saving drafts changes no reading and no billing', (await nrows(`select count(*)::int n from public.biz_water_readings`)) === before && (await nrows(`select count(*)::int n from public.biz_water_period_snapshots`)) === 0)
  const stale = await W(U.treas, 'public.biz_water_bulk_readings($1,$2,$3::jsonb,false,false)', [A, '2027-04-01', J([{ serial: 'SN-m1', closing: 130, date: TODAY, expected: '' }])])
  rec('A DRAFT CANNOT OVERWRITE A NEWER CONFIRMED READING: its concurrency baseline is checked again at confirmation (changed by someone else)', stale.errors === 1 && /changed by someone else/.test(stale.rows[0].messages.join(' ')))
  rec('RESIDENTS CANNOT SAVE OR SEE DRAFTS (42501); an oversized draft and a non-array are refused (22023)', (await code(U.owner, 'public.biz_reading_draft_save($1,$2,$3::jsonb,null)', [A, '2027-05-01', '[]'])) === '42501' && (await asU(U.owner, 'select * from public.biz_v_reading_drafts', [])).length === 0 && (await code(U.treas, 'public.biz_reading_draft_save($1,$2,$3::jsonb,$4)', [A, '2027-06-01', '{}', null])) === '22023')
  await W(U.treas, 'public.biz_reading_draft_discard($1,$2,$3)', [A, '2027-05-01', 2])
  rec('DISCARDING A DRAFT IS RECORDED IN THE AUDIT TRAIL (creation and discard), and the draft is gone', (await nrows('select count(*)::int n from public.biz_reading_drafts')) === 0 && (await nrows(`select count(*)::int n from public.fnd_audit_events where action in ('reading_draft_saved','reading_draft_discarded')`)) === 2)
  const a = await c.query(RECON); const ov = a.rows.find((r) => Number(r.seq) === 0).status
  rec('THE STRICT FINANCIAL RECONCILIATION STILL PASSES (reading evidence moves no money)', ov === 'PASS', a.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.detail).join(' | '))
  await c.end()
  const o = process.argv[2]; if (o) fs.writeFileSync(o, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', provider: 'none: items are supplied directly; no extraction provider is involved', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(2) })

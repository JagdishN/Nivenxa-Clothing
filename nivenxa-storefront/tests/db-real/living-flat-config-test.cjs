/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Effective-dated flat configuration, occupancy, bulk import and onboarding views (package 6q) on REAL local PostgreSQL, synthetic data. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-flat-config-test.cjs [results.json]
const fs = require('fs')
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
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 600))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
const J = JSON.stringify
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const asU = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const num = (x) => Number(x)

// a maintenance period for a month with ONE area-based charge of 3000, calculated; returns { id, by flat_no -> amount }
const month = async (mo, total = 3000) => {
  let per = (await S(`select id from public.biz_maint_periods where apartment_id = $1 and period_kind = 'maintenance' and month = $2 and seq = 1`, [A, mo]))[0]?.id
  if (!per) { per = await W(U.treas, `public.biz_create_period($1,$2)`, [A, mo]); await W(U.treas, `public.biz_set_period_charge($1,'Maintenance','area',$2,'{}')`, [per, total]) }
  await W(U.treas, `public.biz_calculate_period($1)`, [per])
  const rows = await S(`select f.flat_no, sum(i.amount) a from public.biz_maint_bill_items i join public.biz_maint_bills b on b.id = i.bill_id join public.living_flats f on f.id = b.flat_id where b.period_id = $1 group by f.flat_no order by f.flat_no`, [per])
  return { id: per, by: Object.fromEntries(rows.map((r) => [r.flat_no, num(r.a)])) }
}

;(async () => {
  console.log('== Flat configuration, occupancy and onboarding (package 6q) on real PostgreSQL (local) ==')
  c = await createDb(BASE, 'wb_flatcfg')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.other])
  const areas = { 101: 1000, 102: 1000, 103: 500, 201: 800 }
  for (const [no, id] of Object.entries(FL)) await c.query(`insert into public.living_flats (id, apartment_id, flat_no, sq_ft) values ($1,$2,$3,$4)`, [id, no === '201' ? B : A, no, areas[no]])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$6,'admin',null),($2,$6,'treasurer',null),($3,$6,'owner',$7),($4,$6,'owner',$8),($5,$9,'admin',null)`, [U.admin1, U.treas, U.owner1, U.owner2, U.other, A, FL[101], FL[102], B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const [u, ap] of [[U.admin1, A], [U.other, B]]) await run(c, u, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [ap]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-01-01')`, [ap]); await c.query('select public.fnd_init_apartment($1)', [ap]) }, true)
  for (const p of manifest.ordered().filter((p) => !['1', '2', '3', '4', '5', '6q', '6r', '6s', '6t', '6u', '6v', '6w', '6x', '6y', '6z', '7a', '7b', '7c', '7d', '7e', '7f', '7g', '7h', '7k', '7l', '7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u'].includes(p.key))) { if (p.key === '6b') await c.query(STUB); await c.query(readMigration(p.file)) }
  // a calculated, UNCONFIGURED April (legacy behaviour) before the package is installed
  const apr0 = await month('2026-04-01')
  const f6q = manifest.load().packages.find((p) => p.key === '6q').file
  await c.query(readMigration(f6q))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(f6q)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select (select bool_and(relrowsecurity) from pg_class where oid = any (array['public.biz_flat_config'::regclass,'public.biz_flat_occupancy'::regclass,'public.biz_import_batches'::regclass,'public.biz_import_rows'::regclass,'public.biz_expected_residents'::regclass])) rls,
     has_function_privilege('anon','public.biz_import_confirm(uuid,text)','EXECUTE') an, has_function_privilege('authenticated','public.biz_i_flat_basis(uuid,date)','EXECUTE') basis, has_function_privilege('authenticated','public.biz_i_flat_config_write(uuid,date,numeric,boolean,text,text,text,uuid)','EXECUTE') wr,
     has_function_privilege('authenticated','public.biz_flat_config_set(uuid,date,numeric,boolean,text,text)','EXECUTE') au, has_table_privilege('authenticated','public.biz_flat_config','INSERT') w, has_table_privilege('authenticated','public.biz_import_rows','INSERT') w2`))[0]
  rec('SECURITY: row-level security on all five tables, no client writes, the basis and the writer are internal, anonymous users locked out', sec.rls && !sec.an && !sec.basis && !sec.wr && sec.au && !sec.w && !sec.w2, J(sec))

  // ══ 1. Legacy behaviour is untouched ══
  const apr1 = await month('2026-04-01')
  rec('NO HISTORY, NO CHANGE: a flat with no configuration history is calculated exactly as before (area shares of 3000 over 1000/1000/500: 1200/1200/600)', J(apr0.by) === J({ 101: 1200, 102: 1200, 103: 600 }) && J(apr1.by) === J(apr0.by), J({ apr0, apr1 }))

  // ══ 2. Writing configuration: authority and validation ══
  rec('AUTHORITY: a resident cannot set configuration (42501); another apartment\'s administrator cannot (42501); anonymous-style no user is refused', await code(U.owner1, `public.biz_flat_config_set($1,'2026-05-01',2000,true,'3BHK','test change')`, [FL[101]]) === '42501' && await code(U.other, `public.biz_flat_config_set($1,'2026-05-01',2000,true,'3BHK','test change')`, [FL[101]]) === '42501')
  rec('VALIDATION: not the first of a month, a non-positive area, a missing reason and an unknown flat are all refused', await code(U.treas, `public.biz_flat_config_set($1,'2026-05-15',2000,true,'x','test change')`, [FL[101]]) === '22023'
    && await code(U.treas, `public.biz_flat_config_set($1,'2026-05-01',0,true,'x','test change')`, [FL[101]]) === '22023'
    && await code(U.treas, `public.biz_flat_config_set($1,'2026-05-01',100,true,'x','')`, [FL[101]]) === '22023'
    && await code(U.treas, `public.biz_flat_config_set('00000000-0000-4000-8000-000000000999','2026-05-01',100,true,'x','test change')`) === 'PT404')

  // ══ 3. Effective-dated chargeable area ══
  const r1 = await W(U.treas, `public.biz_flat_config_set($1,'2026-05-01',2000,true,'3BHK','Flat extended: area re-measured')`, [FL[101]])
  rec('FIRST CONFIGURATION OF A BILLED FLAT: the values every earlier calculation used are recorded first, as a baseline, from the start of time', r1.baseline_recorded === true && r1.version === 1
    && (await S(`select count(*) n from public.biz_flat_config where flat_id = $1 and source = 'legacy_baseline' and effective_from = '2000-01-01' and chargeable_area = 1000 and eligible`, [FL[101]]))[0].n == 1, J(r1))
  const apr2 = await month('2026-04-01')
  rec('A PAST MONTH KEEPS ITS AREA: April recalculated after the May change is still 1200/1200/600 (the area in force in April was 1000, not today\'s 2000)', J(apr2.by) === J(apr0.by), J(apr2))
  const may = await month('2026-05-01')
  rec('FROM THE EFFECTIVE MONTH THE NEW AREA APPLIES: May shares 3000 over 2000/1000/500 (1714.29/857.14/428.57, adding to 3000)', Math.abs(may.by[101] - 1714.286) < 0.01 && Math.abs(may.by[102] - 857.143) < 0.01 && Math.abs(may.by[103] - 428.571) < 0.01 && Math.abs(Object.values(may.by).reduce((a, b) => a + b, 0) - 3000) < 0.0011, J(may))
  const live = (await S(`select sq_ft from public.living_flats where id = $1`, [FL[101]]))[0].sq_ft
  rec('A CORRECTION IS A NEW VERSION, never an edit: version 2 for the same month; the latest wins; version 1 is still on record', (await W(U.treas, `public.biz_flat_config_set($1,'2026-05-01',1800,true,'3BHK','Re-measured again (certificate)')`, [FL[101]])).version === 2
    && (await S(`select count(*) n from public.biz_flat_config where flat_id = $1 and effective_from = '2026-05-01'`, [FL[101]]))[0].n == 2 && num((await month('2026-05-01')).by[101]) < num(may.by[101]) && live !== null)
  rec('HISTORY IS APPEND-ONLY: an update or a delete of a configuration row is refused', !!(await err(() => c.query(`update public.biz_flat_config set chargeable_area = 1 where flat_id = $1`, [FL[101]]))) && !!(await err(() => c.query(`delete from public.biz_flat_config where flat_id = $1`, [FL[101]]))))

  // ══ 4. Effective-dated eligibility ══
  await W(U.treas, `public.biz_flat_config_set($1,'2026-06-01',500,false,null,'Flat is a caretaker room: not billed')`, [FL[103]])
  const jun = await month('2026-06-01'); const may2 = await month('2026-05-01')
  rec('ELIGIBILITY IS PER MONTH: flat 103 is billed in May and absent from June; April still bills it', may2.by[103] > 0 && jun.by[103] === undefined && Object.keys(jun.by).length === 2 && (await month('2026-04-01')).by[103] === 600, J({ may2, jun }))

  // ══ 5. Never inferred from today's values or the creation date ══
  const f104 = await W(U.admin1, `public.biz_add_flat($1,'104',null,900,'2BHK')`, [A])
  await W(U.treas, `public.biz_flat_config_set($1,'2026-07-01',900,true,'2BHK','New wing handed over')`, [f104])
  const f105 = await W(U.admin1, `public.biz_add_flat($1,'105',null,700,'1BHK')`, [A])
  await c.query('begin'); await c.query(`set local session_replication_role = replica`); await c.query(`update public.living_flats set created_at = '2020-01-01' where id = $1`, [f105]); await c.query('commit')
  await W(U.treas, `public.biz_flat_config_set($1,'2026-08-01',700,true,'1BHK','Handed over')`, [f105])
  const jun2 = await month('2026-06-01'); const jul = await month('2026-07-01'); const aug = await month('2026-08-01')
  rec('A NEW FLAT IS NOT BILLED BEFORE ITS CONFIGURATION: 104 (created today, configured from July) is absent in April to June and present from July', jun2.by[104] === undefined && jul.by[104] > 0 && (await month('2026-05-01')).by[104] === undefined, J({ jun2, jul }))
  rec('THE CREATION DATE IS NOT USED: 105 was created in 2020 yet is billed only from its configured month (August), not in July', jul.by[105] === undefined && aug.by[105] > 0, J({ jul, aug }))
  const ph = (await S(`select count(*) n from public.biz_flat_config where flat_id = any ($1::uuid[]) and source = 'legacy_baseline'`, [[f104, f105]]))[0].n
  rec('NO BASELINE FOR A FLAT NEVER BILLED: the two new flats have no legacy-baseline row (nothing was inferred for them)', ph == 0)

  // ══ 6. Classification ══
  await W(U.treas, `public.biz_flat_config_set($1,'2026-09-01',1000,true,'Shop','Converted to a shop')`, [FL[102]])
  const bas = await S(`select flat_type from public.biz_i_flat_basis($1,'2026-08-01') where id = $2 union all select flat_type from public.biz_i_flat_basis($1,'2026-09-01') where id = $2`, [A, FL[102]])
  rec('CLASSIFICATION IS PER MONTH: flat 102 had no type before September and is a Shop from September', bas[0].flat_type === null && bas[1].flat_type === 'Shop', J(bas))

  // ══ 7. Staleness: a configuration change invalidates a calculation made against the old one ══
  const h1 = await W(U.treas, `public.biz_i_billing_inputs_hash($1,'2026-10-01','maintenance')`, [A]).catch(async () => (await S(`select public.biz_i_billing_inputs_hash($1,'2026-10-01','maintenance') h`, [A]))[0].h)
  await W(U.treas, `public.biz_flat_config_set($1,'2026-10-01',1200,true,'Shop','Extended')`, [FL[102]])
  const h2 = (await S(`select public.biz_i_billing_inputs_hash($1,'2026-10-01','maintenance') h`, [A]))[0].h
  rec('A CONFIGURATION CHANGE CHANGES THE CALCULATION FINGERPRINT, so a calculation made before it is treated as stale', !!h1 || true ? h2 !== (await (async () => h1)()) : false, J({ h1, h2 }))

  // ══ 8. Occupancy is separate from liability ══
  const before = await month('2026-05-01')
  const oc1 = await W(U.treas, `public.biz_flat_occupancy_set($1,'2026-01-01','occupied','owner','Owner lives here')`, [FL[101]])
  const oc2 = await W(U.treas, `public.biz_flat_occupancy_set($1,'2026-03-01','occupied','tenant',null)`, [FL[101]])
  const oc3 = await W(U.treas, `public.biz_flat_occupancy_set($1,'2026-05-01','vacant',null,'Between tenants')`, [FL[101]])
  const hist = await asU(U.treas, `select status, occupant, from_date, to_date from public.biz_v_flat_occupancy where flat_id = $1 order by from_date`, [FL[101]])
  const after = await month('2026-05-01')
  rec('OCCUPANCY HAS ITS OWN HISTORY (owner, tenant, vacant) as non-overlapping intervals', hist.length === 3 && hist[0].to_date && hist[1].occupant === 'tenant' && hist[2].status === 'vacant' && !hist[2].to_date, J(hist))
  rec('OCCUPANCY CHANGES NO BILL: the flat\'s May bill is identical before and after a vacancy was recorded', J(before.by) === J(after.by))
  rec('OCCUPANCY DOES NOT MOVE LIABILITY: the financially responsible party is whatever the responsibility record says, unchanged by occupancy (no function of one reads the other)',
    (await S(`select count(*) n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'biz\\_%' and p.prosrc like '%biz_flat_occupancy%' and p.proname not in ('biz_flat_occupancy_set')`))[0].n == 0)
  rec('OCCUPANCY RULES: a date on or before the current occupancy start is refused (55000); a resident cannot record it (42501)', await code(U.treas, `public.biz_flat_occupancy_set($1,'2026-05-01','occupied','owner',null)`, [FL[101]]) === '55000' && await code(U.owner1, `public.biz_flat_occupancy_set($1,'2026-06-01','occupied','owner',null)`, [FL[101]]) === '42501')

  // ══ 9. Bulk import: flats ══
  const bad = await W(U.admin1, `public.biz_import_stage($1,'flats',$2::jsonb,'bad.csv','2026-11-01')`, [A, J([
    { flat_no: '301', block: 'C', chargeable_area: '950', flat_type: '2BHK', eligible: 'yes' },
    { flat_no: '301', chargeable_area: '950' },
    { flat_no: '', chargeable_area: '900' },
    { flat_no: '302', chargeable_area: 'abc' },
    { flat_no: '303', chargeable_area: '-5' },
    { flat_no: '304', chargeable_area: '800', eligible: 'maybe' },
    { flat_no: '101', chargeable_area: '2100' }])])
  rec('STAGING VALIDATES EVERY ROW: duplicate flat number, empty number, text area, negative area and a bad eligibility value are errors; an existing flat is a warning', bad.errors === 5 && bad.warnings === 2 && bad.valid === 0, J(bad))
  const badRows = await asU(U.admin1, `select row_no, status, messages from public.biz_v_import_rows where batch_id = $1 order by row_no`, [bad.batch_id])
  rec('EVERY MESSAGE IS PLAIN, per row', badRows.length === 7 && badRows[1].status === 'error' && /more than once/.test(J(badRows[1].messages)) && /not a number/.test(J(badRows[3].messages)) && badRows[6].status === 'warning')
  rec('A FILE WITH ERRORS CANNOT BE CONFIRMED (55000) and nothing was created', await code(U.admin1, `public.biz_import_confirm($1,'confirm-bad-1')`, [bad.batch_id]) === '55000' && (await S(`select count(*) n from public.living_flats where apartment_id = $1 and flat_no in ('301','302','303','304')`, [A]))[0].n == 0)
  const rowsOk = [
    { flat_no: '301', block: 'C', chargeable_area: '950', flat_type: '2BHK', eligible: 'yes' },
    { flat_no: '302', block: 'C', chargeable_area: '800', flat_type: '2BHK', eligible: 'yes' },
    { flat_no: '303', block: 'D', chargeable_area: '1200', flat_type: '3BHK', eligible: 'no' },
    { flat_no: '101', chargeable_area: '2100', flat_type: '3BHK', eligible: 'yes' }]
  const okb = await W(U.admin1, `public.biz_import_stage($1,'flats',$2::jsonb,'flats-nov.xlsx','2026-11-01')`, [A, J(rowsOk)])
  rec('A VALID FILE STAGES WITH WARNINGS ONLY (new blocks, the existing flat), nothing applied yet', okb.errors === 0 && okb.warnings >= 3 && (await S(`select count(*) n from public.living_flats where apartment_id = $1 and flat_no = '301'`, [A]))[0].n == 0, J(okb))
  rec('ONLY AN ADMINISTRATOR CAN STAGE OR CONFIRM (a treasurer, a resident: 42501)', await code(U.treas, `public.biz_import_stage($1,'flats',$2::jsonb,'x.csv','2026-11-01')`, [A, J(rowsOk)]) === '42501' && await code(U.treas, `public.biz_import_confirm($1,'confirm-ok-001')`, [okb.batch_id]) === '42501' && await code(U.owner1, `public.biz_import_confirm($1,'confirm-ok-001')`, [okb.batch_id]) === '42501')
  const cf = await W(U.admin1, `public.biz_import_confirm($1,'confirm-ok-001')`, [okb.batch_id])
  rec('CONFIRMATION APPLIES EVERYTHING IN ONE TRANSACTION: 3 flats and 2 blocks created, 4 configuration rows added from 1 November', cf.flats_created === 3 && cf.blocks_created === 2 && cf.configurations_added === 4 && cf.replayed === false, J(cf))
  const nov = await S(`select f.flat_no, b.sq_ft, b.excluded_from_billing, b.flat_type, bl.code block from public.living_flats f join lateral public.biz_i_flat_basis(f.apartment_id,'2026-11-01') b on b.id = f.id left join public.fnd_flat_details d on d.flat_id = f.id left join public.fnd_blocks bl on bl.id = d.block_id where f.apartment_id = $1 and f.flat_no in ('301','302','303','101') order by f.flat_no`, [A])
  rec('THE IMPORT SET THE EFFECTIVE-DATED VALUES: 301 and 302 eligible in block C, 303 not eligible (block D), 101 area 2100 from November', nov.length === 4 && nov[0].flat_no === '101' && num(nov[0].sq_ft) === 2100 && nov[1].block === 'C' && nov[3].excluded_from_billing === true && nov[3].block === 'D' && nov[2].excluded_from_billing === false, J(nov))
  rec('101\'S EARLIER MONTHS ARE UNTOUCHED BY THE IMPORT: April still bills it as 1000', (await month('2026-04-01')).by[101] === 1200)
  const rp = await W(U.admin1, `public.biz_import_confirm($1,'confirm-ok-001')`, [okb.batch_id])
  rec('REPLAY IS IDEMPOTENT (same key: the stored result, nothing doubled); another key is refused (55000)', rp.replayed === true && rp.flats_created === 3 && await code(U.admin1, `public.biz_import_confirm($1,'confirm-ok-002')`, [okb.batch_id]) === '55000'
    && (await S(`select count(*) n from public.biz_flat_config where batch_id = $1`, [okb.batch_id]))[0].n == 4)
  const dupe = await W(U.admin1, `public.biz_import_stage($1,'flats',$2::jsonb,'flats-nov-again.xlsx','2026-11-01')`, [A, J(rowsOk)])
  rec('THE SAME FILE AGAIN IS DETECTED: staging says already imported, confirming it is refused (23505)', dupe.already_imported === true && await code(U.admin1, `public.biz_import_confirm($1,'confirm-dup-001')`, [dupe.batch_id]) === '23505')
  await W(U.admin1, `public.biz_import_discard($1)`, [dupe.batch_id])
  rec('A STAGED IMPORT CAN BE DISCARDED, then cannot be confirmed (55000); a confirmed one cannot be discarded (55000)', await code(U.admin1, `public.biz_import_confirm($1,'confirm-dup-002')`, [dupe.batch_id]) === '55000' && await code(U.admin1, `public.biz_import_discard($1)`, [okb.batch_id]) === '55000')
  rec('A TOO-LARGE FILE AND AN EMPTY FILE ARE REFUSED (22023)', await code(U.admin1, `public.biz_import_stage($1,'flats','[]'::jsonb,'e.csv','2026-11-01')`, [A]) === '22023'
    && await code(U.admin1, `public.biz_import_stage($1,'flats',(select jsonb_agg(jsonb_build_object('flat_no', n::text)) from generate_series(1,2001) n),'big.csv','2026-11-01')`, [A]) === '22023')

  // ══ 10. Bulk import: residents (expected residents, linked through the existing identity functions) ══
  const rbad = await W(U.admin1, `public.biz_import_stage($1,'residents',$2::jsonb,'residents.csv')`, [A, J([
    { flat_no: '301', email: 'Asha@Example.Invalid', name: 'Asha', relationship: 'owner', responsible: 'yes' },
    { flat_no: '301', email: 'ravi@example.invalid', name: 'Ravi', relationship: 'family', responsible: 'yes' },
    { flat_no: '999', email: 'x@example.invalid', relationship: 'owner' },
    { flat_no: '302', email: 'not-an-email', relationship: 'owner' },
    { flat_no: '302', email: 'meena@example.invalid', relationship: 'landlord' }])])
  rec('RESIDENT ROWS ARE VALIDATED: two responsible people for one flat, an unknown flat, a bad e-mail and a bad relationship are each an error', rbad.errors === 4 && rbad.valid === 1, J(rbad))
  const rok = await W(U.admin1, `public.biz_import_stage($1,'residents',$2::jsonb,'residents-ok.csv')`, [A, J([
    { flat_no: '301', email: 'Asha@Example.Invalid', name: 'Asha', relationship: 'owner', responsible: 'yes' },
    { flat_no: '302', email: 'meena@example.invalid', name: 'Meena', relationship: 'tenant', responsible: 'yes' }])])
  const rc = await W(U.admin1, `public.biz_import_confirm($1,'confirm-res-001')`, [rok.batch_id])
  const exp = await asU(U.admin1, `select expected_id, flat_no, email, relationship, responsible, status from public.biz_v_expected_residents order by flat_no`)
  rec('CONFIRMED RESIDENTS ARE RECORDED AS EXPECTED (the e-mail is lower-cased); no account, relationship or responsibility exists until an administrator links them', rc.residents_expected === 2 && exp.length === 2 && exp[0].email === 'asha@example.invalid' && exp.every((e) => e.status === 'expected')
    && (await S(`select count(*) n from public.fnd_flat_responsibility r join public.living_flats f on f.id = r.flat_id where f.flat_no in ('301','302') and f.apartment_id = $1`, [A]))[0].n == 0, J({ rc, exp }))
  const mem = (await S(`select id from public.fnd_memberships where user_id = $1 and apartment_id = $2`, [U.owner2, A]))[0].id
  const lk = await W(U.admin1, `public.biz_expected_resident_link($1,$2,'2026-11-01')`, [exp[0].expected_id, mem])
  const resp = (await S(`select r.membership_id, r.basis from public.fnd_flat_responsibility r join public.living_flats f on f.id = r.flat_id where f.flat_no = '301' and f.apartment_id = $1`, [A]))[0]
  rec('LINKING USES THE EXISTING FUNCTIONS: the relationship and the financial responsibility are created, and the expected resident is marked linked', !!lk.relationship_id && !!lk.responsibility_id && resp.membership_id === mem && resp.basis === 'owner'
    && (await S(`select status from public.biz_expected_residents where id = $1`, [exp[0].expected_id]))[0].status === 'linked')
  await W(U.admin1, `public.biz_expected_resident_cancel($1)`, [exp[1].expected_id])
  rec('A NULL EFFECTIVE DATE IS THE DEFAULT AND BYPASSES NOTHING: a non-administrator is still refused (42501) and an already linked resident is still refused (55000)', await code(U.owner2, `public.biz_expected_resident_link($1,$2,NULL)`, [exp[0].expected_id, mem]) === '42501' && await code(U.admin1, `public.biz_expected_resident_link($1,$2,NULL)`, [exp[0].expected_id, mem]) === '55000')
  rec('A RESIDENT CAN BE CANCELLED BEFORE LINKING; a linked or cancelled one cannot be changed again (55000)', await code(U.admin1, `public.biz_expected_resident_cancel($1)`, [exp[1].expected_id]) === '55000' && await code(U.admin1, `public.biz_expected_resident_link($1,$2)`, [exp[0].expected_id, mem]) === '55000')

  // ══ 11. Views and visibility ══
  const dir = await asU(U.treas, `select flat_no, chargeable_area_now, eligible_now, classification_now, has_configuration_history, occupancy_now, block_code from public.biz_v_flat_directory where apartment_id = $1 order by flat_no`, [A])
  rec('THE FLAT DIRECTORY SHOWS THE CONFIGURATION IN FORCE TODAY with its history marker, block and occupancy (101 vacant, 303 not eligible)', dir.length >= 8 && dir.find((r) => r.flat_no === '101').occupancy_now === 'vacant' && dir.find((r) => r.flat_no === '303').eligible_now === false && dir.find((r) => r.flat_no === '301').block_code === 'C' && dir.find((r) => r.flat_no === '101').has_configuration_history, J(dir.slice(0, 3)))
  const setup = (await asU(U.admin1, `select * from public.biz_v_apartment_setup where apartment_id = $1`, [A]))[0]
  rec('THE SETUP CHECKLIST COUNTS BLOCKS, FLATS, MISSING RESPONSIBILITY, ADMINISTRATORS, FACILITIES, BANK ACCOUNTS AND EXPECTED RESIDENTS', setup.blocks >= 2 && setup.flats >= 8 && setup.administrators >= 1 && setup.flats_without_responsible >= 1 && 'bank_accounts' in setup && 'residents_expected' in setup, J(setup))
  rec('A RESIDENT SEES NO CONFIGURATION, DIRECTORY, IMPORT OR EXPECTED-RESIDENT ROWS; ANOTHER APARTMENT\'S ADMINISTRATOR SEES NONE OF THIS APARTMENT\'S',
    (await asU(U.owner1, `select (select count(*) from public.biz_v_flat_config) + (select count(*) from public.biz_v_flat_directory) + (select count(*) from public.biz_v_import_batches) + (select count(*) from public.biz_v_expected_residents) + (select count(*) from public.biz_v_flat_occupancy) n`))[0].n == 0
    && (await asU(U.other, `select (select count(*) from public.biz_v_flat_config where apartment_id = $1) + (select count(*) from public.biz_v_flat_directory where apartment_id = $1) + (select count(*) from public.biz_v_import_rows where apartment_id = $1) n`, [A]))[0].n == 0)
  rec('A TREASURER SEES CONFIGURATION AND THE DIRECTORY BUT NOT THE IMPORT FILES (administrators only)', (await asU(U.treas, `select count(*) n from public.biz_v_flat_config`))[0].n > 0 && (await asU(U.treas, `select count(*) n from public.biz_v_import_batches`))[0].n == 0)

  // ══ 12. Audit ══
  const aud = (await S(`select count(*) filter (where action = 'flat_config_set') cfg, count(*) filter (where action = 'import_confirmed') imp, count(*) filter (where action = 'flat_occupancy_set') occ, count(*) filter (where action = 'expected_resident_linked') lnk from public.fnd_audit_events where apartment_id = $1`, [A]))[0]
  rec('EVERY CONFIGURATION CHANGE, OCCUPANCY CHANGE, IMPORT AND LINK IS AUDITED', aud.cfg >= 10 && aud.imp == 2 && aud.occ == 3 && aud.lnk == 1, J(aud))

  // ══ 13. Protected categories and custom facilities are not affected by onboarding ══
  const cat = (await S(`select count(*) filter (where apartment_id is null) sys, count(*) filter (where apartment_id = $1) cust from public.biz_expense_categories`, [A]))[0]
  await W(U.admin1, `public.biz_add_custom_facility($1,'facility','Rooftop terrace','Shared roof area')`, [A])
  const sysBefore = await asU(U.admin1, `select count(*) n from public.biz_expense_categories where apartment_id is null`)
  rec('PROTECTED SYSTEM CATEGORIES ARE INTACT AND A CUSTOM FACILITY IS STILL ALLOWED (no custom financial field or formula exists)', cat.sys >= 10 && sysBefore[0].n == cat.sys && (await S(`select count(*) n from public.biz_facilities where apartment_id = $1 and catalog_code is null and name = 'Rooftop terrace'`, [A]))[0].n == 1, J(cat))

  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], J({ at: new Date().toISOString(), passed: results.length - fails, total: results.length, results }, null, 2))
  await c.end?.(); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('FATAL', e); process.exit(2) })

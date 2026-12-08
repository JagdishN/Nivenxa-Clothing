/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Facilities and Services (package 6f) and expense-category protection on REAL local PostgreSQL, synthetic data. A descriptive register only: no financial effect, no custom fields, nothing deleted. LOCAL ONLY; NOT Supabase.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-facilities-test.cjs [results.json]
const fs = require('fs')
const { FACILITIES, MIGRATIONS, createDb, run, readMigration } = require('./lib/pg-caller-client.cjs')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const uid = (n) => `${n}0000000-0000-4000-8000-00000000000${n}`
const U = { admin1: uid(1), treas: uid(2), owner: uid(4), adminB: uid(6) }
const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', F1 = 'f1000000-0000-4000-8000-000000000001', FB = 'fb000000-0000-4000-8000-0000000000fb'
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const err = async (fn) => { try { await fn(); return null } catch (e) { return e } }
let c
const W = (u, sql, p) => run(c, u, async () => (await c.query(`select ${sql} as r`, p)).rows[0].r, true)
const code = async (u, sql, p) => { const e = await err(() => W(u, sql, p)); return e ? e.code : null }
const S = async (sql, p) => (await c.query(sql, p)).rows
const AS = (u, sql, p) => run(c, u, async () => (await c.query(sql, p)).rows, true)
const money = async () => (await S(`select (select count(*) from public.fnd_ledger_entries)::int le, (select count(*) from public.biz_expenses)::int ex, (select count(*) from public.biz_expense_categories)::int cat, (select count(*) from public.biz_maint_charges)::int ch, (select count(*) from public.biz_maint_bills)::int bl, (select count(*) from public.biz_maint_periods)::int pe`))[0]

;(async () => {
  console.log('== Facilities and Services (package 6f) on real PostgreSQL (local) ==')
  { const x = await createDb(BASE, 'fac_order'); const e = await err(() => x.query(readMigration(FACILITIES))); rec('MIGRATION: refuses to run before the business module', e && /20261212/.test(e.message), e && e.message); await x.end() }
  c = await createDb(BASE, 'fac_main')
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1,$2)`, [id, `${k}@example.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JA',$3),($2,'B','x','x','JB',$4)`, [A, B, U.admin1, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no) values ($1,$3,'101'),($2,$4,'201')`, [F1, FB, A, B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$4,'admin',null),($2,$4,'treasurer',null),($3,$4,'owner',$5),($6,$7,'admin',null)`, [U.admin1, U.treas, U.owner, A, F1, U.adminB, B])
  for (const m of MIGRATIONS) await c.query(readMigration(m))
  for (const a of [A, B]) await run(c, a === A ? U.admin1 : U.adminB, async () => { await c.query('select public.fnd_backfill_from_legacy($1)', [a]); await c.query(`select public.fnd_apply_regional_template($1,'IN','2026-04-01')`, [a]); await c.query('select public.fnd_init_apartment($1)', [a]) }, true)
  await c.query(readMigration(FACILITIES))
  rec('MIGRATION: a second run is refused', !!(await err(() => c.query(readMigration(FACILITIES)))) && (await c.query('rollback').then(() => true).catch(() => true)))
  const sec = (await S(`select has_table_privilege('authenticated','public.biz_facilities','INSERT') w, has_table_privilege('authenticated','public.biz_facility_catalog','UPDATE') w2, has_table_privilege('anon','public.biz_facilities','SELECT') a,
     has_function_privilege('anon','public.biz_add_custom_facility(uuid,text,text,text)','EXECUTE') fa, has_function_privilege('authenticated','public.biz_add_custom_facility(uuid,text,text,text)','EXECUTE') fu, has_function_privilege('authenticated','public.biz_i_facility_guard()','EXECUTE') h`))[0]
  rec('SECURITY: no client writes to either table, no anonymous access, the configuration functions are for signed-in users only, the trigger function is internal', !sec.w && !sec.w2 && !sec.a && !sec.fa && sec.fu && !sec.h, J(sec))

  // ── the register ──
  let v = await AS(U.treas, 'select catalog_code, name, kind, enabled, standard from public.biz_v_facilities where apartment_id = $1 order by sort_order', [A])
  rec('THE STANDARD LIST is available to every apartment (24 standard facilities and services, 16 facilities and 8 services) and none is enabled until the administrator chooses', v.length === 24 && v.filter((x) => x.kind === 'facility').length === 16 && v.filter((x) => x.kind === 'service').length === 8 && v.every((x) => x.enabled === false && x.standard === true), J(v.slice(0, 3)))
  const before = await money()
  await W(U.admin1, `public.biz_set_facility_enabled($1,'LIFT',true)`, [A]); await W(U.admin1, `public.biz_set_facility_enabled($1,'SECURITY_SERVICE',true)`, [A]); await W(U.admin1, `public.biz_set_facility_enabled($1,'LIFT',false)`, [A]); await W(U.admin1, `public.biz_set_facility_enabled($1,'LIFT',true)`, [A])
  const custom = await W(U.admin1, `public.biz_add_custom_facility($1,'facility','Rooftop yoga deck','Open 6 to 8 am')`, [A])
  const custom2 = await W(U.admin1, `public.biz_add_custom_facility($1,'service','Terrace cleaning',null)`, [A])
  v = await AS(U.owner, 'select name, kind, enabled, standard from public.biz_v_facilities where apartment_id = $1 and enabled order by sort_order, name', [A])
  rec('ENABLING STANDARD ITEMS AND ADDING CUSTOM ONES: the lift, the security service and the two apartment-specific items are listed as enabled; a RESIDENT can read the register', v.map((x) => x.name).join('|') === 'Lift|Security guards|Rooftop yoga deck|Terrace cleaning' && v.filter((x) => !x.standard).length === 2, J(v))
  rec('NO FINANCIAL EFFECT: adding, enabling and disabling facilities created no ledger entry, expense, category, charge, bill or period (the counts are identical)', J(before) === J(await money()), J({ before, after: await money() }))
  const cols = await S(`select table_name, column_name, data_type from information_schema.columns where table_schema = 'public' and table_name in ('biz_facilities', 'biz_facility_catalog')`)
  const fks = await S(`select distinct cf.relname ref from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_class cf on cf.oid = k.confrelid where k.contype = 'f' and c.relname in ('biz_facilities', 'biz_facility_catalog')`)
  rec('NO CUSTOM FIELDS AND NO MONEY LINK, structurally: the tables have a fixed set of plain columns (no JSON, no free-form attributes) and reference only the apartment and the standard catalogue', !cols.some((x) => /json/.test(x.data_type)) && cols.filter((x) => x.table_name === 'biz_facilities').length === 11 && fks.map((x) => x.ref).sort().join() === 'biz_facility_catalog,living_apartments', J({ n: cols.length, fks }))
  rec('THE ADMINISTRATOR\'S FUNCTION TAKES ONLY A KIND, A NAME AND A NOTE: there is no parameter for an amount, a rate, a formula, a category or a field', (await S(`select pg_get_function_identity_arguments('public.biz_add_custom_facility(uuid,text,text,text)'::regprocedure) a`))[0].a === 'p_apartment uuid, p_kind text, p_name text, p_note text')

  // ── validation, permissions ──
  const bad = [['an unknown kind', `public.biz_add_custom_facility($1,'module','Thing',null)`], ['a one-character name', `public.biz_add_custom_facility($1,'facility','X',null)`], ['a name with markup', `public.biz_add_custom_facility($1,'facility','<script>x</script>',null)`], ['a name that is too long', `public.biz_add_custom_facility($1,'facility','${'a'.repeat(81)}',null)`],
    ['a note that is too long', `public.biz_add_custom_facility($1,'facility','Valid name','${'n'.repeat(201)}')`]]
  const outs = []; for (const [n, sql] of bad) outs.push([n, await code(U.admin1, sql, [A])])
  rec('VALIDATION: ' + bad.length + ' invalid custom items are refused with 22023', outs.every(([, k]) => k === '22023'), J(outs))
  rec('DUPLICATES: a standard name (any case) and an existing custom name are refused (23505); an unknown standard code is refused (22023)', (await code(U.admin1, `public.biz_add_custom_facility($1,'facility','LIFT',null)`, [A])) === '23505' && (await code(U.admin1, `public.biz_add_custom_facility($1,'facility','rooftop YOGA deck',null)`, [A])) === '23505' && (await code(U.admin1, `public.biz_set_facility_enabled($1,'NOT_A_THING',true)`, [A])) === '22023')
  rec('PERMISSIONS: a treasurer, a resident and another apartment\'s administrator cannot configure (42501)', (await code(U.treas, `public.biz_add_custom_facility($1,'facility','Treasurer item',null)`, [A])) === '42501' && (await code(U.owner, `public.biz_set_facility_enabled($1,'GYM',true)`, [A])) === '42501' && (await code(U.adminB, `public.biz_set_facility_enabled($1,'GYM',true)`, [A])) === '42501' && (await code(U.treas, 'public.biz_set_facility_active($1,false)', [custom])) === '42501')
  rec('ISOLATION: another apartment sees none of this apartment\'s custom items, and its own register is untouched', (await AS(U.adminB, 'select count(*)::int n from public.biz_v_facilities where apartment_id = $1', [A]))[0].n === 0 && (await AS(U.adminB, 'select count(*)::int n from public.biz_v_facilities where apartment_id = $1 and enabled', [B]))[0].n === 0)
  rec('THE LIMIT: at most 60 apartment-specific items (54000 on the 61st)', await (async () => { for (let i = 3; i <= 60; i++) await W(U.admin1, `public.biz_add_custom_facility($1,'facility',$2,null)`, [A, 'Extra item ' + i]); return (await code(U.admin1, `public.biz_add_custom_facility($1,'facility','Extra item 61',null)`, [A])) === '54000' })())

  // ── history ──
  await W(U.admin1, 'public.biz_set_facility_active($1,false)', [custom])
  rec('NOTHING IS DELETED: a custom item can be disabled and stays in the register as disabled; its name, kind and creator can never change; a delete is refused even for the table owner (55000)', (await AS(U.admin1, 'select enabled from public.biz_v_facilities where facility_id = $1', [custom]))[0].enabled === false
    && (await err(() => c.query(`update public.biz_facilities set name = 'Renamed' where id = $1`, [custom])))?.code === '55000' && (await c.query('rollback').then(() => true).catch(() => true)) && (await err(() => c.query('delete from public.biz_facilities where id = $1', [custom])))?.code === '55000' && (await c.query('rollback').then(() => true).catch(() => true)))
  rec('THE AUDIT TRAIL records each setting with its actor', (await S(`select count(*)::int n from public.fnd_audit_events where apartment_id = $1 and action in ('facility_set', 'facility_added')`, [A]))[0].n >= 7)
  void custom2

  // ── expense categories ──
  await W(U.admin1, `public.biz_add_category($1,'ROOF_GARDEN','Roof garden upkeep','operating')`, [A])
  const e1 = await W(U.treas, `public.biz_create_expense($1,'ROOF_GARDEN',null,'Green Co','Roof planters',900,'2027-02-03','2027-02-03','operating','bank',null,null)`, [A])
  await W(U.admin1, `public.biz_set_category_active($1,'ROOF_GARDEN',false)`, [A])
  const refused = await code(U.treas, `public.biz_create_expense($1,'ROOF_GARDEN',null,'Green Co','Roof planters again',100,'2027-02-04','2027-02-04','operating','bank',null,null)`, [A])
  rec('A DEACTIVATED CUSTOM CATEGORY keeps its history: the earlier expense still carries the category and is readable; a NEW expense in it is refused (22023); the category is still listed (as inactive) so history resolves', (await S('select category_code from public.biz_expenses where id = $1', [e1]))[0].category_code === 'ROOF_GARDEN' && refused === '22023'
    && (await AS(U.admin1, `select active from public.biz_v_expense_categories where apartment_id = $1 and code = 'ROOF_GARDEN'`, [A]))[0].active === false)
  await W(U.admin1, `public.biz_set_category_active($1,'ROOF_GARDEN',true)`, [A])
  rec('REACTIVATING it allows new expenses again', (await code(U.treas, `public.biz_create_expense($1,'ROOF_GARDEN',null,'Green Co','Roof planters again',100,'2027-02-04','2027-02-04','operating','bank',null,null)`, [A])) === null)
  rec('SYSTEM CATEGORIES ARE PROTECTED: they cannot be deactivated (55000), however the administrator asks; the apartment\'s own categories can, only by its administrator (42501 for a treasurer); the view marks system categories', (await code(U.admin1, `public.biz_set_category_active($1,'LIFT',false)`, [A])) === '55000' && (await code(U.treas, `public.biz_set_category_active($1,'ROOF_GARDEN',false)`, [A])) === '42501'
    && (await AS(U.admin1, `select count(*)::int n from public.biz_v_expense_categories where apartment_id = $1 and system`, [A]))[0].n === 12 && (await code(U.admin1, `public.biz_set_category_active($1,'NOT_MINE',false)`, [A])) === 'PT404')
  await c.end()
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })
function J(x) { return JSON.stringify(x) }

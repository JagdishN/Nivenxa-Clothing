/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// LEGACY LIVING PRIVILEGES on REAL PostgreSQL: demonstrates the actual exposure of the older living_* tables and functions, then verifies the hardening
// package L1 (supabase/proposed/20261209100000_living_legacy_privilege_hardening.sql), that legitimate legacy workflows still work, and that the whole financial
// manifest (packages 1 to 7i) still applies on top of it. Document 19 records the results.
// Starting point = the STAGING state read on 15 Dec 2026: the production-state baseline + D1.1A + chess AI controls + NXP-018 + NXP-020..023, with staging's
// platform defaults (automatic row-level security trigger, and default TRUNCATE/REFERENCES/TRIGGER/MAINTAIN for API roles on new public tables).
//   1. node scripts/staging/build-baseline-local.cjs --state production --out <any.json>      (once; builds the template nivenxa_baseline_production)
//   2. NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/living-legacy-privileges-test.cjs [results.json]
// Local PostgreSQL and synthetic data only. NOT Supabase Auth, PostgREST or Storage: API roles are emulated with SET ROLE and the JWT subject setting.
const fs = require('fs'), path = require('path'), os = require('os')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const manifest = require('../../scripts/lib/migration-manifest.cjs')

const BASE = process.env.NIVENXA_TEST_DATABASE_URL
const target = assertTestDatabaseTarget(BASE)
if (target.kind !== 'local') { console.error('These tests only run on a LOCAL PostgreSQL.'); process.exit(3) }
const repo = path.resolve(__dirname, '..', '..'), SUP = path.join(repo, 'supabase')
const HARDENING = path.join(SUP, 'proposed', '20261209100000_living_legacy_privilege_hardening.sql')
const VERIFY = path.join(SUP, 'proposed', 'legacy-privilege-hardening-post-deploy-verification.sql'), RECOVER = path.join(SUP, 'proposed', 'legacy-privilege-hardening-forward-recovery.sql')
const EARLIER = ['migrations/20261203100000_d1_security_containment.sql', 'migrations/20261203110000_chess_ai_usage_controls.sql', 'proposed/20261203120000_living_nxp018_authorization_fix.sql', 'proposed/20261205100000_living_nxp020_023_authorization_hardening.sql']
const outPath = process.argv[2] || path.join(os.tmpdir(), 'living-legacy-privileges-results.json')
const results = []; let fails = 0
const rec = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail || '') }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '   -> ' + String(detail).slice(0, 300))) }
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r/g, '')
const ID = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const U = { adminA: ID(1), treasA: ID(2), ownerA1: ID(3), ownerA2: ID(4), adminB: ID(5), treasB: ID(6), ownerB: ID(7), nomember: ID(8), joiner: ID(9), autoclaim: ID(10) }
const APT = { A: 'aaaaaaaa-0000-4000-8000-00000000000a', B: 'bbbbbbbb-0000-4000-8000-00000000000b' }
const FLAT = { A1: 'a1a1a1a1-0000-4000-8000-0000000000a1', A2: 'a2a2a2a2-0000-4000-8000-0000000000a2', A3: 'a3a3a3a3-0000-4000-8000-0000000000a3', A4: 'a4a4a4a4-0000-4000-8000-0000000000a4', B1: 'b1b1b1b1-0000-4000-8000-0000000000b1' }
const MM = { A: 'cccccccc-0000-4000-8000-00000000000a', B: 'cccccccc-0000-4000-8000-00000000000b' }
const ST = { byA: 'dddddddd-0000-4000-8000-00000000000a', byTreasA: 'dddddddd-0000-4000-8000-0000000000a2', byB: 'dddddddd-0000-4000-8000-00000000000b' }

async function build(db, variant = 'staging') {
  const a = new Client({ connectionString: BASE }); await a.connect()
  await a.query(`drop database if exists ${db} with (force)`); await a.query(`create database ${db} template nivenxa_baseline_production encoding 'UTF8'`); await a.end()
  const c = new Client({ connectionString: urlFor(db) }); await c.connect(); await c.query(`set timezone = 'UTC'`)
  if (variant === 'staging') {
    // Staging's platform defaults: the automatic row-level security event trigger (captured 4 Dec 2026, staging-platform-defaults.sql), and default privileges on new
    // public tables (measured 18 Dec 2026, D:/NIVENXA-Backups/Staging/20261219-cr02a). Dates corrected 19 Dec 2026 (CR-02 follow-up): earlier text said "read 15 Dec".
    await c.query(read(path.join(SUP, 'staging', 'staging-platform-defaults.sql')))
    await c.query(`alter default privileges for role postgres in schema public grant truncate, references, trigger, maintain on tables to anon, authenticated, service_role`)
  } else {
    // PRODUCTION's defaults as read on 18 Dec 2026 (living-production-readonly-assessment.sql section 13, PG-D3; earlier text said "15 Dec", for which no reading
    // exists): no automatic row-level security trigger; new public tables AND FUNCTIONS
    // are granted to anon and authenticated by default (so a new function such as the shared-list guard must be closed explicitly).
    await c.query(`alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role`)
    await c.query(`alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role`)
  }
  // Supabase grants the API roles access to storage.objects (rows are decided by its policies); the local stub does not, so mirror it.
  await c.query(`grant select, insert, update, delete on storage.objects to anon, authenticated`)
  // Production has ONLY D1.1A of the earlier packages (production migration log; function bodies read 15 Dec 2026: NXP-018 and NXP-020..023 NOT applied).
  for (const f of (variant === 'staging' ? EARLIER : EARLIER.slice(0, 1))) await c.query(read(path.join(SUP, f)))
  for (const [k, id] of Object.entries(U)) await c.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${k}@legacy.invalid`])
  await c.query(`insert into public.living_apartments (id, name, address, admin_contact, join_code, created_by) values ($1,'A','x','x','JOINAAAA',$3), ($2,'B','x','x','JOINBBBB',$4)`, [APT.A, APT.B, U.adminA, U.adminB])
  await c.query(`insert into public.living_flats (id, apartment_id, flat_no, owner_contact) values ($1,$6,'A1',null),($2,$6,'A2',null),($3,$6,'A3',null),($4,$6,'A4','autoclaim@legacy.invalid'),($5,$7,'B1',null)`, [FLAT.A1, FLAT.A2, FLAT.A3, FLAT.A4, FLAT.B1, APT.A, APT.B])
  await c.query(`insert into public.living_memberships (user_id, apartment_id, role, flat_id) values ($1,$8,'admin',null),($2,$8,'treasurer',null),($3,$8,'owner',$10),($4,$8,'owner',$11),($5,$9,'admin',null),($6,$9,'treasurer',null),($7,$9,'owner',$12)`,
    [U.adminA, U.treasA, U.ownerA1, U.ownerA2, U.adminB, U.treasB, U.ownerB, APT.A, APT.B, FLAT.A1, FLAT.A2, FLAT.B1])
  await c.query(`insert into public.living_maintenance_months (id, apartment_id, month, created_by, period_end) values ($1,$3,'2026-11-01',$4,'2026-11-30'),($2,$5,'2026-11-01',$6,'2026-11-30')`, [MM.A, MM.B, APT.A, U.adminA, APT.B, U.adminB])
  await c.query(`insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,1000,$5),($1,$2,$4,2000,$5),($6,$7,$8,3000,$9)`, [APT.A, MM.A, FLAT.A1, FLAT.A2, U.treasA, APT.B, MM.B, FLAT.B1, U.treasB])
  await c.query(`insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, previous_due) values ($1,$2,$3,500),($1,$2,$4,700)`, [APT.A, MM.A, FLAT.A1, FLAT.A2])
  await c.query(`insert into public.living_service_types (id, name, created_by) values ($1,'Plumber',$4),($2,'Electrician',$5),($3,'Lift',$6)`, [ST.byA, ST.byTreasA, ST.byB, U.adminA, U.treasA, U.adminB])
  return c
}
// One statement as an API role in its own transaction, always rolled back unless keep=true.
async function as(c, role, uid, sql, params = [], keep = false) {
  await c.query('begin')
  try {
    await c.query(`set local role ${role}`); await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || ''])
    const r = await c.query(sql, params)
    await c.query(keep ? 'commit' : 'rollback'); return { ok: true, rows: r.rows, n: r.rowCount }
  } catch (e) { await c.query('rollback'); return { ok: false, code: e.code, msg: e.message } }
}
const denied = (r) => !r.ok && (r.code === '42501')
const verdict = (rows) => (rows.some((r) => r.status === 'FAIL') ? 'FAIL' : 'PASS')
const failing = (rows) => rows.filter((r) => r.status === 'FAIL').map((r) => r.seq + ':' + r.name).join(' | ')

// The legitimate legacy workflows (all rolled back). Returns [name, result] pairs.
async function legacyWorkflows(c) {
  const w = []
  w.push(['admin A reads the flats of A', await as(c, 'authenticated', U.adminA, `select * from public.living_flats where apartment_id = $1`, [APT.A])])
  w.push(['admin A adds a flat', await as(c, 'authenticated', U.adminA, `insert into public.living_flats (apartment_id, flat_no) values ($1, 'A9')`, [APT.A])])
  w.push(['admin A updates the apartment', await as(c, 'authenticated', U.adminA, `update public.living_apartments set payment_instructions = 'x' where id = $1`, [APT.A])])
  w.push(['admin A publishes a month', await as(c, 'authenticated', U.adminA, `update public.living_maintenance_months set status = 'published' where id = $1`, [MM.A])])
  w.push(['treasurer A records a payment', await as(c, 'authenticated', U.treasA, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,50,$4)`, [APT.A, MM.A, FLAT.A3, U.treasA])])
  w.push(['treasurer A corrects a payment', await as(c, 'authenticated', U.treasA, `update public.living_payments set amount = 1100 where flat_id = $1`, [FLAT.A1])])
  w.push(['treasurer A deletes a payment', await as(c, 'authenticated', U.treasA, `delete from public.living_payments where flat_id = $1`, [FLAT.A1])])
  w.push(['admin A writes the ledger (upsert)', await as(c, 'authenticated', U.adminA, `insert into public.living_flat_ledger (apartment_id, maintenance_month_id, flat_id, late_fee) values ($1,$2,$3,10)`, [APT.A, MM.A, FLAT.A3])])
  w.push(['treasurer A records an expense', await as(c, 'authenticated', U.treasA, `insert into public.living_expenses (apartment_id, maintenance_month_id, description, amount, recorded_by) values ($1,$2,'bulb',100,$3)`, [APT.A, MM.A, U.treasA])])
  w.push(['admin A adds a shared service type', await as(c, 'authenticated', U.adminA, `insert into public.living_service_types (name, created_by) values ('Painter', $1)`, [U.adminA])])
  w.push(['admin A deletes a service type added by A\'s treasurer', await as(c, 'authenticated', U.adminA, `delete from public.living_service_types where id = $1`, [ST.byTreasA])])
  w.push(['owner A1 reads their membership', await as(c, 'authenticated', U.ownerA1, `select * from public.living_memberships where user_id = $1`, [U.ownerA1])])
  w.push(['a new user creates an apartment (RPC)', await as(c, 'authenticated', U.nomember, `select public.living_create_apartment(p_name => 'N', p_address => 'x', p_admin_contact => 'x', p_flat_split => 'equal', p_flat_count => 3)`)])
  w.push(['a new user joins with a code (RPC)', await as(c, 'authenticated', U.joiner, `select public.living_join_apartment('JOINAAAA', 'A3')`)])
  w.push(['a new user is attached by contact (RPC)', await as(c, 'authenticated', U.autoclaim, `select public.living_auto_claim_by_contact()`)])
  w.push(['anonymous storage read still works (storage policies call the helpers)', await as(c, 'anon', '', `select count(*) from storage.objects`)])
  w.push(['signed-in storage read still works', await as(c, 'authenticated', U.ownerA1, `select count(*) from storage.objects`)])
  return w
}

let fpSql
;(async () => {
  const c = await build('legacy_priv')
  // ── BEFORE: the actual exposure on the staging-equivalent state ─────────
  const anonSel = await as(c, 'anon', '', `select * from public.living_payments`)
  rec('BEFORE: anonymous SELECT on payments returns no rows (row-level security), but the privilege exists', anonSel.ok && anonSel.rows.length === 0, JSON.stringify(anonSel))
  const anonTrunc = await as(c, 'anon', '', `truncate public.living_payments`)
  rec('BEFORE (EXPOSURE): anon holds TRUNCATE and, given SQL access, empties the payments table; row-level security does not apply to TRUNCATE. Not reachable through the REST or GraphQL API', anonTrunc.ok, JSON.stringify(anonTrunc))
  const resTrunc = await as(c, 'authenticated', U.ownerA1, `truncate public.living_flat_ledger`)
  rec('BEFORE (EXPOSURE): a signed-in resident holds TRUNCATE on the ledger (same limitation: needs SQL access)', resTrunc.ok, JSON.stringify(resTrunc))
  const crossUpd = await as(c, 'authenticated', U.adminB, `update public.living_service_types set name = 'renamed by B' where id = $1`, [ST.byA])
  rec('BEFORE (EXPOSURE, SEC-02): admin of B renames a shared service type that admin of A created', crossUpd.ok && crossUpd.n === 1, JSON.stringify(crossUpd))
  const crossDel = await as(c, 'authenticated', U.treasB, `delete from public.living_service_types where id = $1`, [ST.byA])
  rec('BEFORE (EXPOSURE, SEC-02): treasurer of B deletes it', crossDel.ok && crossDel.n === 1, JSON.stringify(crossDel))
  const forged = await as(c, 'authenticated', U.treasB, `insert into public.living_event_categories (name, created_by) values ('x', $1)`, [U.adminA])
  rec('BEFORE (EXPOSURE, SEC-02): treasurer of B adds a shared entry recorded as created by admin of A', forged.ok, JSON.stringify(forged))
  const crossFlat = await as(c, 'authenticated', U.ownerA1, `select flat_id from public.living_flat_ledger where flat_id = $1 union all select flat_id from public.living_payments where flat_id = $1`, [FLAT.A2])
  rec('BEFORE (FINDING, owner decision): resident of flat A1 reads flat A2\'s ledger and payments in the same apartment', crossFlat.ok && crossFlat.rows.length === 2, JSON.stringify(crossFlat))
  const crossApt = await as(c, 'authenticated', U.ownerA1, `select * from public.living_payments where apartment_id = $1`, [APT.B])
  rec('BEFORE: a resident of A reads nothing of apartment B (cross-apartment reads are blocked)', crossApt.ok && crossApt.rows.length === 0, JSON.stringify(crossApt))
  const crossWrite = await as(c, 'authenticated', U.adminA, `insert into public.living_payments (apartment_id, maintenance_month_id, flat_id, amount, recorded_by) values ($1,$2,$3,1,$4)`, [APT.B, MM.B, FLAT.B1, U.adminA])
  rec('BEFORE: admin of A cannot record a payment in apartment B', !crossWrite.ok && crossWrite.code === '42501', JSON.stringify(crossWrite))
  const resWrite = await as(c, 'authenticated', U.ownerA1, `update public.living_payments set amount = 1 where flat_id = $1`, [FLAT.A1])
  rec('BEFORE: a resident cannot change a payment (0 rows)', resWrite.ok && resWrite.n === 0, JSON.stringify(resWrite))
  for (const [label, sql, expect] of [
    ['living_create_apartment (5 arguments)', `select public.living_create_apartment(p_name => 'n', p_address => 'a', p_admin_contact => 'c', p_flat_split => 'equal', p_flat_count => 3)`, (r) => !r.ok && /not authenticated/.test(r.msg)],
    ['living_join_apartment', `select public.living_join_apartment('JOINAAAA','A3')`, (r) => !r.ok && /not authenticated/.test(r.msg)],
    ['living_auto_claim_by_contact', `select public.living_auto_claim_by_contact()`, (r) => !r.ok && /not authenticated/.test(r.msg)],
    ['living_generate_join_code', `select public.living_generate_join_code() as v`, (r) => r.ok && /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(r.rows[0].v)],
    ['living_my_apartment_id / my_role / owner_flat_id', `select public.living_my_apartment_id() a, public.living_my_role() r, public.living_owner_flat_id() f`, (r) => r.ok && r.rows[0].a === null && r.rows[0].r === null && r.rows[0].f === null],
    ['living_enforce_admin_cap (trigger function)', `select public.living_enforce_admin_cap()`, (r) => !r.ok],
  ]) { const r = await as(c, 'anon', '', sql); rec(`BEFORE: anonymous call of ${label} gains nothing`, expect(r), JSON.stringify(r)) }
  const probe = await as(c, 'anon', '', `select public.living_apartment_has_members($1) v`, [APT.A])
  rec('BEFORE (minor): anonymous living_apartment_has_members tells whether a known apartment ID has members', probe.ok && probe.rows[0].v === true, JSON.stringify(probe))
  const wBefore = await legacyWorkflows(c)
  rec('BEFORE: every legitimate legacy workflow works (baseline for the comparison)', wBefore.every(([, r]) => r.ok), wBefore.filter(([, r]) => !r.ok).map(([n, r]) => n + ': ' + r.msg).join(' | '))

  fpSql = `select string_agg(t || ':' || h, ' ' order by t) f from (select c.relname t, (xpath('/row/h/text()', query_to_xml(format('select coalesce(md5(string_agg(x::text, %L order by x::text)), %L) as h from public.%I x', '|', 'empty', c.relname), false, true, '')))[1]::text h
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname ~ '^living_') z`
  const fpBefore = (await c.query(fpSql)).rows[0].f
  const v0 = (await c.query(read(VERIFY))).rows
  rec('PRE-CHECK: the read-only verification FAILS before the hardening (the exposures are present)', verdict(v0) === 'FAIL' && v0[0].seq === 0, failing(v0))
  // ── THE HARDENING PACKAGE ──────────────────────────────────────────────
  const sql = read(HARDENING)
  let applied = null; try { await c.query(sql); applied = true } catch (e) { applied = e.message }
  rec('HARDENING: the package applies in one transaction and its own assertions pass', applied === true, applied)
  let again = null; try { await c.query(sql); again = true } catch (e) { again = e.message }
  rec('HARDENING: a second run is accepted (idempotent) and changes nothing further', again === true, again)
  rec('HARDENING: every stored Living record keeps its exact values (row fingerprints of all 31 tables identical before and after)', (await c.query(fpSql)).rows[0].f === fpBefore, 'fingerprints differ')

  // ── AFTER ──────────────────────────────────────────────────────────────
  const a1 = await as(c, 'anon', '', `select * from public.living_payments`)
  rec('AFTER: anonymous SELECT on payments is refused outright (permission denied)', denied(a1), JSON.stringify(a1))
  const a2 = await as(c, 'anon', '', `truncate public.living_payments`)
  rec('AFTER: anonymous TRUNCATE is refused', denied(a2), JSON.stringify(a2))
  const a3 = await as(c, 'authenticated', U.ownerA1, `truncate public.living_flat_ledger`)
  rec('AFTER: signed-in TRUNCATE is refused', denied(a3), JSON.stringify(a3))
  const a4 = await as(c, 'anon', '', `insert into public.living_apartments (name, address, admin_contact, join_code, created_by) values ('x','x','x','ZZZZ',$1)`, [U.adminA])
  rec('AFTER: anonymous INSERT is refused', denied(a4), JSON.stringify(a4))
  const refusedMsg = (r) => denied(r) && /added by another apartment/.test(r.msg)
  const a5 = await as(c, 'authenticated', U.adminB, `update public.living_service_types set name = 'renamed by B' where id = $1`, [ST.byA])
  rec('AFTER (SEC-02 fixed): admin of B renaming A\'s shared entry is REFUSED with a readable error (not a silent 0 rows)', refusedMsg(a5), JSON.stringify(a5))
  const a6 = await as(c, 'authenticated', U.treasB, `delete from public.living_service_types where id = $1`, [ST.byA])
  rec('AFTER (SEC-02 fixed): treasurer of B deleting it is REFUSED with a readable error, so the legacy screen shows the message instead of "Removed."', refusedMsg(a6), JSON.stringify(a6))
  const a6b = await as(c, 'authenticated', U.adminB, `delete from public.living_service_types`)
  rec('AFTER: a delete that would include another apartment\'s entries is refused as a whole (nothing is deleted)', refusedMsg(a6b), JSON.stringify(a6b))
  const a6c = await as(c, 'authenticated', U.adminA, `update public.living_service_types set created_by = $2 where id = $1`, [ST.byA, U.adminB])
  rec('AFTER: the creator of a shared entry cannot be changed (no hand-over of ownership)', denied(a6c), JSON.stringify(a6c))
  const a6d = await as(c, 'authenticated', U.adminA, `update public.living_service_types set name = 'Plumbing' where id = $1`, [ST.byTreasA])
  rec('AFTER: admin A can still rename an entry A\'s treasurer added', a6d.ok && a6d.n === 1, JSON.stringify(a6d))
  const a6e = await as(c, 'service_role', '', `delete from public.living_service_types where id = $1`, [ST.byA])
  rec('AFTER: service-role maintenance (no signed-in user) is unchanged', a6e.ok && a6e.n === 1, JSON.stringify(a6e))
  const a6f = (await c.query(`select name from public.living_service_types where id = $1`, [ST.byA])).rows[0]
  rec('AFTER: the refused attempts left A\'s entry exactly as it was', a6f && a6f.name === 'Plumber', JSON.stringify(a6f))
  const a7 = await as(c, 'authenticated', U.treasB, `insert into public.living_event_categories (name, created_by) values ('x', $1)`, [U.adminA])
  rec('AFTER (SEC-02 fixed): an entry cannot be recorded as created by someone else', denied(a7), JSON.stringify(a7))
  const a8 = await as(c, 'authenticated', U.ownerA1, `insert into public.living_service_types (name, created_by) values ('x', $1)`, [U.ownerA1])
  rec('AFTER: a resident still cannot add to the shared lists', denied(a8), JSON.stringify(a8))
  const a9 = await as(c, 'authenticated', U.adminB, `select count(*)::int n from public.living_service_types`)
  rec('AFTER: admins still see the whole shared list (reading unchanged)', a9.ok && a9.rows[0].n === 3, JSON.stringify(a9))
  for (const [label, sql2] of [['living_create_apartment (5 arguments)', `select public.living_create_apartment(p_name => 'n', p_address => 'a', p_admin_contact => 'c', p_flat_split => 'equal', p_flat_count => 3)`], ['living_join_apartment', `select public.living_join_apartment('JOINAAAA','A3')`],
    ['living_auto_claim_by_contact', `select public.living_auto_claim_by_contact()`], ['living_apartment_has_members', `select public.living_apartment_has_members('${APT.A}')`], ['living_generate_join_code', `select public.living_generate_join_code()`]]) {
    const r = await as(c, 'anon', '', sql2); rec(`AFTER: anonymous call of ${label} is refused (permission denied)`, denied(r), JSON.stringify(r))
  }
  const old4 = (await c.query(`select has_function_privilege('anon', 'public.living_create_apartment(text,text,text,text)'::regprocedure, 'execute') a, has_function_privilege('authenticated', 'public.living_create_apartment(text,text,text,text)'::regprocedure, 'execute') u`)).rows[0]
  rec('AFTER: the older 4-argument living_create_apartment (production only) is closed to anon too, and kept for signed-in users', old4.a === false && old4.u === true, JSON.stringify(old4))
  const helpers = await as(c, 'anon', '', `select public.living_my_apartment_id() a, public.living_my_role() r`)
  rec('AFTER: the three policy helpers stay callable by anon and still return nothing to them', helpers.ok && helpers.rows[0].a === null && helpers.rows[0].r === null, JSON.stringify(helpers))
  const cf = await as(c, 'authenticated', U.ownerA1, `select flat_id from public.living_flat_ledger where flat_id = $1`, [FLAT.A2])
  rec('AFTER (unchanged, owner decision): a resident can still read other flats\' ledger in the same apartment', cf.ok && cf.rows.length === 1, JSON.stringify(cf))
  const wAfter = await legacyWorkflows(c)
  for (const [n, r] of wAfter) rec(`AFTER, LEGACY WORKFLOW PRESERVED: ${n}`, r.ok, r.msg)
  const sr = await as(c, 'service_role', '', `select count(*)::int n from public.living_payments`)
  rec('AFTER: service_role is unchanged', sr.ok && sr.rows[0].n === 3, JSON.stringify(sr))

  const v1 = (await c.query(read(VERIFY))).rows
  rec('POST-CHECK: the read-only verification PASSES after the hardening', verdict(v1) === 'PASS', failing(v1))
  await c.query(read(RECOVER))
  const v2 = (await c.query(read(VERIFY))).rows, back = await as(c, 'authenticated', U.adminB, `update public.living_service_types set name = 'x' where id = $1`, [ST.byA]), backT = await as(c, 'anon', '', `truncate public.living_payments`)
  rec('RECOVERY: the forward recovery restores exactly the old behaviour (verification FAILS again, cross-apartment change and anon TRUNCATE work again)', verdict(v2) === 'FAIL' && back.ok && back.n === 1 && backT.ok, JSON.stringify([failing(v2), back, backT]))
  await c.query(read(HARDENING))
  const v3 = (await c.query(read(VERIFY))).rows
  rec('RECOVERY: re-applying the hardening after a recovery passes the verification again', verdict(v3) === 'PASS', failing(v3))
  // ── COMPATIBILITY: the whole financial manifest on top of the hardened state ─
  const pk = manifest.ordered(); let failedAt = null
  for (const p of pk) { try { await c.query(read(path.join(SUP, 'proposed', p.file))) } catch (e) { failedAt = p.key + ' ' + p.file + ': ' + e.message; break } }
  rec(`COMPATIBILITY: all ${pk.length} manifest packages (1 to 7i) apply in order on top of the hardened staging-equivalent state`, failedAt === null, failedAt)
  if (failedAt === null) {
    const cv = (await c.query(read(path.join(SUP, 'proposed', 'cumulative-verification.sql')))).rows
    rec('COMPATIBILITY: the cumulative verification passes', verdict(cv) === 'PASS', failing(cv))
    const leaks = (await c.query(`select c.relname, g.grantee, g.privilege_type from information_schema.role_table_grants g join pg_class c on c.relname = g.table_name and c.relnamespace = 'public'::regnamespace
      where g.table_schema = 'public' and g.grantee in ('anon','authenticated') and c.relname ~ '^(biz|fnd)_' order by 1,2,3`)).rows
    const byPriv = {}; for (const l of leaks) byPriv[l.grantee + ':' + l.privilege_type] = (byPriv[l.grantee + ':' + l.privilege_type] || 0) + 1
    const writeLeaks = leaks.filter((l) => /INSERT|UPDATE|DELETE|TRUNCATE|TRIGGER|REFERENCES|MAINTAIN/.test(l.privilege_type))
    rec(`COMPATIBILITY: under staging's default privileges, no new biz_/fnd_ table is left with a client write, TRUNCATE, TRIGGER, REFERENCES or MAINTAIN privilege (${JSON.stringify(byPriv)})`, writeLeaks.length === 0,
      [...new Set(writeLeaks.map((l) => l.relname))].length + ' tables, e.g. ' + writeLeaks.slice(0, 6).map((l) => `${l.relname}:${l.grantee}:${l.privilege_type}`).join(' '))
    const anonFn = (await c.query(`select p.oid::regprocedure::text s from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(biz|fnd)_' and has_function_privilege('anon', p.oid, 'execute')`)).rows
    rec('COMPATIBILITY: no new biz_/fnd_ function is executable by anon', anonFn.length === 0, anonFn.slice(0, 5).map((r) => r.s).join(' '))
    const still = (await c.query(`select count(*)::int n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname ~ '^living_' and c.relkind = 'r' and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('authenticated', c.oid, 'TRUNCATE'))`)).rows[0].n
    rec('COMPATIBILITY: the packages do not re-open the hardened legacy privileges', still === 0, still + ' tables')
    const wPost = await legacyWorkflows(c)
    const broken = wPost.filter(([, r]) => !r.ok)
    rec(`AFTER PACKAGES 1 TO 7i: legacy workflows (recorded, the cutover freezes legacy writes per apartment): ${wPost.length - broken.length} of ${wPost.length} still work`, true, '')
    for (const [n, r] of broken) console.log('   info: after the packages, legacy workflow refused: ' + n + ' -> ' + (r.msg || '').slice(0, 160))
    results.push({ name: 'info: legacy workflows refused after packages 1 to 7i', ok: true, detail: broken.map(([n, r]) => n + ': ' + (r.msg || '').slice(0, 160)).join(' | ') })
  }
  await c.end()
  // ── PRODUCTION-ACTUAL VARIANT: L1 ALONE on the state production is in today (D1.1A only; NXP-018 and NXP-020..023 not applied; production defaults) ─
  const p = await build('legacy_priv_prod', 'production')
  const pFp = (await p.query(fpSql)).rows[0].f
  const pw0 = await legacyWorkflows(p)
  rec('PRODUCTION STATE: every legitimate legacy workflow works before L1', pw0.every(([, r]) => r.ok), pw0.filter(([, r]) => !r.ok).map(([n, r]) => n + ': ' + r.msg).join(' | '))
  const pv0 = (await p.query(read(VERIFY))).rows
  rec('PRODUCTION STATE: the pre-check FAILS before L1 (the exposures are present)', verdict(pv0) === 'FAIL', failing(pv0))
  let pApplied = null; try { await p.query(read(HARDENING)); pApplied = true } catch (e) { pApplied = e.message }
  rec('PRODUCTION STATE: L1 applies on its own, without NXP-018 or NXP-020..023, and its assertions pass', pApplied === true, pApplied)
  const pv1 = (await p.query(read(VERIFY))).rows
  rec('PRODUCTION STATE: the post-check PASSES after L1', verdict(pv1) === 'PASS', failing(pv1))
  rec('PRODUCTION STATE: every stored Living record keeps its exact values', (await p.query(fpSql)).rows[0].f === pFp, 'fingerprints differ')
  const pg1 = (await p.query(`select has_function_privilege('anon', 'public.living_shared_list_guard()'::regprocedure, 'execute') a`)).rows[0]
  rec('PRODUCTION STATE: production\'s default function privileges do not leave the new guard executable by anon', pg1.a === false, JSON.stringify(pg1))
  const pr1 = await as(p, 'authenticated', U.treasB, `delete from public.living_service_types where id = $1`, [ST.byA])
  rec('PRODUCTION STATE: a cross-apartment delete is refused with the readable error', denied(pr1) && /added by another apartment/.test(pr1.msg), JSON.stringify(pr1))
  const pr2 = await as(p, 'anon', '', `select count(*) from public.living_flats`)
  rec('PRODUCTION STATE: anonymous table access is refused', denied(pr2), JSON.stringify(pr2))
  const pw1 = await legacyWorkflows(p)
  for (const [n, r] of pw1) rec(`PRODUCTION STATE, LEGACY WORKFLOW PRESERVED: ${n}`, r.ok, r.msg)
  // L1 does NOT include NXP-018: record (as information) that the dispute/note functions are still callable by signed-in users from another apartment.
  const nx = (await p.query(`select has_function_privilege('anon', 'public.living_raise_dispute(uuid,text)'::regprocedure, 'execute') a`)).rows[0]
  results.push({ name: 'info: after L1 alone, living_raise_dispute / living_set_reading_note keep their legacy bodies (NXP-018 is a separate package); anon EXECUTE = ' + nx.a, ok: true, detail: '' })
  console.log('   info: after L1 alone, NXP-018 functions unchanged; anon execute = ' + nx.a)
  await p.end()
  const a = new Client({ connectionString: BASE }); await a.connect(); await a.query('drop database if exists legacy_priv with (force)'); await a.query('drop database if exists legacy_priv_prod with (force)'); await a.end()
  fs.writeFileSync(outPath, JSON.stringify({ when: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: fails, results }, null, 1))
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`)
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })

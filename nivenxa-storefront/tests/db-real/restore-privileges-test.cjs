/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-01 (code review, 18 Dec 2026): a restored copy must have EXACTLY the source's privileges, even on a target whose defaults are permissive (a new
// Supabase project grants every new public table, sequence and function to anon, authenticated and service_role). Until the fix the export only ADDED
// grants and never revoked, so a restore onto such a target came out wider than the source; tests on plain PostgreSQL (no such defaults) could not see it.
// This test restores onto targets planted with representative permissive defaults and incorrect grants, with a backup made by the corrected export and
// with one shaped like the backups made before it (b19), and proves that the verification FAILS whenever unexpected access remains.
// LOCAL PostgreSQL only; creates and drops its own databases (rp_source, rp_target) and a temporary folder.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/restore-privileges-test.cjs [results.json]
const fs = require('fs'), path = require('path'), os = require('os')
const { spawnSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const core = require('../../scripts/lib/restore-core.cjs')
const { RESET_DEFAULT_PRIVILEGES } = require('../../scripts/lib/db-inventory.cjs')
const { HISTORY_DDL } = require('../../scripts/ops/migrate.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
const ROOT = path.join(__dirname, '..', '..')
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nivenxa-rp-'))
const childEnv = () => { const e = {}; for (const [k, v] of Object.entries(process.env)) if (!/^(SUPABASE_|NEXT_PUBLIC_SUPABASE|NIVENXA_TARGET|NIVENXA_ALLOW_)/i.test(k)) e[k] = v; return e }

// the source: privileges of every kind the Living database uses
const SOURCE_SQL = `
  create table public.ledger (id bigint generated always as identity primary key, flat text not null, amount numeric(20,3) not null, note text);
  create table public.flats (id int primary key, label text, owner_email text, secret_note text);
  create sequence public.receipt_seq;
  create view public.v_ledger with (security_barrier = true) as select id, flat, amount from public.ledger;
  create function public.f_member() returns int language sql as $$ select 1 $$;
  create function public.f_internal() returns int language sql security definer set search_path = '' as $$ select 2 $$;
  revoke execute on function public.f_internal() from public;
  revoke execute on function public.f_member() from public;
  grant execute on function public.f_member() to authenticated;
  alter table public.ledger enable row level security;
  create policy ledger_read on public.ledger for select to authenticated using (true);
  grant select on public.ledger, public.v_ledger to authenticated;
  grant select (id, label) on public.flats to authenticated;           -- column-level grant (R51B pattern)
  grant usage on sequence public.receipt_seq to service_role;
  grant select, insert, update, delete on public.ledger to service_role;
  alter default privileges for role postgres revoke execute on functions from public;
  alter default privileges for role postgres in schema public grant select on tables to service_role;
  insert into public.ledger (flat, amount) values ('A1', 100.000), ('A2', 250.500);
  insert into public.flats values (1, 'A1', 'a1@example.invalid', 'x'), (2, 'A2', 'a2@example.invalid', 'y');`
// representative permissive defaults of a new Supabase project, plus hostile extras a target might carry
const PERMISSIVE = `
  alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges for role postgres grant all on tables to anon;
  grant all on schema public to anon, authenticated, service_role;`

const API = 'public, anon, authenticated, service_role'
// a backup shaped like those made BEFORE the fix (b19): no reset, no schema privileges, no per-object revokes, the old function form
function oldStyle(stmts) {
  const out = []
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i]
    if (RESET_DEFAULT_PRIVILEGES.includes(s) || /^revoke all on schema public from /.test(s) || /^grant .* on schema public to /.test(s) || /^revoke all on (table|sequence) public\./.test(s)) continue
    const fm = s.match(/^revoke all on function (.+) from public, anon, authenticated, service_role$/)
    if (fm) { if (stmts[i + 1] !== `grant execute on function ${fm[1]} to public`) out.push(`revoke execute on function ${fm[1]} from public`); continue }
    out.push(s)
  }
  return out
}

async function restoreInto(dir, { plant, rawDdl } = {}) {
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  await admin.query('drop database if exists rp_target with (force)'); await admin.query(`create database rp_target encoding 'UTF8' template template0`); await admin.end()
  const c = new Client({ connectionString: urlFor('rp_target') }); await c.connect()
  await c.query("set timezone = 'UTC'"); await c.query(core.PLATFORM_STUBS)
  if (plant) await c.query(plant)
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  let failures = []
  if (rawDdl) { for (const s of core.ddlStatements(dir).statements) { try { await c.query(s) } catch (e) { failures.push(e.message) } } }   // the restore as it was before the fix
  else failures = (await core.applyStructure(c, dir)).failures
  await c.query('set session_replication_role = replica')
  for (const t of [...Object.keys(m.tables), ...Object.keys(m.schemaTables || {})]) await core.loadTable(c, t, fs.readFileSync(path.join(dir, 'data', `${t}.ndjson`), 'utf8').split('\n').filter(Boolean))
  await c.query('set session_replication_role = origin')
  await core.restoreSequences(c, m)
  return { c, failures }
}
const diffs = (cmp) => Object.entries(cmp.categories).filter(([, v]) => v.missingCount || v.extraCount).map(([k, v]) => `${k}: -${v.missingCount} +${v.extraCount} ${[...v.missing, ...v.extra].slice(0, 2).join(' / ')}`)

;(async () => {
  console.log('== CR-01: restored privileges are exact, also on permissive targets ==')
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  for (const d of ['rp_source', 'rp_target']) await admin.query(`drop database if exists ${d} with (force)`)
  await admin.query(`create database rp_source encoding 'UTF8' template template0`); await admin.end()
  const src = new Client({ connectionString: urlFor('rp_source') }); await src.connect()
  await src.query(core.PLATFORM_STUBS); await src.query(SOURCE_SQL); await src.query(HISTORY_DDL)
  rec('the source itself has no unexpected access', (await core.unexpectedAccess(src)).length === 0, (await core.unexpectedAccess(src)).join('; '))
  await src.end()
  const u = new URL(BASE)
  const B = path.join(TMP, 'backup')
  const ex = spawnSync(process.execPath, ['scripts/ops/export-database.cjs', '--out', B, '--envfile', path.join(TMP, 'none')], { cwd: ROOT, encoding: 'utf8',
    env: { ...childEnv(), SUPABASE_host: u.hostname, SUPABASE_port: u.port || '5432', SUPABASE_database: 'rp_source', SUPABASE_user: decodeURIComponent(u.username), SUPABASE_DB_PASSWORD: decodeURIComponent(u.password), NIVENXA_DB_SSL: '0' } })
  rec('export of the source completes', ex.status === 0, (ex.stdout || '') + (ex.stderr || ''))
  const stmts = core.ddlStatements(B).statements
  const invSrc = JSON.parse(fs.readFileSync(path.join(B, 'inventory.json'), 'utf8'))
  rec('the export starts by resetting the owner default privileges (before any object is created)', RESET_DEFAULT_PRIVILEGES.every((s, i) => stmts[i + 1] === s) && stmts.findIndex((s) => /^create table/.test(s)) > RESET_DEFAULT_PRIVILEGES.length, stmts.slice(0, 3).join(' | '))
  rec('every table, view and sequence is revoked from PUBLIC and the API roles before its grants', ['ledger', 'flats', 'v_ledger'].every((t) => stmts.indexOf(`revoke all on table public."${t}" from ${API}`) > -1 && stmts.indexOf(`revoke all on table public."${t}" from ${API}`) < stmts.findIndex((s) => s.startsWith(`grant `) && s.includes(`public."${t}"`))) && stmts.includes(`revoke all on sequence public."receipt_seq" from ${API}`))
  rec('the public schema privileges are exported exactly', stmts.includes(`revoke all on schema public from ${API}`) && stmts.some((s) => /^grant USAGE on schema public to "anon"$/.test(s)) && !stmts.some((s) => /^grant .*CREATE.* on schema public to "?(anon|authenticated|service_role)/.test(s)))
  rec('the inventory records the public schema privileges', Array.isArray(invSrc.schema_privileges) && invSrc.schema_privileges.length === 4, JSON.stringify(invSrc.schema_privileges))

  // 1. the defect, reproduced: the old restore (no reset) of an old-style backup on a permissive target comes out WIDER, and the checks catch it
  const OLD = path.join(TMP, 'old-style'); fs.cpSync(B, OLD, { recursive: true })
  fs.writeFileSync(path.join(OLD, 'ddl-statements.json'), JSON.stringify(oldStyle(stmts), null, 1))
  const invOld = JSON.parse(fs.readFileSync(path.join(OLD, 'inventory.json'), 'utf8')); delete invOld.schema_privileges; fs.writeFileSync(path.join(OLD, 'inventory.json'), JSON.stringify(invOld, null, 1))
  let r = await restoreInto(OLD, { plant: PERMISSIVE, rawDdl: true })
  let cmp = await core.compareWithBackupInventory(r.c, OLD), ua = await core.unexpectedAccess(r.c)
  const wid = await r.c.query(`select has_table_privilege('anon', 'public.flats', 'select') a, has_table_privilege('anon', 'public.ledger', 'truncate') b, has_column_privilege('authenticated', 'public.flats', 'secret_note', 'select') col`)
  rec('DEFECT REPRODUCED: old export + old restore on a permissive target gives anon SELECT and TRUNCATE and exposes a hidden column', wid.rows[0].a && wid.rows[0].b && wid.rows[0].col, JSON.stringify(wid.rows[0]))
  rec('... and the inventory comparison FAILS on it (privileges and default privileges)', !cmp.equal && cmp.categories.privileges.extraCount > 0 && cmp.categories.default_privileges.extraCount > 0, diffs(cmp).join(' | '))
  rec('... and the unexpected-access rule FAILS on CREATE on the public schema', ua.some((x) => /^schema public grants CREATE to (anon|authenticated|service_role)/.test(x)), ua.slice(0, 3).join('; '))
  await r.c.end()

  // 2. the fix: old-style backup (b19 shape), corrected restore (reset first) on the same permissive target
  r = await restoreInto(OLD, { plant: PERMISSIVE })
  cmp = await core.compareWithBackupInventory(r.c, OLD)
  rec('b19-shaped backup + corrected restore on a permissive target: every structure statement ran', r.failures.length === 0, r.failures.slice(0, 3).join(' | '))
  rec('... privileges, column grants, default privileges and owners equal the source exactly', diffs(cmp).length === 0, diffs(cmp).join(' | '))
  ua = await core.unexpectedAccess(r.c)
  rec('... but the public schema keeps the target\'s CREATE grants (not recorded in that backup) and the unexpected-access rule FAILS on them', ua.length > 0 && ua.every((x) => /^schema public grants CREATE/.test(x)), ua.join('; '))
  await r.c.end()

  // 3. the fix: corrected backup + corrected restore on the permissive target: exact, nothing unexpected
  r = await restoreInto(B, { plant: PERMISSIVE })
  cmp = await core.compareWithBackupInventory(r.c, B); ua = await core.unexpectedAccess(r.c)
  rec('corrected backup + restore on a permissive target: every structure statement ran', r.failures.length === 0, r.failures.slice(0, 3).join(' | '))
  rec('... every category equal to the source, public schema privileges included', cmp.equal && cmp.categories.schema_privileges.source === 4 && !cmp.categories.schema_privileges.missingCount, diffs(cmp).join(' | '))
  rec('... no unexpected access remains', ua.length === 0, ua.join('; '))
  const one = async (sql) => (await r.c.query(sql)).rows[0]
  const p = await one(`select has_table_privilege('anon', 'public.flats', 'select') anon_flats, has_table_privilege('anon', 'public.ledger', 'truncate') anon_trunc,
      has_column_privilege('authenticated', 'public.flats', 'secret_note', 'select') auth_secret, has_column_privilege('authenticated', 'public.flats', 'label', 'select') auth_label,
      has_function_privilege('anon', 'public.f_internal()', 'execute') anon_internal, has_function_privilege('authenticated', 'public.f_member()', 'execute') auth_member,
      has_sequence_privilege('anon', 'public.receipt_seq', 'usage') anon_seq, has_schema_privilege('anon', 'public', 'create') anon_create`)
  rec('... behaviour: anon has no table, function, sequence or CREATE access; authenticated sees only the granted columns', !p.anon_flats && !p.anon_trunc && !p.auth_secret && p.auth_label && !p.anon_internal && p.auth_member && !p.anon_seq && !p.anon_create, JSON.stringify(p))
  await r.c.query(`create table public.t_later (x int); create function public.f_later() returns int language sql as $$ select 1 $$`)
  const later = await one(`select has_table_privilege('anon', 'public.t_later', 'select') anon_t, has_table_privilege('service_role', 'public.t_later', 'select') sr_t, has_function_privilege('anon', 'public.f_later()', 'execute') anon_f`)
  rec('... objects created later get the SOURCE default privileges, not the target\'s permissive ones', !later.anon_t && later.sr_t && !later.anon_f, JSON.stringify(later))
  await r.c.query('drop table public.t_later; drop function public.f_later()')

  // 4. planted incorrect grants after the restore: each one makes the verification FAIL
  const PLANTS = [
    ['TRUNCATE on a table for anon', 'grant truncate on public.ledger to anon', 'revoke truncate on public.ledger from anon', 'inventory'],
    ['a hidden column readable by authenticated', 'grant select (secret_note) on public.flats to authenticated', 'revoke select (secret_note) on public.flats from authenticated', 'inventory'],
    ['EXECUTE on an internal function for PUBLIC', 'grant execute on function public.f_internal() to public', 'revoke execute on function public.f_internal() from public', 'inventory'],
    ['a sequence usable by anon', 'grant usage on sequence public.receipt_seq to anon', 'revoke usage on sequence public.receipt_seq from anon', 'inventory'],
    ['CREATE on the public schema for authenticated', 'grant create on schema public to authenticated', 'revoke create on schema public from authenticated', 'both'],
    ['a permissive default privilege for anon', 'alter default privileges for role postgres in schema public grant insert on tables to anon', 'alter default privileges for role postgres in schema public revoke insert on tables from anon', 'inventory'],
    ['a table grant to a role that is not an API role', 'create role rp_stray nologin; grant select on public.flats to rp_stray', 'revoke select on public.flats from rp_stray; drop role rp_stray', 'unexpected'],
    ['a default privilege for a role that is not an API role', 'create role rp_stray nologin; alter default privileges for role postgres grant select on tables to rp_stray', 'alter default privileges for role postgres revoke select on tables from rp_stray; drop role rp_stray', 'unexpected'],
    ['access to the migration history for service_role', 'grant usage on schema nivenxa_ops to service_role; grant select on nivenxa_ops.migration_history to service_role', 'revoke select on nivenxa_ops.migration_history from service_role; revoke usage on schema nivenxa_ops from service_role', 'both'],
    ['access through membership in a role with grants', 'create role rp_wide nologin; grant select on public.flats to rp_wide; grant rp_wide to anon', 'revoke rp_wide from anon; revoke select on public.flats from rp_wide; drop role rp_wide', 'both'],
  ]
  for (const [name, plant, undo, by] of PLANTS) {
    await r.c.query(plant)
    const c2 = await core.compareWithBackupInventory(r.c, B), u2 = await core.unexpectedAccess(r.c)
    const caught = (by === 'inventory' ? !c2.equal : by === 'unexpected' ? u2.length > 0 : !c2.equal && u2.length > 0)
    rec(`planted: ${name} -> verification FAILS (${by === 'both' ? 'inventory and unexpected-access rule' : by === 'inventory' ? 'inventory comparison' : 'unexpected-access rule'})`, caught, `equal=${c2.equal} unexpected=${u2.length} ${diffs(c2).join(' | ')}`)
    await r.c.query(undo)
  }
  cmp = await core.compareWithBackupInventory(r.c, B); ua = await core.unexpectedAccess(r.c)
  rec('after removing each planted grant the copy is exact again (the checks do not drift)', cmp.equal && ua.length === 0, diffs(cmp).join(' | ') + ua.join('; '))
  await r.c.end()

  // 5. a target planted with incorrect grants BEFORE the restore (schema and defaults) is corrected by the restore itself
  r = await restoreInto(B, { plant: PERMISSIVE + ' grant create on schema public to public; alter default privileges for role postgres grant all on sequences to authenticated;' })
  cmp = await core.compareWithBackupInventory(r.c, B); ua = await core.unexpectedAccess(r.c)
  rec('a target with planted schema CREATE and global defaults is restored exactly (nothing unexpected remains)', cmp.equal && ua.length === 0 && r.failures.length === 0, diffs(cmp).join(' | ') + ua.join('; ') + r.failures.join(' | '))
  await r.c.end()

  // 6. the local rehearsal tools also report the new check
  const rr = spawnSync(process.execPath, ['scripts/ops/restore-rehearsal.cjs', '--backup', B, '--db', 'rp_target'], { cwd: ROOT, encoding: 'utf8', env: { ...childEnv(), NIVENXA_DB_SSL: '0' } })
  rec('restore-rehearsal passes and reports "no unexpected access remains: 0"', rr.status === 0 && /OK   no unexpected access remains: 0 unexpected grant/.test(rr.stdout), (rr.stdout || '').slice(-500) + (rr.stderr || ''))
  const vv = spawnSync(process.execPath, ['scripts/ops/verify-export-local.cjs', B], { cwd: ROOT, encoding: 'utf8', env: { ...childEnv(), NIVENXA_DB_SSL: '0' } })
  rec('verify-export-local passes and reports the unexpected-access check', vv.status === 0 && /PASS no unexpected access: 0/.test(vv.stdout) && /PASS schema_privileges: 4\/4/.test(vv.stdout), (vv.stdout || '').slice(-500))

  const a2 = new Client({ connectionString: BASE }); await a2.connect()
  for (const d of ['rp_source', 'rp_target', 'restore_check']) await a2.query(`drop database if exists ${d} with (force)`)
  await a2.end()
  fs.rmSync(TMP, { recursive: true, force: true })
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ test: 'restore-privileges-test', results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-03 (code review, 18 Dec 2026): the R52 recovery tool (scripts/ops/r52-stack-restore.cjs) must confirm the exact isolated target, refuse production,
// hosted staging, the acceptance and owner clusters, non-empty and previously used targets, restrict and always remove its decrypted copy, detect
// incomplete attempts, support controlled cleanup and safe retry, and never destroy a database. It also proves CR-01 end to end through the tool: a
// restore onto a target with permissive defaults verifies exactly, and a planted grant makes verify FAIL.
// The tool only accepts the "postgres" database of a server without nivenxa_* databases, so this test needs a DEDICATED THROWAWAY local cluster: it adds
// stand-in auth and storage schemas to that cluster's "postgres" database and removes them at the end. It refuses to run without R52_TEST_DEDICATED_CLUSTER=1.
// No Supabase API is reached: the backup has no accounts, buckets or files, so the restore needs none; API steps that would be needed are refused or
// fail against an unreachable local port, which is part of what is tested.
//   R52_TEST_DEDICATED_CLUSTER=1 NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node tests/db-real/r52-restore-safety-test.cjs [results.json]
const fs = require('fs'), path = require('path'), os = require('os')
const { spawnSync } = require('child_process')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../../scripts/lib/target-guard.cjs')
const core = require('../../scripts/lib/restore-core.cjs')
const bc = require('../../scripts/ops/backup-crypto.cjs')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('Local PostgreSQL only.'); process.exit(3) }
if (process.env.R52_TEST_DEDICATED_CLUSTER !== '1') { console.error('This test changes the "postgres" database of the cluster: run it only on a dedicated throwaway cluster, with R52_TEST_DEDICATED_CLUSTER=1.'); process.exit(3) }
const ROOT = path.join(__dirname, '..', '..')
const u0 = new URL(BASE)
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const TARGET_ID = `${u0.hostname}:${u0.port || '5432'}/postgres`
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 400))) }
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nivenxa-r52t-'))
const TP = path.join(TMP, 'tmp-parent'); fs.mkdirSync(TP)
const baseEnv = () => { const e = {}; for (const [k, v] of Object.entries(process.env)) if (!/^(SUPABASE_|NEXT_PUBLIC_SUPABASE|NIVENXA_TARGET|NIVENXA_ALLOW_|R52_)/i.test(k)) e[k] = v; return e }
const tool = (args, extra = {}) => { const r = spawnSync(process.execPath, ['scripts/ops/r52-stack-restore.cjs', ...args], { cwd: ROOT, encoding: 'utf8', env: { ...baseEnv(), ...extra }, timeout: 300000 }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
const leftCopies = () => fs.readdirSync(TP).filter((n) => /^r52-decrypted-/.test(n)).length
const API = 'http://127.0.0.1:9'   // nothing listens: any API call fails
const SVC = { R52_SERVICE_KEY: 'test-only-not-a-key' }

;(async () => {
  console.log('== CR-03: R52 recovery tool safety (and CR-01 through the tool) ==')
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  // a cluster that holds Living databases (the baseline template, synthetic or acceptance data) is not dedicated: stop before changing anything
  const living = (await admin.query(`select datname from pg_database where datname like 'nivenxa\\_%' order by 1`)).rows.map((r) => r.datname)
  if (living.length) { console.error(`This cluster holds ${living.length} nivenxa_* database(s) (${living.join(', ')}): it is not a dedicated throwaway cluster. Nothing was changed.`); await admin.end(); process.exit(2) }
  await admin.query('drop database if exists r52t_source with (force)')
  await admin.query(`create database r52t_source encoding 'UTF8' template template0`)
  // the target: this cluster's "postgres" database, without the stand-ins first
  await admin.query('drop schema if exists auth cascade; drop schema if exists storage cascade; drop schema if exists r52_recovery cascade; drop schema if exists nivenxa_ops cascade')
  for (const k of (await admin.query(`select relname, relkind from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','v','S')`)).rows) await admin.query(`drop ${k.relkind === 'v' ? 'view' : k.relkind === 'S' ? 'sequence' : 'table'} if exists public."${k.relname}" cascade`)
  // the source and an encrypted backup of it (no accounts, buckets or files: the restore needs no API)
  const src = new Client({ connectionString: urlFor('r52t_source') }); await src.connect()
  await src.query(core.PLATFORM_STUBS)
  await src.query(`create table public.ledger (id int primary key, amount numeric(20,3) not null); create view public.v_ledger as select id, amount from public.ledger;
    create function public.f_internal() returns int language sql as $$ select 1 $$; revoke execute on function public.f_internal() from public;
    alter table public.ledger enable row level security; create policy p on public.ledger for select to authenticated using (true);
    grant select on public.ledger, public.v_ledger to authenticated; insert into public.ledger values (1, 10.5), (2, 20)`)
  await src.query(require('../../scripts/ops/migrate.cjs').HISTORY_DDL)
  await src.end()
  const B = path.join(TMP, 'backup'), E = path.join(TMP, 'encrypted'), KEY = path.join(TMP, 'staging-test.key')
  const ex = spawnSync(process.execPath, ['scripts/ops/export-database.cjs', '--out', B, '--no-auth-users', '--envfile', path.join(TMP, 'none')], { cwd: ROOT, encoding: 'utf8',
    env: { ...baseEnv(), SUPABASE_host: u0.hostname, SUPABASE_port: u0.port || '5432', SUPABASE_database: 'r52t_source', SUPABASE_user: decodeURIComponent(u0.username), SUPABASE_DB_PASSWORD: decodeURIComponent(u0.password), NIVENXA_DB_SSL: '0' } })
  rec('setup: export of the source', ex.status === 0, ex.stderr)
  const m = JSON.parse(fs.readFileSync(path.join(B, 'manifest.json'), 'utf8')); m.exportFeatures = m.exportFeatures || []; fs.writeFileSync(path.join(B, 'manifest.json'), JSON.stringify(m, null, 1))
  bc.keygen(KEY); bc.encryptFolder(B, E, KEY)
  rec('setup: backup encrypted with a test key', fs.existsSync(path.join(E, 'manifest.nxenc')))
  const enc = ['--encrypted', E, '--key', KEY, '--tmp-parent', TP]
  const tgt = (db = 'postgres', host = u0.hostname, port = u0.port || '5432') => { const x = new URL(BASE); x.hostname = host; x.port = port; x.pathname = '/' + db; return x.toString() }
  const R = (extraArgs, env = {}) => tool(['restore', ...enc, '--db', tgt(), '--api', API, ...extraArgs], { ...SVC, ...env })

  // ---- wrong targets: refused before anything is touched ----
  let t = R([])
  rec('no --confirm-target: REFUSED', t.code === 1 && /REFUSED confirm the exact target/.test(t.out), t.out.slice(-300))
  t = R(['--confirm-target', `${u0.hostname}:1/postgres`])
  rec('a --confirm-target that differs from --db: REFUSED', t.code === 1 && /REFUSED confirm the exact target/.test(t.out), t.out.slice(-300))
  t = tool(['restore', ...enc, '--db', tgt('postgres', 'db.abcdefghijklmnopqrst.supabase.co', '5432'), '--confirm-target', 'db.abcdefghijklmnopqrst.supabase.co:5432/postgres', '--api', API], SVC)
  rec('a hosted (non-loopback) database: REFUSED', t.code === 1 && /REFUSED R52 restores into a LOCAL stack only/.test(t.out), t.out.slice(-300))
  for (const port of ['54317', '54318']) { t = tool(['restore', ...enc, '--db', tgt('postgres', '127.0.0.1', port), '--confirm-target', `127.0.0.1:${port}/postgres`, '--api', API], SVC); rec(`port ${port} (owner or acceptance cluster): REFUSED`, t.code === 1 && /REFUSED port/.test(t.out), t.out.slice(-300)) }
  t = tool(['restore', ...enc, '--db', tgt('nivenxa_synthetic_accept'), '--confirm-target', `${u0.hostname}:${u0.port}/nivenxa_synthetic_accept`, '--api', API], SVC)
  rec('a database other than "postgres" (e.g. the acceptance database): REFUSED', t.code === 1 && /REFUSED database "nivenxa_synthetic_accept" refused/.test(t.out), t.out.slice(-300))
  t = R(['--confirm-target', TARGET_ID], { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' })
  rec('hosted Supabase settings in the environment: REFUSED', t.code === 1 && /REFUSED hosted Supabase settings/.test(t.out), t.out.slice(-300))
  t = tool(['restore', ...enc, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', 'https://abcdefghijklmnopqrst.supabase.co'], SVC)
  rec('a hosted API: REFUSED', t.code === 1 && /REFUSED the API must be the LOCAL stack/.test(t.out), t.out.slice(-300))
  t = R(['--confirm-target', TARGET_ID])
  rec('a database without auth and storage (not a Supabase stack): REFUSED', t.code === 1 && /REFUSED the target is not a Supabase stack/.test(t.out), t.out.slice(-300))
  const pg = new Client({ connectionString: urlFor('postgres') }); await pg.connect()
  await pg.query(core.PLATFORM_STUBS)
  await admin.query('create database nivenxa_r52t_marker')
  t = R(['--confirm-target', TARGET_ID])
  rec('a server holding a nivenxa_* database (synthetic or acceptance cluster): REFUSED', t.code === 1 && /REFUSED this server holds 1 nivenxa_\* database/.test(t.out), t.out.slice(-300))
  await admin.query('drop database nivenxa_r52t_marker')
  await pg.query('create table public.someone_elses (x int)')
  t = R(['--confirm-target', TARGET_ID])
  const stillThere = (await pg.query(`select to_regclass('public.someone_elses') is not null x, to_regclass('r52_recovery.attempts') is not null m`)).rows[0]
  rec('a NON-EMPTY target: REFUSED, nothing changed (its table stays, no attempt recorded)', t.code === 1 && /REFUSED the target is not empty \(public relations 1/.test(t.out) && stillThere.x && !stillThere.m, t.out.slice(-300))
  await pg.query('drop table public.someone_elses')
  await pg.query(`insert into auth.users (id, email) values ('22222222-2222-4222-8222-222222222222', 'x@example.invalid')`)
  t = R(['--confirm-target', TARGET_ID])
  rec('a target that already has an account: REFUSED as not empty', t.code === 1 && /REFUSED the target is not empty .*accounts 1/.test(t.out), t.out.slice(-300))
  await pg.query('delete from auth.users')

  // ---- backup and key rules, temporary copy ----
  t = tool(['restore', '--backup', B, '--key', KEY, '--tmp-parent', TP, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('a plaintext --backup folder: REFUSED', t.code === 1 && /REFUSED a plaintext --backup folder is refused/.test(t.out), t.out.slice(-300))
  const PK = path.join(TMP, 'living-production-backup.key'); fs.copyFileSync(KEY, PK)
  t = tool(['restore', '--encrypted', E, '--key', PK, '--tmp-parent', TP, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('a production key path: REFUSED', t.code === 1 && /REFUSED the production key is refused/.test(t.out), t.out.slice(-300))
  fs.rmSync(PK)
  t = tool(['restore', ...enc, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API])
  rec('no service key: REFUSED before anything is decrypted or recorded', t.code === 1 && /REFUSED R52_SERVICE_KEY is not set/.test(t.out) && !/decrypted/.test(t.out) && leftCopies() === 0 && !(await pg.query(`select to_regclass('r52_recovery.attempts') is not null m`)).rows[0].m, t.out.slice(-300))
  t = R(['--confirm-target', TARGET_ID], { R52_TEST_FORCE_ACL_FAILURE: '1' })
  rec('the temporary folder cannot be restricted: REFUSED, nothing decrypted, folder removed, nothing recorded', t.code === 1 && /REFUSED the temporary folder could not be restricted/.test(t.out) && !/files decrypted/.test(t.out) && leftCopies() === 0 && !(await pg.query(`select to_regclass('r52_recovery.attempts') is not null m`)).rows[0].m, t.out.slice(-400))
  fs.mkdirSync(path.join(TP, 'r52-decrypted-stale1')); fs.writeFileSync(path.join(TP, 'r52-decrypted-stale1', 'manifest.json'), '{}')
  t = tool(['plan', ...enc])
  rec('plan: a decrypted copy left by an interrupted run is removed first; the new copy is restricted and removed at the end (this backup has no accounts, so plan lists that as FAIL)', !/stopped:/.test(t.out) && /FAIL accounts to recreate/.test(t.out) && /PASS decrypted copies left by an earlier interrupted run removed: 1\/1/.test(t.out) && /PASS temporary folder restricted to your account and SYSTEM/.test(t.out) && /PASS temporary decrypted copy removed/.test(t.out) && leftCopies() === 0, t.out.slice(-500))
  const aclProbe = spawnSync(process.execPath, ['-e', `
    const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process');
    const d=fs.mkdtempSync(path.join(process.argv[1],'r52-decrypted-'));
    spawnSync('icacls',[d,'/inheritance:r','/grant:r',process.env.USERDOMAIN+'\\\\'+process.env.USERNAME+':(OI)(CI)F','NT AUTHORITY\\\\SYSTEM:(OI)(CI)F']);
    const out=spawnSync('icacls',[d],{encoding:'utf8'}).stdout; console.log(out.split('\\n').filter(l=>l.trim()&&!/Successfully/.test(l)).length); fs.rmSync(d,{recursive:true,force:true})`, TP], { encoding: 'utf8' })
  rec('the restriction leaves exactly two entries (your account and SYSTEM)', aclProbe.stdout.trim() === '2', aclProbe.stdout + aclProbe.stderr)

  // ---- CR-01 through the tool: permissive target defaults, full restore and verify ----
  await pg.query(`alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role`)
  const daclBefore = (await pg.query(`select count(*)::int n from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a where pg_get_userbyid(d.defaclrole) = 'postgres' and a.grantee <> d.defaclrole`)).rows[0].n
  t = R(['--confirm-target', TARGET_ID])
  rec('restore onto an empty target with permissive defaults: every step passes, attempt 1 recorded as restored, copy removed', t.code === 0 && /PASS attempt 1 recorded as restored/.test(t.out) && /PASS structure \(after resetting the owner's default privileges\)/.test(t.out) && leftCopies() === 0, t.out.slice(-600))
  t = R(['--confirm-target', TARGET_ID])
  rec('REPEATED restore on the same target: REFUSED (already used by attempt 1)', t.code === 1 && /REFUSED this target was already used by R52 attempt 1 \(restored\)/.test(t.out), t.out.slice(-300))
  t = tool(['verify', ...enc, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('verify: every category equal, schema privileges exact, no unexpected access, 0 FAIL', t.code === 0 && /PASS privileges: /.test(t.out) && /PASS schema_privileges: 4\/4/.test(t.out) && /PASS no unexpected access remains: 0/.test(t.out) && / 0 FAIL/.test(t.out), t.out.slice(-800))
  const beh = (await pg.query(`select has_table_privilege('anon', 'public.ledger', 'select') a, has_table_privilege('anon', 'public.ledger', 'truncate') b, has_function_privilege('anon', 'public.f_internal()', 'execute') f`)).rows[0]
  rec('... and anon really has no access on the restored copy, although the target granted everything by default', !beh.a && !beh.b && !beh.f, JSON.stringify(beh))
  await pg.query('grant truncate on public.ledger to anon')
  t = tool(['verify', ...enc, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  const st = (await pg.query(`select status from r52_recovery.attempts where attempt = 1`)).rows[0].status
  rec('a planted TRUNCATE for anon: verify FAILS and records verify-failed', t.code === 1 && /FAIL privileges: /.test(t.out) && st === 'verify-failed', t.out.slice(-500))
  await pg.query('revoke truncate on public.ledger from anon')

  // ---- cleanup and safe retry ----
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('cleanup without --confirm-cleanup: REFUSED, nothing removed', t.code === 1 && /REFUSED cleanup removes what an R52 restore put/.test(t.out) && (await pg.query(`select to_regclass('public.ledger') is not null x`)).rows[0].x, t.out.slice(-300))
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API, '--confirm-cleanup'], SVC)
  const after = (await pg.query(`select to_regclass('public.ledger') is null t, to_regnamespace('nivenxa_ops') is null o, (select status from r52_recovery.attempts where attempt = 1) s,
      (select count(*)::int from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a where pg_get_userbyid(d.defaclrole) = 'postgres' and a.grantee <> d.defaclrole) dn, (select count(*)::int from pg_database where datname = 'postgres') db`)).rows[0]
  rec('cleanup: removes what the restore added, puts the owner default privileges back as before, records "cleaned", keeps the database', t.code === 0 && after.t && after.o && after.s === 'cleaned' && after.dn === daclBefore && after.db === 1, t.out.slice(-400) + JSON.stringify(after))
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API, '--confirm-cleanup'], SVC)
  rec('cleanup twice: REFUSED (already cleaned)', t.code === 1 && /REFUSED attempt 1 was already cleaned/.test(t.out), t.out.slice(-300))
  t = R(['--confirm-target', TARGET_ID])
  rec('SAFE RETRY after cleanup: attempt 2 restores', t.code === 0 && /PASS the target is empty \(cleaned after attempt 1\)/.test(t.out) && /PASS attempt 2 recorded as restored/.test(t.out), t.out.slice(-400))

  // ---- interrupted and failed attempts ----
  await pg.query(`update r52_recovery.attempts set status = 'started', finished_at = null where attempt = 2`)
  t = tool(['status', '--db', tgt(), '--confirm-target', TARGET_ID])
  rec('status reports an interrupted attempt as INCOMPLETE (exit 1)', t.code === 1 && /INCOMPLETE attempt 2: started/.test(t.out), t.out.slice(-300))
  t = R(['--confirm-target', TARGET_ID])
  rec('restore after an interrupted attempt: REFUSED until cleanup', t.code === 1 && /REFUSED an INCOMPLETE recovery attempt \(2, interrupted\)/.test(t.out), t.out.slice(-300))
  t = tool(['verify', ...enc, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('verify after an interrupted attempt: REFUSED (no completed restore recorded)', t.code === 1 && /REFUSED no completed R52 restore is recorded on this target \(attempt 2: started\)/.test(t.out), t.out.slice(-300))
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API, '--confirm-cleanup'], SVC)
  rec('cleanup of the interrupted attempt', t.code === 0 && /PASS target cleaned/.test(t.out), t.out.slice(-300))
  // a restore that fails part-way (an account the unreachable API cannot create) stops at once and records "failed"
  const BU = path.join(TMP, 'with-user'), EU = path.join(TMP, 'with-user-enc'); fs.cpSync(B, BU, { recursive: true })
  fs.writeFileSync(path.join(BU, 'data', 'auth_users.ndjson'), JSON.stringify({ id: '22222222-2222-4222-8222-222222222222', email: 'x@example.invalid' }) + '\n')
  bc.encryptFolder(BU, EU, KEY)
  t = tool(['restore', '--encrypted', EU, '--key', KEY, '--tmp-parent', TP, '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  const f3 = (await pg.query(`select status from r52_recovery.attempts where attempt = 3`)).rows[0]
  rec('a restore failing at a step STOPS there (no structure applied), records attempt 3 as failed, and removes its decrypted copy', t.code === 1 && /FAIL accounts recreated with their ids: 0\/1/.test(t.out) && !/structure/.test(t.out) && f3 && f3.status === 'failed' && leftCopies() === 0, t.out.slice(-400))
  t = R(['--confirm-target', TARGET_ID])
  rec('retry after a failed attempt without cleanup: REFUSED', t.code === 1 && /REFUSED this target was already used by R52 attempt 3 \(failed\)/.test(t.out), t.out.slice(-300))
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API, '--confirm-cleanup'], SVC)
  rec('cleanup of the failed attempt', t.code === 0 && /PASS target cleaned/.test(t.out), t.out.slice(-300))
  // cleanup that needs the API and cannot reach it stops instead of half-cleaning
  t = R(['--confirm-target', TARGET_ID]); await pg.query(`insert into storage.buckets (id, name) values ('b1', 'b1')`)
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API, '--confirm-cleanup'], SVC)
  rec('cleanup that cannot remove a bucket through the API stops before removing anything else', t.code === 1 && /FAIL cleanup stopped: 1 bucket/.test(t.out) && (await pg.query(`select to_regclass('public.ledger') is not null x`)).rows[0].x, t.out.slice(-300))
  t = tool(['cleanup', '--db', tgt(), '--confirm-target', TARGET_ID, '--api', API], SVC)
  rec('nothing in this test dropped a database (cleanup never drops one)', (await admin.query(`select count(*)::int n from pg_database where datname in ('postgres', 'r52t_source')`)).rows[0].n === 2)

  await pg.end()
  await admin.query('drop schema if exists auth cascade; drop schema if exists storage cascade; drop schema if exists r52_recovery cascade; drop schema if exists nivenxa_ops cascade')
  for (const k of (await admin.query(`select relname, relkind from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','v','S')`)).rows) await admin.query(`drop ${k.relkind === 'v' ? 'view' : k.relkind === 'S' ? 'sequence' : 'table'} if exists public."${k.relname}" cascade`)
  for (const f of (await admin.query(`select oid::regprocedure::text s from pg_proc where pronamespace = 'public'::regnamespace`)).rows) await admin.query(`drop function if exists ${f.s} cascade`)
  await admin.query(`alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
    alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
    alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role`)
  await admin.query('drop database if exists r52t_source with (force)')
  await admin.end()
  rec('no decrypted copy is left anywhere in the temporary parent', leftCopies() === 0)
  fs.rmSync(TMP, { recursive: true, force: true })
  console.log(`\n${results.length - fails}/${results.length} passed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ test: 'r52-restore-safety-test', results }, null, 1))
  process.exit(fails ? 1 : 0)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })

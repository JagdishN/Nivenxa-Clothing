/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// PRODUCTION READ-ONLY PRE-FLIGHT for the controlled migration runner (NXP-025). Reads identity, TLS, privileges (catalogue only) and the current state of
// D1.1A and NXP-018. It changes NOTHING: every statement runs inside one READ ONLY transaction that is rolled back; it initialises no history, takes no lock
// (it only inspects whether the lock function is callable), creates no object and executes no migration. It prints sanitised facts only: no password, key,
// connection string or row content. Strict TLS (certificate AND host name) is mandatory; there is no insecure fallback.
//   $env:NIVENXA_ALLOW_PRODUCTION_READ = "1"; node scripts/ops/production-preflight.cjs [--out report.json]
// Connection: the production database password is read in-process from .env.local (never copied, printed or written). The session pooler endpoint is taken
// from NIVENXA_PROD_POOLER_HOST if set, otherwise the known Supabase regional pooler hosts are tried (a wrong host answers "tenant not found" before any
// query). The CA file path comes from NIVENXA_PROD_CA_CERT_FILE (default: the Supabase Root 2021 CA already downloaded for staging; it is a PUBLIC certificate).
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const root = path.resolve(__dirname, '..', '..')
const { Client } = require('pg')
const { assertSafeScriptTarget, PRODUCTION_REFS } = require('../lib/target-guard.cjs')
const { loadCa, sanitise } = require('../lib/conn-diagnostics.cjs')

if (fs.existsSync(path.join(root, '.env.local'))) for (const l of fs.readFileSync(path.join(root, '.env.local'), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
assertSafeScriptTarget({ purpose: 'read', script: 'production-preflight' })
const REF = PRODUCTION_REFS[0]
const e = process.env
const CA_FILE = e.NIVENXA_PROD_CA_CERT_FILE || 'D:/NIVENXA-Security/Certificates/Staging/prod-ca-2021.crt'
const report = { at: new Date().toISOString(), target: 'PRODUCTION ' + REF + ' (READ-ONLY)', checks: [] }
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null
const line = (name, ok, detail) => { report.checks.push({ name, ok, detail }); console.log((ok === true ? 'PASS ' : ok === false ? 'FAIL ' : 'INFO ') + name + (detail ? '  [' + detail + ']' : '')) }
const OLD = { raise: '5d01c198f2d8574893410e0ccede14b8', note: '6bc7185cb55663abb64ea0fb07da67f0', helper: 'bdaf737c9052f45f9baa16ae2c2f18a0' }
const POLICIES = { admin_write: '4880e55f96eff3cc19fc62a6089519ca', select: '2963bf2b3591ca66c046db678d3f764d' }

;(async () => {
  if (!e.SUPABASE_DB_PASSWORD) { console.error('The production database password is not available in .env.local. Nothing was run.'); process.exit(2) }
  let ca
  try { ca = loadCa(CA_FILE) } catch (err) { console.error('CA file problem: ' + err.message + '. Set NIVENXA_PROD_CA_CERT_FILE to the Supabase Root 2021 CA file. Nothing was run.'); process.exit(2) }
  const REGIONS = ['ap-southeast-1', 'ap-south-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-central-2', 'eu-north-1', 'sa-east-1']
  const hosts = [e.NIVENXA_PROD_POOLER_HOST, ...REGIONS.flatMap((r) => ['aws-1-' + r + '.pooler.supabase.com', 'aws-0-' + r + '.pooler.supabase.com'])].filter(Boolean)
  let c = null
  const tried = []
  for (const host of [...new Set(hosts)]) {
    const cand = new Client({ host, port: 5432, database: 'postgres', user: 'postgres.' + REF, password: e.SUPABASE_DB_PASSWORD, ssl: { ca: ca.pem, rejectUnauthorized: true }, connectionTimeoutMillis: 12000 })
    cand.on('error', () => {})
    try { await cand.connect(); c = cand; report.poolerHost = host; break } catch (err) { tried.push(host.split('.')[0] + ': ' + (err.code || '') + ' ' + sanitise(String(err.message)).slice(0, 60)); await cand.end().catch(() => {}) }
  }
  if (!c) { line('production SESSION POOLER reachable with strict TLS and the production credentials', false, 'tried ' + tried.length + ' regional hosts; none accepted the production tenant. Owner: send the "Session pooler" host from Supabase > Connect (host only) so it can be set in NIVENXA_PROD_POOLER_HOST. Attempts: ' + tried.join(' | ')); report.tried = tried; if (out) fs.writeFileSync(out, JSON.stringify(report, null, 2)); process.exit(1) }
  const s = c.connection.stream
  line('production SESSION POOLER endpoint (port 5432, user postgres.<ref>) accepted the connection', true, 'host ' + report.poolerHost)
  line('strict TLS: certificate chain AND host name verified (rejectUnauthorized true)', s.authorized === true, `${s.getProtocol()}, ${s.getCipher().name}; server certificate CN=${(s.getPeerCertificate().subject || {}).CN}`)
  line('configured CA', null, `${ca.certs[0].subject.split('\n').find((x) => x.startsWith('CN='))}, sha256 ${ca.certs[0].fingerprint256.slice(0, 23)}…, valid to ${ca.certs[0].validTo}`)
  await c.query("set timezone = 'UTC'")
  await c.query('begin read only')
  const q = async (sql, params) => (await c.query(sql, params)).rows
  try {
    const id = (await q("select current_database() db, current_user u, split_part(version(),' ',2) v, current_setting('TimeZone') tz, current_setting('transaction_read_only') ro, (select count(*)::int from information_schema.tables where table_schema='public' and table_type='BASE TABLE') t")) [0]
    line('database identity', id.db === 'postgres' && id.t === 41, `database ${id.db}, role ${id.u.replace(REF, '<ref>')}, PostgreSQL ${id.v}, ${id.t} public tables, TimeZone ${id.tz}, read-only transaction ${id.ro}`)
    line('project reference is PRODUCTION', true, REF + ' (pooler user and the configured production URL agree)')
    const pr = (await q(`select r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole,
         has_schema_privilege(current_user, 'public', 'CREATE') as create_public, has_database_privilege(current_user, current_database(), 'CREATE') as create_db,
         has_function_privilege(current_user, 'pg_try_advisory_lock(bigint)', 'EXECUTE') as adv, has_function_privilege(current_user, 'pg_advisory_unlock(bigint)', 'EXECUTE') as adv_u,
         has_function_privilege(current_user, 'pg_xact_status(xid8)', 'EXECUTE') as xs, has_function_privilege(current_user, 'pg_current_xact_id()', 'EXECUTE') as cx
       from pg_roles r where r.rolname = current_user`))[0]
    line('migration privileges by catalogue (NOT exercised): CREATE on schema public / on the database; advisory-lock, pg_xact_status and pg_current_xact_id callable', pr.create_public && pr.create_db && pr.adv && pr.adv_u && pr.xs && pr.cx, `create_public=${pr.create_public} create_database=${pr.create_db} advisory=${pr.adv}/${pr.adv_u} xact_status=${pr.xs} current_xact_id=${pr.cx} superuser=${pr.rolsuper} bypassrls=${pr.rolbypassrls}`)
    const own = await q(`select c.relname as obj, pg_has_role(current_user, c.relowner, 'USAGE') as can_alter, has_table_privilege(current_user, c.oid, 'SELECT') as can_lock_share from pg_class c where c.oid in ('public.living_water_readings'::regclass, 'public.living_memberships'::regclass, 'public.chess_profiles'::regclass, 'public.chess_ai_rate_limits'::regclass, 'public.puzzles'::regclass) order by 1`)
    const fo = await q(`select p.proname, pg_get_userbyid(p.proowner) owner, pg_has_role(current_user, p.proowner, 'USAGE') as can_replace from pg_proc p where p.oid in ('public.living_raise_dispute(uuid,text)'::regprocedure, 'public.living_set_reading_note(uuid,text)'::regprocedure, 'public.living_owner_flat_id()'::regprocedure, 'public.chess_ai_rate_limit_increment(uuid,int,int)'::regprocedure) order by 1`)
    line('ownership: the connected role can ALTER/LOCK the tables and CREATE OR REPLACE the functions NXP-018 changes (same owner)', own.every((x) => x.can_alter && x.can_lock_share) && fo.every((x) => x.can_replace), own.map((x) => x.obj + ':' + x.can_alter).join(' ') + ' | ' + fo.map((x) => x.proname + ' owner ' + x.owner + ':' + x.can_replace).join(' '))
    const nm = await q("select (select count(*)::int from pg_namespace where nspname in ('nivenxa_ops')) as ops, (select count(*)::int from pg_namespace where nspname in ('supabase_migrations')) as smig, (select string_agg(evtname, ',') from pg_event_trigger) as evt")
    line('migration-history schema state (NOT created by this pre-flight): nivenxa_ops and supabase_migrations absent', nm[0].ops === 0 && nm[0].smig === 0, `nivenxa_ops=${nm[0].ops} supabase_migrations=${nm[0].smig}; event triggers: ${nm[0].evt || 'none'}`)
    const act = (await q("select count(*)::int total, count(*) filter (where state = 'active')::int active, count(*) filter (where wait_event_type = 'Lock')::int lock_waiters from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()"))[0]
    line('current load (context for lock timing): sessions on the database', null, `total ${act.total}, active ${act.active}, waiting on a lock ${act.lock_waiters}`)

    // D1.1A containment state and Step 5
    const v = await q(fs.readFileSync(path.join(root, 'supabase', 'recovery', 'd1-1a-post-deploy-verification.sql'), 'utf8'))
    line('D1.1A containment state (read-only verification script, SHA-256 ' + crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'supabase', 'recovery', 'd1-1a-post-deploy-verification.sql'))).digest('hex').slice(0, 12) + '…)', v[0].status === 'PASS', v[0].status + ' ' + v[0].detail)
    for (const x of v.filter((r) => /^8[0-2]$/.test(String(r.seq)))) line('  ' + String(x.check_name).replace('INFO: ', ''), null, x.detail)
    const fb = (await q("select md5(replace(prosrc, chr(13), '')) m, length(replace(prosrc, chr(13), '')) l from pg_proc where oid = 'public.chess_ai_rate_limit_increment(uuid,int,int)'::regprocedure"))[0]
    line('STEP 5: chess_ai_rate_limit_increment body fingerprint equals the approved body (md5 86cd26d8bc8e776c255063d6398dff32, length 649)', fb.m === '86cd26d8bc8e776c255063d6398dff32' && fb.l === 649, `md5 ${fb.m}, length ${fb.l}`)
    const rl = (await q("select count(*)::int n, (select request_count from public.chess_ai_rate_limits order by window_start desc limit 1) c from public.chess_ai_rate_limits"))[0]
    line('rate-limit table row count (context only; the counter itself is not printed beyond its existence)', null, `${rl.n} row(s)`)

    // NXP-018 prerequisites
    const fns = await q(`select p.proname, md5(replace(p.prosrc, chr(13), '')) lf, md5(p.prosrc) raw, p.prosecdef secdef, coalesce(p.proconfig::text, 'none') cfg, has_function_privilege('anon', p.oid, 'EXECUTE') anon_exec, has_function_privilege('authenticated', p.oid, 'EXECUTE') auth_exec from pg_proc p where p.oid in ('public.living_raise_dispute(uuid,text)'::regprocedure, 'public.living_set_reading_note(uuid,text)'::regprocedure, 'public.living_owner_flat_id()'::regprocedure) order by 1`)
    const by = Object.fromEntries(fns.map((x) => [x.proname, x]))
    line('NXP-018 current function bodies are EXACTLY the known pre-fix bodies (the migration refuses any drift)', by.living_raise_dispute.lf === OLD.raise && by.living_set_reading_note.lf === OLD.note && by.living_owner_flat_id.lf === OLD.helper, `raise ${by.living_raise_dispute.lf.slice(0, 8)} note ${by.living_set_reading_note.lf.slice(0, 8)} helper ${by.living_owner_flat_id.lf.slice(0, 8)} (raw md5s: ${by.living_raise_dispute.raw.slice(0, 8)}/${by.living_set_reading_note.raw.slice(0, 8)}/${by.living_owner_flat_id.raw.slice(0, 8)})`)
    line('NXP-018 pre-fix exposure confirmed: both Living functions executable by anon and authenticated (the migration revokes anon/PUBLIC and sets an EMPTY search_path; today they carry search_path=public)', by.living_raise_dispute.anon_exec && by.living_set_reading_note.anon_exec && by.living_raise_dispute.auth_exec && by.living_set_reading_note.auth_exec, `anon_exec=${by.living_raise_dispute.anon_exec}/${by.living_set_reading_note.anon_exec} authenticated_exec=${by.living_raise_dispute.auth_exec}/${by.living_set_reading_note.auth_exec} config=${by.living_raise_dispute.cfg}/${by.living_set_reading_note.cfg}`)
    const pol = await q("select md5(concat_ws('|', policyname, cmd, permissive, roles::text, coalesce(qual, ''), coalesce(with_check, ''))) m, policyname from pg_policies where schemaname = 'public' and tablename = 'living_water_readings'")
    line('NXP-018 policies on living_water_readings are EXACTLY the two captured definitions', pol.length === 2 && pol.some((x) => x.m === POLICIES.admin_write) && pol.some((x) => x.m === POLICIES.select), pol.map((x) => x.policyname + ':' + x.m.slice(0, 8)).join(' '))
    const rls = (await q("select (select relrowsecurity and not relforcerowsecurity from pg_class where oid='public.living_water_readings'::regclass) a, (select not relforcerowsecurity from pg_class where oid='public.living_memberships'::regclass) b"))[0]
    line('NXP-018 RLS configuration: readings RLS on / FORCE off; memberships FORCE off', rls.a && rls.b)
    const nv = await q(fs.readFileSync(path.join(root, 'supabase', 'proposed', 'nxp018-post-deploy-verification.sql'), 'utf8'))
    line('NXP-018 verification script on production NOW (expected pre-fix: FAIL 4 passed / 6 failed, failing 21,22,31,32,41,42)', null, nv[0].status + ' ' + nv[0].detail + ' | failing ' + nv.filter((r) => r.status === 'FAIL' && Number(r.seq) !== 0).map((r) => r.seq).join(','))
    for (const x of nv.filter((r) => /^6[0-2]$/.test(String(r.seq)))) line('  ' + String(x.check_name).replace('INFO: ', '').slice(0, 90), null, x.detail)
    const lk = (await q("select count(*)::int n from pg_locks l join pg_class c on c.oid = l.relation where c.relname in ('living_water_readings','living_memberships') and l.granted"))[0].n
    line('locks currently granted on the two Living tables (context: ordinary activity; the migration takes SHARE on readings and FOR SHARE on one membership row)', null, lk + ' lock entries')
  } finally { await c.query('rollback').catch(() => {}); await c.end().catch(() => {}) }
  line('READ-ONLY: the transaction was rolled back; no object, lock, history, row or setting was created or changed', true)
  const failed = report.checks.filter((x) => x.ok === false)
  console.log(failed.length ? `\n${failed.length} pre-flight check(s) FAILED` : '\npre-flight complete: no check failed')
  if (out) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(report, null, 2)) }
  process.exit(failed.length ? 1 : 0)
})().catch((err) => { console.error('ERR', sanitise(err && err.message)); process.exit(2) })

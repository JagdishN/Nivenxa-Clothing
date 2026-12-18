/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// R52 disaster-recovery rehearsal: restore an ENCRYPTED staging recovery point (export v2 with exportFeatures, b19 or newer) into a LOCAL Supabase stack
// (npx supabase start, inside Rancher Desktop) and verify it. "plan" and every refusal are tested (tests/db-real/r52-restore-safety-test.cjs); "restore",
// "verify" and "cleanup" need the local stack, which waits for the owner's installation and separate approval.
//
//   node scripts/ops/r52-stack-restore.cjs plan    --encrypted <encrypted dir> --key <staging backup key>
//   node scripts/ops/r52-stack-restore.cjs status  --db <local stack DB URL from: npx supabase status> --confirm-target 127.0.0.1:54322/postgres
//   node scripts/ops/r52-stack-restore.cjs restore --encrypted <dir> --key <key> --db <url> --confirm-target <host:port/db> --api http://127.0.0.1:54321
//   node scripts/ops/r52-stack-restore.cjs verify  --encrypted <dir> --key <key> --db <url> --confirm-target <host:port/db> --api http://127.0.0.1:54321
//   node scripts/ops/r52-stack-restore.cjs cleanup --db <url> --confirm-target <host:port/db> --api http://127.0.0.1:54321 --confirm-cleanup
//   The local stack's service key goes in R52_SERVICE_KEY (npx supabase status prints it). Optional: --tmp-parent <folder>, --out <result.json>.
//
// History: v1 (plaintext folder) and v2 (encrypted start) live in the report folder (tools/r52). v3, here, adds the code-review corrections of 18 Dec 2026:
//   TARGET   (CR-03) the exact target must be confirmed (--confirm-target host:port/db, equal to --db); loopback only; the "postgres" database of a Supabase
//            stack only (auth.users, storage.buckets, storage.objects present); the owner's and the acceptance clusters' ports (54317, 54318) and any
//            server holding a nivenxa_* database are refused; the tool refuses to run at all when hosted Supabase settings are in its environment.
//   EMPTY    (CR-03) restore refuses a target that is not empty (any object in public, nivenxa_ops, any account, bucket or stored file) or that an earlier
//            R52 attempt used. Every attempt is recorded in the target's own r52_recovery.attempts table (started -> restored | failed; verified |
//            verify-failed; cleaned). An attempt left at "started" is reported as an INCOMPLETE (interrupted) recovery.
//   CLEANUP  (CR-03) never automatic: "cleanup" needs --confirm-target and --confirm-cleanup, works only on a target an R52 attempt recorded, and removes
//            what a restore adds (public objects, nivenxa_ops, accounts, files and buckets, storage policies that were not there before) and puts the
//            owner's default privileges back as they were. Then a new attempt may run (safe retry). No database is ever dropped.
//   TEMP     (CR-03) the decrypted copy goes into a new folder restricted to the current account and SYSTEM (inheritance removed, checked BEFORE anything is
//            decrypted); it is removed on success, on failure and on Ctrl+C; copies left by an earlier interrupted run are removed at start.
//   ACCESS   (CR-01) the owner's default privileges are reset to the built-in state before any object is created; verify fails on any difference from the
//            backup's privileges and on any access no backup can grant (scripts/lib/restore-core.cjs unexpectedAccess).
// A restore STOPS at the first failing step and records "failed". No value is printed: counts and category names only.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os')
const { spawnSync } = require('child_process')
const ROOT = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(ROOT, 'node_modules', 'pg'))
const inv = require('../lib/db-inventory.cjs')
const core = require('../lib/restore-core.cjs')
const bc = require('./backup-crypto.cjs')
const { refsFromEnv } = require('../lib/target-guard.cjs')
const [mode, ...rest] = process.argv.slice(2)
const arg = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : null }
const flag = (k) => rest.includes(k)
const results = []
const rec = (status, name, detail = '') => { results.push({ status, name, detail: String(detail).slice(0, 300) }); console.log(`${status} ${name}${status !== 'PASS' && detail ? '  -> ' + String(detail).slice(0, 300) : ''}`) }
class Stop extends Error {}
const refuse = (why) => { rec('REFUSED', why); throw new Stop(why) }

// ---------- temporary decrypted copy (CR-03) ----------
let dir = null, decTmp = null
const TMP_PARENT = arg('--tmp-parent') || os.tmpdir()
const ME = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`
function removeStaleCopies() {
  if (!fs.existsSync(TMP_PARENT)) return
  const stale = fs.readdirSync(TMP_PARENT).filter((n) => /^r52-decrypted-/.test(n))
  for (const n of stale) fs.rmSync(path.join(TMP_PARENT, n), { recursive: true, force: true })
  const left = fs.readdirSync(TMP_PARENT).filter((n) => /^r52-decrypted-/.test(n)).length
  if (stale.length) rec(left ? 'FAIL' : 'PASS', `decrypted copies left by an earlier interrupted run removed: ${stale.length - left}/${stale.length}`)
}
function restrictFolder(d) {
  const ic = spawnSync('icacls', [d, '/inheritance:r', '/grant:r', `${ME}:(OI)(CI)F`, 'NT AUTHORITY\\SYSTEM:(OI)(CI)F'], { encoding: 'utf8', windowsHide: true })
  const acl = (spawnSync('icacls', [d], { encoding: 'utf8', windowsHide: true }).stdout || '').split('\n').map((l) => l.replace(d, '').trim()).filter((l) => l && !/Successfully/.test(l))
  const ok = ic.status === 0 && acl.length === 2 && acl.some((l) => /SYSTEM:\(OI\)\(CI\)\(F\)/.test(l)) && acl.some((l) => l.includes(ME + ':(OI)(CI)(F)'))
  return process.env.R52_TEST_FORCE_ACL_FAILURE === '1' ? false : ok   // test-only switch: proves a permission failure stops before decrypting
}
function openEncrypted() {
  const enc = arg('--encrypted'), key = arg('--key')
  if (arg('--backup')) refuse('a plaintext --backup folder is refused: R52 starts from the encrypted backup')
  if (!enc || !key) refuse('give --encrypted <encrypted backup folder> and --key <staging backup key>: R52 starts from the ENCRYPTED backup only')
  if (/production/i.test(key)) refuse('the production key is refused: R52 uses the staging-only key')
  removeStaleCopies()
  if (!fs.existsSync(TMP_PARENT)) refuse('the temporary parent folder does not exist: ' + path.basename(TMP_PARENT))
  decTmp = fs.mkdtempSync(path.join(TMP_PARENT, 'r52-decrypted-'))
  if (!restrictFolder(decTmp)) { closeEncrypted(); refuse('the temporary folder could not be restricted to your account and SYSTEM: nothing was decrypted') }
  rec('PASS', 'temporary folder restricted to your account and SYSTEM (inheritance removed) before decrypting')
  const v = bc.decryptFolder(enc, decTmp, key) // verifies every file and the encrypted manifest before writing anything
  dir = decTmp
  rec('PASS', `started from the encrypted backup: ${v.files} files decrypted and checked into the restricted temporary folder`)
}
function closeEncrypted() {
  if (!decTmp) return
  const d = decTmp; decTmp = null
  fs.rmSync(d, { recursive: true, force: true })
  rec(fs.existsSync(d) ? 'FAIL' : 'PASS', 'temporary decrypted copy removed')
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => { try { closeEncrypted() } finally { process.exit(130) } })
process.on('exit', () => { if (decTmp) fs.rmSync(decTmp, { recursive: true, force: true }) })

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) : [])
const REQUIRED = ['column-grants', 'owners', 'auth-identities', 'platform-record']

// ---------- target (CR-03) ----------
const DENY_PORTS = ['54317', '54318']   // the owner's port-3100 cluster and the durable 3102 acceptance cluster
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]', '::1']
function targetUrl() {
  const raw = arg('--db'); if (!raw) refuse('give --db with the local Supabase stack database URL')
  let x; try { x = new URL(raw) } catch { refuse('--db is not a URL') }
  if (!LOOPBACK.includes(x.hostname)) refuse('R52 restores into a LOCAL stack only (production and hosted staging are refused)')
  const port = x.port || '5432', db = decodeURIComponent(x.pathname.replace(/^\//, ''))
  if (DENY_PORTS.includes(port)) refuse(`port ${port} belongs to the owner's or the acceptance database cluster: refused`)
  if (db !== 'postgres') refuse(`database "${db}" refused: the R52 target is the "postgres" database of a fresh local Supabase stack`)
  const id = `${x.hostname}:${port}/${db}`
  if (arg('--confirm-target') !== id) refuse(`confirm the exact target: add --confirm-target ${id}`)
  rec('PASS', `target confirmed: ${id} (loopback)`)
  return x
}
function apiUrl() {
  const raw = arg('--api'); if (!raw) refuse('give --api with the local stack API URL')
  let x; try { x = new URL(raw) } catch { refuse('--api is not a URL') }
  if (!LOOPBACK.includes(x.hostname)) refuse('the API must be the LOCAL stack')
  return x.toString().replace(/\/$/, '')
}
const one = async (c, sql, p) => (await c.query(sql, p)).rows[0]
async function checkStack(c) {
  const syn = (await c.query(`select count(*)::int n from pg_database where datname like 'nivenxa\\_%'`)).rows[0].n
  if (syn) refuse(`this server holds ${syn} nivenxa_* database(s): it is a synthetic or acceptance cluster, not a fresh Supabase stack`)
  const shape = await one(c, `select to_regclass('auth.users') is not null u, to_regclass('storage.buckets') is not null b, to_regclass('storage.objects') is not null o`)
  if (!shape.u || !shape.b || !shape.o) refuse('the target is not a Supabase stack (auth.users, storage.buckets and storage.objects must exist)')
  rec('PASS', 'the target is a Supabase stack database and no nivenxa_* database is on the server')
}
const MARKER = 'r52_recovery'
async function attempts(c) {
  if (!(await one(c, `select to_regclass('${MARKER}.attempts') is not null x`)).x) return []
  return (await c.query(`select attempt, status, backup, started_at, finished_at from ${MARKER}.attempts order by attempt`)).rows
}
const notExt = (cls, alias) => `not exists (select 1 from pg_depend d where d.classid = '${cls}'::regclass and d.objid = ${alias}.oid and d.deptype = 'e')`
async function contents(c) {
  return one(c, `select
      (select count(*)::int from pg_class k where k.relnamespace = 'public'::regnamespace and k.relkind in ('r','v','m','S','p','f') and ${notExt('pg_class', 'k')}) rels,
      (select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and ${notExt('pg_proc', 'p')}) fns,
      (select count(*)::int from pg_type t where t.typnamespace = 'public'::regnamespace and t.typtype in ('e','d','c') and not exists (select 1 from pg_class k where k.reltype = t.oid) and ${notExt('pg_type', 't')}) types,
      (select count(*)::int from pg_namespace where nspname = 'nivenxa_ops') ops,
      (select count(*)::int from auth.users) users, (select count(*)::int from storage.buckets) buckets, (select count(*)::int from storage.objects) objects`)
}
const isEmpty = (k) => !k.rels && !k.fns && !k.types && !k.ops && !k.users && !k.buckets && !k.objects
const describe = (k) => `public relations ${k.rels}, public functions ${k.fns}, public types ${k.types}, nivenxa_ops ${k.ops}, accounts ${k.users}, buckets ${k.buckets}, files ${k.objects}`
async function setStatus(c, attempt, status) { await c.query(`update ${MARKER}.attempts set status = $2, finished_at = now() where attempt = $1`, [attempt, status]) }
const OWNER_DACL_SQL = `select coalesce(n.nspname, '') nsp, d.defaclobjtype::text t, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee) end g, a.privilege_type p
    from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace cross join lateral aclexplode(d.defaclacl) a
   where pg_get_userbyid(d.defaclrole) = 'postgres' and (d.defaclnamespace = 0 or n.nspname = 'public') and a.grantee <> d.defaclrole order by 1, 2, 3, 4`

// ---------- plan ----------
function plan() {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  let bad = 0
  for (const [f, h] of Object.entries(m.files)) { const p = path.join(dir, f); if (!fs.existsSync(p) || sha(fs.readFileSync(p)) !== h) bad++ }
  rec(bad ? 'FAIL' : 'PASS', `backup files match the manifest: ${Object.keys(m.files).length - bad}/${Object.keys(m.files).length}`)
  const feats = m.exportFeatures || []
  rec(REQUIRED.every((f) => feats.includes(f)) ? 'PASS' : 'FAIL', `the backup was made by the corrected export (features: ${feats.join(', ') || 'none'})`, 'R52 needs b19 or newer')
  const users = lines(path.join(dir, 'data', 'auth_users.ndjson')), ids = lines(path.join(dir, 'data', 'auth_identities.ndjson'))
  rec(users.length && users.length === (m.auth_users || {}).rows ? 'PASS' : 'FAIL', `accounts to recreate with the same id and email: ${users.length}`)
  rec(ids.length === (m.auth_identities || {}).rows && ids.every((i) => users.some((u) => u.id === i.user_id)) ? 'PASS' : 'FAIL', `sign-in identities to match after recreation: ${ids.length} (${[...new Set(ids.map((i) => i.provider))].join(',')})`)
  const secretCols = ((m.auth_users || {}).columns || []).filter((c) => /password|token|secret|encrypted|recovery|confirmation_token|reauth/i.test(c))
  rec(secretCols.length === 0 && !((m.auth_identities || {}).columns || []).includes('identity_data') ? 'PASS' : 'FAIL', 'no password hash, token or identity_data column in the backup', secretCols.join(','))
  const sc = JSON.parse(fs.readFileSync(path.join(dir, 'storage_config.json'), 'utf8'))
  rec('PASS', `storage to recreate: ${sc.buckets.length} buckets (${sc.buckets.filter((b) => !b.public).length} private), ${sc.policies.length} policies, ${m.storage.files_downloaded}/${m.storage.objects} files`)
  if (!REQUIRED.every((f) => feats.includes(f))) return
  const invj = JSON.parse(fs.readFileSync(path.join(dir, 'inventory.json'), 'utf8'))
  rec('PASS', `database: ${Object.keys(m.tables).length} tables, ${Object.values(m.tables).reduce((a, t) => a + t.rows, 0)} rows, ${(m.schemaTables || {})['nivenxa_ops.migration_history'] ? m.schemaTables['nivenxa_ops.migration_history'].rows : 0} history entries; ${invj.privileges.filter((x) => x.startsWith('column ')).length} column-grant entries; ${invj.owners.length} owner entries`)
  const pf = JSON.parse(fs.readFileSync(path.join(dir, 'platform.json'), 'utf8'))
  rec('PASS', `Supabase-managed record to compare with the stack: ${pf.role_memberships.length} role memberships, ${pf.schema_owners.length} schema owners, ${pf.api_role_attributes.length} API role attributes`)
  rec('INFO', invj.schema_privileges ? 'public schema privileges recorded: compared exactly' : 'public schema privileges not recorded in this backup (exports before CR-01): verify applies the unexpected-access rule to the public schema instead')
}

async function admin(api) {
  const { createClient } = require(path.join(ROOT, 'node_modules', '@supabase', 'supabase-js'))
  if (!process.env.R52_SERVICE_KEY) refuse('R52_SERVICE_KEY is not set (the local stack prints it: npx supabase status)')
  return createClient(api, process.env.R52_SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
}
const must = (ok, name, detail) => { rec(ok ? 'PASS' : 'FAIL', name, detail); if (!ok) throw new Stop(name) }

// ---------- restore ----------
async function restore() {
  const dbu = targetUrl(), api = apiUrl()
  const c = new Client({ connectionString: dbu.toString() }); await c.connect()
  let attempt = null
  try {
    await c.query("set timezone = 'UTC'")
    await checkStack(c)
    const prior = await attempts(c), last = prior[prior.length - 1]
    if (last && last.status === 'started') refuse(`an INCOMPLETE recovery attempt (${last.attempt}, interrupted) is recorded on this target: run cleanup first`)
    if (last && last.status !== 'cleaned') refuse(`this target was already used by R52 attempt ${last.attempt} (${last.status}): run cleanup first, or use a fresh stack`)
    const k = await contents(c)
    if (!isEmpty(k)) refuse(`the target is not empty (${describe(k)}): refused, nothing changed`)
    rec('PASS', `the target is empty${prior.length ? ` (cleaned after attempt ${last.attempt})` : ' and has never been used by R52'}`)
    const sb = await admin(api)
    openEncrypted()
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    // record the attempt, and the storage policies and owner default privileges found BEFORE the restore (cleanup puts exactly those back)
    await c.query(`create schema if not exists ${MARKER}`)
    await c.query(`revoke all on schema ${MARKER} from public, anon, authenticated, service_role`)
    await c.query(`create table if not exists ${MARKER}.attempts (attempt int primary key, backup text not null, started_at timestamptz not null default now(), finished_at timestamptz, status text not null,
      storage_policies_before jsonb not null, default_privileges_before jsonb not null)`)
    const polBefore = (await c.query(`select tablename, policyname from pg_policies where schemaname = 'storage'`)).rows
    const daclBefore = (await c.query(OWNER_DACL_SQL)).rows
    attempt = prior.length + 1
    await c.query(`insert into ${MARKER}.attempts (attempt, backup, status, storage_policies_before, default_privileges_before) values ($1, $2, 'started', $3, $4)`,
      [attempt, path.basename(arg('--encrypted')), JSON.stringify(polBefore), JSON.stringify(daclBefore)])
    rec('PASS', `attempt ${attempt} recorded on the target (status started)`)
    // 1. accounts: same id and email, confirmed; no password (sign-in is by email code). Metadata as exported.
    const users = lines(path.join(dir, 'data', 'auth_users.ndjson'))
    let made = 0
    for (const u of users) {
      const { error } = await sb.auth.admin.createUser({ id: u.id, email: u.email || undefined, phone: u.phone || undefined, email_confirm: !!u.email_confirmed_at, phone_confirm: !!u.phone_confirmed_at, app_metadata: u.raw_app_meta_data || {}, user_metadata: u.raw_user_meta_data || {} })
      if (!error) made++
    }
    must(made === users.length, `accounts recreated with their ids: ${made}/${users.length}`, `${users.length - made} refused`)
    // 2. database: default privileges reset (CR-01), structure (public + nivenxa_ops), rows, sequences, foreign keys
    const st = await core.applyStructure(c, dir)
    must(!st.failures.length, `structure (after resetting the owner's default privileges): ${st.ran}/${st.total} statements`, st.failures.slice(0, 3).join(' | '))
    await c.query('set session_replication_role = replica')
    let tbad = 0
    for (const [t, info] of [...Object.entries(m.tables), ...Object.entries(m.schemaTables || {})]) {
      await core.loadTable(c, t, fs.readFileSync(path.join(dir, 'data', `${t}.ndjson`), 'utf8').split('\n').filter(Boolean))
      const n = (await c.query(`select count(*)::int n from ${core.qualified(t)}`)).rows[0].n
      if (n !== info.rows || (await core.tableFingerprint(c, m, t)) !== info.md5) tbad++
    }
    await c.query('set session_replication_role = origin')
    must(!tbad, `tables restored row for row: ${Object.keys(m.tables).length + Object.keys(m.schemaTables || {}).length - tbad} identical`)
    await core.restoreSequences(c, m)
    const fk = await core.checkForeignKeys(c)
    must(!fk.violations, `foreign keys (including every reference to auth.users): ${fk.checked} checked, ${fk.violations} violating rows`)
    // 3. buckets, 4. storage policies exactly as recorded, 5. files: same bucket and path, never overwriting
    const sc = JSON.parse(fs.readFileSync(path.join(dir, 'storage_config.json'), 'utf8'))
    let bbad = 0
    for (const b of sc.buckets) { const { error } = await sb.storage.createBucket(b.id, { public: !!b.public, fileSizeLimit: b.file_size_limit || undefined, allowedMimeTypes: b.allowed_mime_types || undefined }); if (error) bbad++ }
    must(!bbad, `buckets recreated: ${sc.buckets.length - bbad}/${sc.buckets.length}`)
    let pbad = 0
    for (const p of sc.policies) {
      const roles = String(p.roles).replace(/[{}]/g, '').split(',').filter(Boolean).map((r) => (r === 'public' ? 'public' : core.qi(r))).join(', ')
      try { await c.query(`create policy ${core.qi(p.policyname)} on storage.${core.qi(p.tablename)} as ${p.permissive.toLowerCase()} for ${p.cmd.toLowerCase()} to ${roles}${p.qual ? ` using (${p.qual})` : ''}${p.with_check ? ` with check (${p.with_check})` : ''}`) } catch { pbad++ }
    }
    must(!pbad, `storage policies applied: ${sc.policies.length - pbad}/${sc.policies.length}`)
    const objs = JSON.parse(fs.readFileSync(path.join(dir, 'storage_objects.json'), 'utf8'))
    let fbad = 0
    for (const o of objs) { const f = path.join(dir, 'storage', o.bucket_id, o.name); const { error } = await sb.storage.from(o.bucket_id).upload(o.name, fs.readFileSync(f), { contentType: o.mime || undefined, upsert: false }); if (error) fbad++ }
    must(!fbad, `files restored to the same bucket and path: ${objs.length - fbad}/${objs.length}`)
    await setStatus(c, attempt, 'restored')
    rec('PASS', `attempt ${attempt} recorded as restored: run verify next`)
  } catch (e) {
    if (attempt) { await c.query('set session_replication_role = origin').catch(() => {}); await setStatus(c, attempt, 'failed').catch(() => {}); rec('FAIL', `attempt ${attempt} recorded as failed: the target must be cleaned before a retry (cleanup)`) }
    throw e
  } finally { await c.end() }
}

// ---------- verify ----------
async function verify() {
  const dbu = targetUrl(), api = apiUrl()
  const c = new Client({ connectionString: dbu.toString() }); await c.connect()
  try {
    await c.query("set timezone = 'UTC'")
    await checkStack(c)
    const last = (await attempts(c)).pop()
    if (!last || !['restored', 'verified', 'verify-failed'].includes(last.status)) refuse(`no completed R52 restore is recorded on this target (${last ? `attempt ${last.attempt}: ${last.status}` : 'none'})`)
    const sb = await admin(api)
    openEncrypted()
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    // public schema and nivenxa_ops: every object, definition, privilege (incl. column grants), schema privilege and owner
    const cmp = await core.compareWithBackupInventory(c, dir)
    for (const [k, v] of Object.entries(cmp.categories)) {
      if (v.notRecorded && k === 'schema_privileges') { rec('REVIEW', 'schema_privileges: not recorded in this backup (exports before CR-01); the unexpected-access rule below covers the public schema'); continue }
      rec(v.notRecorded ? 'FAIL' : v.missingCount || v.extraCount ? 'FAIL' : 'PASS', `${k}: ${v.restored}/${v.source}`, v.notRecorded ? 'not recorded: use a newer backup' : `${v.missingCount} missing, ${v.extraCount} extra`)
    }
    // CR-01: nothing the source could not have granted
    const ua = await core.unexpectedAccess(c)
    rec(ua.length ? 'FAIL' : 'PASS', `no unexpected access remains: ${ua.length} unexpected grant(s)`, ua.slice(0, 5).join('; '))
    // accounts and identities: same ids and emails; each user has a sign-in identity of the recorded provider (identity ids are new on the stack)
    const users = lines(path.join(dir, 'data', 'auth_users.ndjson')), idn = lines(path.join(dir, 'data', 'auth_identities.ndjson'))
    const su = new Map((await c.query('select id::text id, email from auth.users')).rows.map((r) => [r.id, r.email]))
    const uBad = users.filter((u) => su.get(u.id) !== (u.email || null)).length
    rec(uBad || su.size !== users.length ? 'FAIL' : 'PASS', `accounts: ${users.length - uBad}/${users.length} with the same id and email; stack holds ${su.size}`)
    const pairs = new Set((await c.query('select user_id::text u, provider p from auth.identities')).rows.map((r) => `${r.u}|${r.p}`))
    const iBad = idn.filter((i) => !pairs.has(`${i.user_id}|${i.provider}`)).length
    rec(iBad ? 'FAIL' : 'PASS', `sign-in identities: ${idn.length - iBad}/${idn.length} users have their recorded provider on the stack`)
    // storage: buckets and policies as recorded; every file downloaded again with the same SHA-256
    const sc = JSON.parse(fs.readFileSync(path.join(dir, 'storage_config.json'), 'utf8'))
    const bk = (await c.query('select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by id')).rows
    rec(JSON.stringify(bk) === JSON.stringify(sc.buckets) ? 'PASS' : 'FAIL', `buckets identical to the record: ${bk.length}/${sc.buckets.length}`)
    const pol = (await c.query(`select tablename, policyname, permissive, roles::text roles, cmd, qual, with_check from pg_policies where schemaname = 'storage' order by tablename, policyname`)).rows
    const pk = (x) => JSON.stringify(x)
    const pMiss = sc.policies.filter((p) => !pol.some((q) => pk(q) === pk(p))).length
    rec(pMiss ? 'FAIL' : 'PASS', `storage policies identical to the record: ${sc.policies.length - pMiss}/${sc.policies.length}; stack holds ${pol.length}`)
    const objs = JSON.parse(fs.readFileSync(path.join(dir, 'storage_objects.json'), 'utf8'))
    let fbad = 0
    for (const o of objs) { const { data, error } = await sb.storage.from(o.bucket_id).download(o.name); if (error || sha(Buffer.from(await data.arrayBuffer())) !== m.files[`storage/${o.bucket_id}/${o.name}`]) fbad++ }
    rec(fbad ? 'FAIL' : 'PASS', `files downloaded again with the recorded SHA-256: ${objs.length - fbad}/${objs.length}`)
    // Supabase-managed record: compared here, on the full stack. A difference is listed for review as environment-specific or a defect: never ignored.
    const pf = JSON.parse(fs.readFileSync(path.join(dir, 'platform.json'), 'utf8')), now = await inv.platformInventory(c)
    for (const k of Object.keys(inv.PLATFORM_Q)) {
      const miss = pf[k].filter((x) => !now[k].includes(x)), extra = now[k].filter((x) => !pf[k].includes(x))
      rec(miss.length || extra.length ? 'REVIEW' : 'PASS', `platform ${k}: ${pf[k].length - miss.length}/${pf[k].length} as recorded`, `missing: ${miss.join('; ')} | extra: ${extra.join('; ')}`)
    }
    await setStatus(c, last.attempt, results.some((r) => r.status === 'FAIL') ? 'verify-failed' : 'verified')
  } finally { await c.end() }
}

// ---------- status and cleanup ----------
async function status() {
  const dbu = targetUrl()
  const c = new Client({ connectionString: dbu.toString() }); await c.connect()
  try {
    await checkStack(c)
    const a = await attempts(c), k = await contents(c)
    for (const x of a) rec(x.status === 'started' ? 'INCOMPLETE' : 'INFO', `attempt ${x.attempt}: ${x.status}${x.status === 'started' ? ' (interrupted before it finished: run cleanup)' : ''}`)
    rec('INFO', `target contents: ${describe(k)}; ${a.length ? `${a.length} R52 attempt(s) recorded` : 'never used by R52'}`)
  } finally { await c.end() }
}
async function cleanup() {
  const dbu = targetUrl()
  if (!flag('--confirm-cleanup')) refuse('cleanup removes what an R52 restore put on this target: add --confirm-cleanup to confirm')
  const api = apiUrl()
  const c = new Client({ connectionString: dbu.toString() }); await c.connect()
  try {
    await checkStack(c)
    const all = await attempts(c), last = all[all.length - 1]
    if (!last) refuse('no R52 attempt is recorded on this target: cleanup only removes what R52 restored, so nothing is touched')
    if (last.status === 'cleaned') refuse(`attempt ${last.attempt} was already cleaned`)
    const sb = await admin(api)
    const before = (await c.query(`select storage_policies_before p, default_privileges_before d from ${MARKER}.attempts where attempt = $1`, [last.attempt])).rows[0]
    // files and buckets, through the Storage API so the stored content goes too (the target was empty before the attempt)
    let apiErr = 0
    for (const b of (await c.query('select id from storage.buckets order by id')).rows) {
      const e1 = (await sb.storage.emptyBucket(b.id)).error, e2 = (await sb.storage.deleteBucket(b.id)).error
      if (e1 || e2) apiErr++
    }
    if (apiErr) { rec('FAIL', `cleanup stopped: ${apiErr} bucket(s) could not be removed through the Storage API; nothing else was removed`); return }
    const keep = new Set(before.p.map((x) => `${x.tablename}|${x.policyname}`))
    for (const p of (await c.query(`select tablename, policyname from pg_policies where schemaname = 'storage'`)).rows) if (!keep.has(`${p.tablename}|${p.policyname}`)) await c.query(`drop policy ${core.qi(p.policyname)} on storage.${core.qi(p.tablename)}`)
    for (const u of (await c.query('select id::text id from auth.users')).rows) if ((await sb.auth.admin.deleteUser(u.id)).error) apiErr++
    if (apiErr) { rec('FAIL', `cleanup stopped: ${apiErr} account(s) could not be removed through the Auth API`); return }
    // database objects the restore created: nivenxa_ops and everything in public that no extension owns (the public schema itself stays)
    await c.query('drop schema if exists nivenxa_ops cascade')
    for (const v of (await c.query(`select k.relname, k.relkind from pg_class k where k.relnamespace = 'public'::regnamespace and k.relkind in ('v','m') and ${notExt('pg_class', 'k')}`)).rows) await c.query(`drop ${v.relkind === 'm' ? 'materialized view' : 'view'} if exists public.${core.qi(v.relname)} cascade`)
    for (const t of (await c.query(`select k.relname from pg_class k where k.relnamespace = 'public'::regnamespace and k.relkind in ('r','p','f') and ${notExt('pg_class', 'k')}`)).rows) await c.query(`drop table if exists public.${core.qi(t.relname)} cascade`)
    for (const s of (await c.query(`select k.relname from pg_class k where k.relnamespace = 'public'::regnamespace and k.relkind = 'S' and ${notExt('pg_class', 'k')}`)).rows) await c.query(`drop sequence if exists public.${core.qi(s.relname)} cascade`)
    for (const f of (await c.query(`select p.oid::regprocedure::text sig, p.prokind from pg_proc p where p.pronamespace = 'public'::regnamespace and ${notExt('pg_proc', 'p')}`)).rows) await c.query(`drop ${f.prokind === 'p' ? 'procedure' : f.prokind === 'a' ? 'aggregate' : 'function'} if exists ${f.sig} cascade`)
    for (const t of (await c.query(`select t.typname from pg_type t where t.typnamespace = 'public'::regnamespace and t.typtype in ('e','d','c') and not exists (select 1 from pg_class k where k.reltype = t.oid) and ${notExt('pg_type', 't')}`)).rows) await c.query(`drop type if exists public.${core.qi(t.typname)} cascade`)
    // the owner's default privileges exactly as they were before the attempt
    for (const s of inv.RESET_DEFAULT_PRIVILEGES) await c.query(s)
    const OBJ = { r: 'tables', S: 'sequences', f: 'functions', T: 'types', n: 'schemas' }
    for (const t of new Set(before.d.filter((x) => !x.nsp).map((x) => x.t))) if (t === 'f' || t === 'T') await c.query(`alter default privileges for role postgres revoke all on ${OBJ[t]} from public`)
    for (const x of before.d) if (OBJ[x.t]) await c.query(`alter default privileges for role postgres${x.nsp ? ` in schema ${core.qi(x.nsp)}` : ''} grant ${x.p} on ${OBJ[x.t]} to ${x.g === 'public' ? 'public' : core.qi(x.g)}`)
    const k = await contents(c), dNow = (await c.query(OWNER_DACL_SQL)).rows
    const key = (rows) => rows.map((x) => [x.nsp, x.t, x.g, x.p].join('|')).sort().join('\n')
    const daclSame = key(dNow) === key(before.d)
    const ok = isEmpty(k) && daclSame
    rec(ok ? 'PASS' : 'FAIL', `target cleaned: ${describe(k)}; owner default privileges ${daclSame ? 'as before the attempt' : 'DIFFER from before the attempt'}`)
    if (ok) await setStatus(c, last.attempt, 'cleaned')
  } finally { await c.end() }
}

;(async () => {
  if (!['plan', 'restore', 'verify', 'status', 'cleanup'].includes(mode)) { console.error('usage: see header'); process.exit(2) }
  try {
    const hosted = refsFromEnv(process.env)
    if (hosted && Object.keys(hosted).length) refuse('hosted Supabase settings are in this environment: run R52 without the staging or production environment files')
    if (mode === 'plan') { openEncrypted(); plan() } else if (mode === 'restore') await restore(); else if (mode === 'verify') await verify(); else if (mode === 'status') await status(); else await cleanup()
  } catch (e) { if (!(e instanceof Stop)) rec('FAIL', 'stopped: ' + String(e.message).slice(0, 200)) } finally { closeEncrypted() }
  const out = arg('--out'); if (out) fs.writeFileSync(out, JSON.stringify({ mode, at: new Date().toISOString(), backup: arg('--encrypted') ? 'encrypted: ' + path.basename(arg('--encrypted')) : null, results }, null, 1))
  const n = (s) => results.filter((r) => r.status === s).length
  console.log(`${n('PASS')}/${results.length} PASS; ${n('FAIL')} FAIL; ${n('REFUSED')} REFUSED; ${n('INCOMPLETE')} INCOMPLETE; ${n('REVIEW')} REVIEW`)
  process.exitCode = n('FAIL') || n('REFUSED') || n('INCOMPLETE') ? 1 : 0
})()

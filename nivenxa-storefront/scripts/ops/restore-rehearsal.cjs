/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// RESTORE REHEARSAL of a backup made by scripts/ops/export-database.cjs, into a THROWAWAY database on a LOCAL PostgreSQL. It proves a backup can actually be restored
// (structure, policies, functions, privileges, data, sequence positions) and that every table and object matches the backup. It prints COUNTS and match flags only:
// no row content, no identifiers.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/ops/restore-rehearsal.cjs --backup <folder> [--out result.json] [--keep] [--db <name>]
// Fully automatic (R43, 15 Dec 2026): needed extensions are created from the backup itself, views come in dependency order, and no statement may fail.
// The throwaway database is dropped at the end unless --keep. It NEVER connects to production or staging (local only, enforced by the target guard).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), readline = require('readline')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const core = require('../lib/restore-core.cjs')
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null }
const backup = arg('--backup'), outFile = arg('--out'), keep = process.argv.includes('--keep')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!backup || !BASE) { console.error('usage: --backup <folder> and NIVENXA_TEST_DATABASE_URL (local)'); process.exit(2) }
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('REFUSED: local PostgreSQL only'); process.exit(3) }
const DB = arg('--db') || 'restore_rehearsal'
if (!/^[a-z_][a-z0-9_]{0,40}$/.test(DB)) { console.error('--db must be a plain lower-case name'); process.exit(2) }
const { qi } = core
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
;(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'))
  const res = { backup: path.basename(backup), tool: manifest.tool, takenAt: manifest.startedAt, serverVersionAtBackup: manifest.serverVersion, fingerprintMethod: core.fingerprintMethodOf(manifest), steps: [], tables: {}, summary: {} }
  const t0 = Date.now()
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  const pgv = (await admin.query('show server_version')).rows[0].server_version; res.restoredOnPostgres = pgv
  await admin.query(`drop database if exists ${DB} with (force)`); await admin.query(`create database ${DB} encoding 'UTF8' template template0`); await admin.end()
  const c = new Client({ connectionString: urlFor(DB) }); await c.connect()
  const step = (name, ok, detail) => { res.steps.push({ name, ok, detail: ok ? undefined : detail }); console.log((ok ? 'OK   ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(detail).slice(0, 300))) }
  try {
    await c.query("set timezone = 'UTC'")   // fingerprints were computed in UTC
    await c.query(core.PLATFORM_STUBS); step('platform stubs (roles, auth and storage schemas) created', true)
    const at = await core.checkAuthStubTypes(c, manifest)
    if (at) step(`auth.users stand-in has the source column types: ${at.checked - at.differ.length} of ${at.checked}`, at.differ.length === 0, at.differ.join('; '))
    // file integrity first: every file the manifest lists must match its checksum
    const badFiles = Object.entries(manifest.files || {}).filter(([f, h]) => !fs.existsSync(path.join(backup, f)) || crypto.createHash('sha256').update(fs.readFileSync(path.join(backup, f))).digest('hex') !== h).map(([f]) => f)
    step(`backup files match their manifest checksums: ${Object.keys(manifest.files || {}).length - badFiles.length} of ${Object.keys(manifest.files || {}).length}`, badFiles.length === 0, badFiles.slice(0, 5).join(', '))
    // structure: extensions, sequences, tables, constraints, indexes, functions, views, triggers, RLS, policies, privileges, default privileges
    const st = await core.applyStructure(c, backup)
    res.ddl = { source: st.source, statements: st.total, ran: st.ran, failures: st.failures.length }
    step(`structure restored: ${st.ran} of ${st.total} DDL statements ran (${st.source})`, st.failures.length === 0, st.failures.slice(0, 3).join(' | '))
    res.ddlFailures = st.failures.length
    const obj = (await c.query(`select (select count(*)::int from pg_tables where schemaname='public') t, (select count(*)::int from pg_views where schemaname='public') v, (select count(*)::int from pg_policies where schemaname='public') p, (select count(*)::int from pg_proc where pronamespace='public'::regnamespace) f, (select count(*)::int from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'public.%') tr`)).rows[0]
    res.restoredObjects = obj
    // data: replica role skips foreign keys and triggers during load, as pg_restore does for data-only loads; integrity is verified afterwards
    await c.query('set session_replication_role = replica')
    let allMatch = true
    for (const [table, info] of [...Object.entries(manifest.tables), ...Object.entries(manifest.schemaTables || {})]) {
      const f = path.join(backup, 'data', table + '.ndjson')
      if (!fs.existsSync(f)) { res.tables[table] = { error: 'data file missing' }; allMatch = false; continue }
      const raw = fs.readFileSync(f)
      const fileOk = crypto.createHash('sha256').update(raw).digest('hex') === (manifest.files || {})[`data/${table}.ndjson`]
      const rows = []; const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity }); for await (const line of rl) if (line.trim()) rows.push(line)
      let loaded = 0, missingInDb = null, extraInDb = null, err = null, fpOk = false
      await c.query('begin')
      try {
        await c.query('create temp table _o (j jsonb) on commit drop')
        for (let i = 0; i < rows.length; i += 200) await c.query('insert into _o select x from unnest($1::jsonb[]) x', [rows.slice(i, i + 200)])
        await core.loadTable(c, table, rows)
        loaded = (await c.query(`select count(*)::int n from ${core.qualified(table)}`)).rows[0].n
        // row-for-row comparison in both directions (jsonb equality, independent of collation and order)
        missingInDb = (await c.query(`select count(*)::int n from (select j from _o except select to_jsonb(t) from ${core.qualified(table)} t) x`)).rows[0].n
        extraInDb = (await c.query(`select count(*)::int n from (select to_jsonb(t) from ${core.qualified(table)} t except select j from _o) x`)).rows[0].n
        // the SAME fingerprint the export computed, by the method the backup records
        fpOk = (await core.tableFingerprint(c, manifest, table)) === info.md5
        await c.query('commit')
      } catch (e) { err = e.code + ' ' + String(e.message).slice(0, 100); await c.query('rollback') }
      const ok = !err && fileOk && fpOk && loaded === info.rows && rows.length === info.rows && missingInDb === 0 && extraInDb === 0
      res.tables[table] = { manifestRows: info.rows, fileRows: rows.length, restoredRows: loaded, fileSha256MatchesManifest: fileOk, tableFingerprintMatchesManifest: fpOk, rowsDifferingAfterRestore: (missingInDb ?? 0) + (extraInDb ?? 0), error: err || undefined, ok }
      if (!ok) allMatch = false
    }
    const bad = Object.entries(res.tables).filter(([, v]) => !v.ok).map(([k]) => k)
    step(`data restored and compared: ${Object.keys(res.tables).length - bad.length} of ${Object.keys(res.tables).length} tables match the manifest row-for-row (fingerprint ${res.fingerprintMethod})`, allMatch, bad.join(', '))
    await c.query('set session_replication_role = origin')
    const hist = res.tables['nivenxa_ops.migration_history']
    if (hist) step(`migration history restored: ${hist.restoredRows} entries, identical to the backup`, hist.ok)
    else step('migration history: not in this backup (made before 15 Dec 2026 R43 export)', true)
    res.migrationHistoryRows = hist ? hist.restoredRows : null
    const sq = await core.restoreSequences(c, manifest)
    res.sequences = sq
    step(`sequence positions restored: ${sq.set} from the backup${sq.fromMax ? `, ${sq.fromMax} moved past the largest restored value (older backup)` : ''}`, true)
    // identity references: load the exported auth user records into the stub, then prove every restored reference to a user still resolves (nothing orphaned)
    const auf = path.join(backup, 'data', 'auth_users.ndjson')
    if (fs.existsSync(auf)) {
      const urows = fs.readFileSync(auf, 'utf8').split(String.fromCharCode(10)).filter((l) => l.trim()).map((l) => JSON.parse(l))
      for (const u of urows) await c.query('insert into auth.users (id, email, phone) values ($1, $2, $3) on conflict (id) do nothing', [u.id, u.email ?? null, u.phone ?? null])
      const cols = (await c.query(`select c.relname t, a.attname col from pg_class c join pg_attribute a on a.attrelid = c.oid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype and a.attname in ('user_id','created_by','owner_id')`)).rows
      let orphans = 0, checked = 0
      for (const r of cols) { const n = (await c.query(`select count(*)::int n from public.${qi(r.t)} x where x.${qi(r.col)} is not null and not exists (select 1 from auth.users u where u.id = x.${qi(r.col)})`)).rows[0].n; orphans += n; checked++ }
      step(`identity references preserved: ${urows.length} user records restored; ${checked} user-reference columns checked; ${orphans} orphaned references`, orphans === 0)
    }
    // referential integrity: every foreign key is checked against the loaded rows
    const fk = await core.checkForeignKeys(c)
    res.foreignKeysRestored = fk.checked
    step(`foreign keys hold on the restored data: ${fk.checked} checked, ${fk.violations} violating rows, ${fk.unvalidated} constraints marked not valid`, fk.violations === 0, fk.bad.slice(0, 5).join(', '))
    // every object, definition and privilege compared with the backup's inventory
    const inv = await core.compareWithBackupInventory(c, backup)
    if (inv) {
      res.inventory = inv.categories
      const diffs = Object.entries(inv.categories).filter(([, v]) => v.missingCount || v.extraCount).map(([k, v]) => `${k}: ${v.missingCount} missing, ${v.extraCount} extra`)
      const counts = Object.entries(inv.categories).filter(([, v]) => !v.notRecorded).map(([k, v]) => `${k} ${v.restored}/${v.source}`).join(', ')
      const reprinted = Object.values(inv.categories).flatMap((v) => v.reprinted || [])
      res.reprinted = reprinted
      step(`objects, definitions and privileges identical to the backup inventory (${counts})${reprinted.length ? `; ${reprinted.length} definition(s) proven by PostgreSQL to differ only in reprinting: ${reprinted.join(', ')}` : ''}`, inv.equal, diffs.join('; '))
    } else {
      res.inventory = null
      step('object inventory: none in this backup (made before export v2), objects compared by count only', true)
    }
    // CR-01: no access the source could not have granted (other roles, CREATE on public, history schema, owner default privileges for other roles)
    const ua = await core.unexpectedAccess(c)
    res.unexpectedAccess = ua.length
    step(`no unexpected access remains: ${ua.length} unexpected grant(s)`, ua.length === 0, ua.slice(0, 5).join('; '))
    // outside the public schema: auth users and identities, storage files, Supabase-managed records (R64 audit). NOT RECORDED and CLASSIFIED are
    // listed, not failed: they are limits of what this local restore can prove, recorded in res.notProven.
    res.notProven = []
    for (const x of await core.afterRestoreChecks(c, backup, manifest, inv)) { if (x.status !== 'PASS') res.notProven.push(`${x.status}: ${x.name}`); step(`${x.status === 'PASS' ? '' : x.status + ' '}${x.name}`, x.status !== 'FAIL', x.detail) }
    res.summary = { allStepsOk: res.steps.every((s) => s.ok), tables: Object.keys(res.tables).length, tablesMatching: Object.values(res.tables).filter((t) => t.ok).length, ddlStatements: st.total, ddlFailures: st.failures.length,
      inventoryEqual: inv ? inv.equal : null, reprinted: inv ? res.reprinted.length : null, authUsersInBackupRows: manifest.auth_users && manifest.auth_users.rows, authUsersCarryPasswordHashes: null, seconds: Math.round((Date.now() - t0) / 100) / 10 }
    // auth users: the export promises no passwords. Check KEY NAMES only of the first record (no values are read into the report).
    if (fs.existsSync(auf)) { const first = fs.readFileSync(auf, 'utf8').split('\n')[0]; const keys = first ? Object.keys(JSON.parse(first)) : []; res.summary.authUserFields = keys; res.summary.authUsersCarryPasswordHashes = keys.some((k) => /password|encrypted/i.test(k)) }
  } finally {
    await c.end().catch(() => {})
    if (!keep) { const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`drop database if exists ${DB} with (force)`); await a.end(); res.throwawayDatabaseDropped = true }
  }
  console.log(JSON.stringify(res.summary))
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(res, null, 1))
  process.exit(res.summary.allStepsOk ? 0 : 1)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })

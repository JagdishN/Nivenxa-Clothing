/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// RESTORE REHEARSAL of a backup made by scripts/ops/export-database.cjs, into a THROWAWAY database on a LOCAL PostgreSQL. It proves a backup can actually be restored
// (structure, policies, functions, data) and that every table matches the manifest. It prints COUNTS and match flags only: no row content, no identifiers.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/ops/restore-rehearsal.cjs --backup <folder> [--out result.json] [--keep]
// The throwaway database is dropped at the end unless --keep. It NEVER connects to production or staging (local only, enforced by the target guard).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), readline = require('readline')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null }
const backup = arg('--backup'), outFile = arg('--out'), keep = process.argv.includes('--keep')
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!backup || !BASE) { console.error('usage: --backup <folder> and NIVENXA_TEST_DATABASE_URL (local)'); process.exit(2) }
if (assertTestDatabaseTarget(BASE).kind !== 'local') { console.error('REFUSED: local PostgreSQL only'); process.exit(3) }
const DB = 'restore_rehearsal'
const qid = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const urlFor = (db) => { const u = new URL(BASE); u.pathname = '/' + db; return u.toString() }
const STUBS = `
 do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
 end $$;
 create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions;
 create table auth.users (id uuid primary key, email text, phone text);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
 create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
 create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
 create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
 grant usage on schema public, auth, storage to anon, authenticated, service_role;
 grant execute on function auth.uid(), auth.role(), storage.foldername(text) to anon, authenticated, service_role;`
;(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(backup, 'manifest.json'), 'utf8'))
  const res = { backup: path.basename(backup), tool: manifest.tool, takenAt: manifest.startedAt, serverVersionAtBackup: manifest.serverVersion, steps: [], tables: {}, summary: {} }
  const admin = new Client({ connectionString: BASE }); await admin.connect()
  const pgv = (await admin.query('show server_version')).rows[0].server_version; res.restoredOnPostgres = pgv
  await admin.query(`drop database if exists ${DB} with (force)`); await admin.query(`create database ${DB} encoding 'UTF8'`); await admin.end()
  const c = new Client({ connectionString: urlFor(DB) }); await c.connect()
  const step = (name, ok, detail) => { res.steps.push({ name, ok, detail: ok ? undefined : detail }); console.log((ok ? 'OK   ' : 'FAIL ') + name + (ok ? '' : ' :: ' + String(detail).slice(0, 200))) }
  try {
    await c.query(STUBS); step('platform stubs (roles, auth and storage schemas) created', true)
    // structure: policies, functions, triggers, grants. Statements are run one by one so a single failure is reported precisely instead of hiding the rest.
    const ddl = fs.readFileSync(path.join(backup, 'ddl.sql'), 'utf8')
    const statements = ddl.split(/;\s*\n/).map((s) => s.replace(/^(\s*--[^\n]*\n)+/g, '').trim()).filter(Boolean)
    // functions contain semicolons inside $$ bodies: re-join them
    const joined = []; let buf = ''
    for (const s of statements) { buf = buf ? buf + ';\n' + s : s; const dollars = (buf.match(/\$[A-Za-z_]*\$/g) || []).length; if (dollars % 2 === 0) { joined.push(buf); buf = '' } }
    let okN = 0; const fails = []
    for (const s of joined) { try { await c.query(s); okN++ } catch (e) { fails.push(`${e.code}: ${e.message.slice(0, 90)}`) } }
    step(`structure restored: ${okN} of ${joined.length} DDL statements ran`, fails.length === 0, fails.slice(0, 3).join(' | '))
    res.ddlFailures = fails.length
    const obj = (await c.query(`select (select count(*)::int from pg_tables where schemaname='public') t, (select count(*)::int from pg_policies where schemaname='public') p, (select count(*)::int from pg_proc where pronamespace='public'::regnamespace) f, (select count(*)::int from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'public.%') tr`)).rows[0]
    res.restoredObjects = obj
    // data: replica role skips foreign keys and triggers during load, as pg_restore does for data-only loads; integrity is verified afterwards
    await c.query('set session_replication_role = replica'); await c.query("set timezone = 'UTC'")
    let allMatch = true
    for (const [table, info] of Object.entries(manifest.tables)) {
      const f = path.join(backup, 'data', table + '.ndjson')
      if (!fs.existsSync(f)) { res.tables[table] = { error: 'data file missing' }; allMatch = false; continue }
      const raw = fs.readFileSync(f)
      const fileOk = crypto.createHash('sha256').update(raw).digest('hex') === (manifest.files || {})[`data/${table}.ndjson`]
      const rows = []; const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity }); for await (const line of rl) if (line.trim()) rows.push(line)
      await c.query(`create temp table _orig (j jsonb) on commit drop`).catch(() => {})
      await c.query('begin'); await c.query('create temp table _o (j jsonb) on commit drop')
      for (let i = 0; i < rows.length; i += 200) await c.query('insert into _o select x from unnest($1::jsonb[]) x', [rows.slice(i, i + 200)])
      let loaded = 0, missingInDb = null, extraInDb = null, err = null, fpOk = false
      try {
        const colsq = (await c.query(`select string_agg(quote_ident(attname), ', ' order by attnum) s from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''`, [`public."${table}"`])).rows[0].s   // generated columns are recomputed, never inserted
        await c.query(`insert into public.${'"' + table + '"'} (${colsq}) select ${colsq} from jsonb_populate_recordset(null::public.${'"' + table + '"'}, (select coalesce(jsonb_agg(j), '[]') from _o))`)
        loaded = (await c.query(`select count(*)::int n from public.${'"' + table + '"'}`)).rows[0].n
        missingInDb = (await c.query(`select count(*)::int n from (select j from _o except select to_jsonb(t) from public.${'"' + table + '"'} t) x`)).rows[0].n
        // the SAME fingerprint expression the export tool used (a hash of every row, order independent): equality proves the restored table equals the backed-up one
        fpOk = (await c.query(`select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text), '')) m from public.${'"' + table + '"'} t`)).rows[0].m === info.md5
        extraInDb = (await c.query(`select count(*)::int n from (select to_jsonb(t) from public.${'"' + table + '"'} t except select j from _o) x`)).rows[0].n
      } catch (e) { err = e.code + ' ' + e.message.slice(0, 80) }
      await c.query('commit')
      const ok = !err && fileOk && fpOk && loaded === info.rows && rows.length === info.rows && missingInDb === 0 && extraInDb === 0
      res.tables[table] = { manifestRows: info.rows, fileRows: rows.length, restoredRows: loaded, fileSha256MatchesManifest: fileOk, tableFingerprintMatchesManifest: fpOk, rowsDifferingAfterRestore: (missingInDb ?? 0) + (extraInDb ?? 0), error: err || undefined, ok }
      if (!ok) allMatch = false
    }
    const bad = Object.entries(res.tables).filter(([, v]) => !v.ok).map(([k]) => k)
    step(`data restored and compared: ${Object.keys(res.tables).length - bad.length} of ${Object.keys(res.tables).length} tables match the manifest row-for-row`, allMatch, bad.join(', '))
    // identity references: load the exported auth user records (ids only matter here) into the stub, then prove every restored reference to a user still resolves (nothing orphaned)
    const auf = path.join(backup, 'data', 'auth_users.ndjson')
    if (fs.existsSync(auf)) {
      const urows = fs.readFileSync(auf, 'utf8').split(String.fromCharCode(10)).filter((l) => l.trim()).map((l) => JSON.parse(l))
      for (const u of urows) await c.query('insert into auth.users (id, email, phone) values ($1, $2, $3) on conflict (id) do nothing', [u.id, u.email ?? null, u.phone ?? null])
      const cols = (await c.query(`select c.relname t, a.attname col from pg_class c join pg_attribute a on a.attrelid = c.oid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype and a.attname in ('user_id','created_by','owner_id')`)).rows
      let orphans = 0, checked = 0
      for (const r of cols) { const n = (await c.query(`select count(*)::int n from public.${qid(r.t)} x where x.${qid(r.col)} is not null and not exists (select 1 from auth.users u where u.id = x.${qid(r.col)})`)).rows[0].n; orphans += n; checked++ }
      step(`identity references preserved: ${urows.length} user records restored; ${checked} user-reference columns checked; ${orphans} orphaned references`, orphans === 0)
    }
    await c.query('set session_replication_role = origin')
    const ri = (await c.query(`select count(*)::int n from (select 1 from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace) x`)).rows[0].n
    res.foreignKeysRestored = ri
    res.summary = { allStepsOk: res.steps.every((s) => s.ok), tables: Object.keys(res.tables).length, tablesMatching: Object.values(res.tables).filter((t) => t.ok).length, authUsersInBackupRows: manifest.auth_users && manifest.auth_users.rows, authUsersCarryPasswordHashes: null }
    // auth users: the export promises no passwords. Check KEY NAMES only of the first record (no values are read into the report).
    const au = path.join(backup, 'data', 'auth_users.ndjson'); if (fs.existsSync(au)) { const first = fs.readFileSync(au, 'utf8').split('\n')[0]; const keys = first ? Object.keys(JSON.parse(first)) : []; res.summary.authUserFields = keys; res.summary.authUsersCarryPasswordHashes = keys.some((k) => /password|encrypted/i.test(k)) }
  } finally {
    await c.end().catch(() => {})
    if (!keep) { const a = new Client({ connectionString: BASE }); await a.connect(); await a.query(`drop database if exists ${DB} with (force)`); await a.end(); res.throwawayDatabaseDropped = true }
  }
  console.log(JSON.stringify(res.summary))
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(res, null, 1))
  process.exit(res.summary.allStepsOk ? 0 : 1)
})().catch((e) => { console.error('ERR', e.message); process.exit(2) })

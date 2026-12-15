/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Logical backup of the NIVENXA public schema (structure + data), optionally auth user records and storage files.
// READ-ONLY. For the Free Supabase plan, which has no automatic backups.
//   node scripts/ops/export-database.cjs --out <folder> [--envfile .env.local] [--no-auth-users] [--include-storage]
// Production needs NIVENXA_ALLOW_PRODUCTION_READ=1. Local test databases: NIVENXA_DB_SSL=0.
// The folder it writes holds PERSONAL AND FINANCIAL DATA: keep it outside the repository, restrict access, never share it.
// It never reads or writes passwords, tokens or keys into the export. (The storage option reads SUPABASE_SECRET_KEY from the
// environment to download files, and never writes it anywhere.)
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const { Client } = require('pg')
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
const { extractCatalogue } = require('../staging/catalogue.cjs')

const args = process.argv.slice(2)
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const outDir = arg('--out'), envFile = arg('--envfile', '.env.local')
if (!outDir) { console.error('usage: node scripts/ops/export-database.cjs --out <folder> [--envfile <file>] [--no-auth-users] [--include-storage]'); process.exit(2) }
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
assertSafeScriptTarget({ purpose: 'read', script: 'export-database' })

const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

async function ddl(c) {
  const out = ['-- DDL generated from the live catalogue by scripts/ops/export-database.cjs. Public schema only.', 'set check_function_bodies = off;', '']
  const exts = (await c.query(`select e.extname from pg_extension e join pg_namespace n on n.oid=e.extnamespace where n.nspname='public' and e.extname <> 'plpgsql' order by 1`)).rows
  for (const e of exts) out.push(`create extension if not exists ${qi(e.extname)} with schema public;`)
  const tables = (await c.query(`select c.oid, c.relname, c.relrowsecurity rls, c.relforcerowsecurity frc from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by c.relname`)).rows
  for (const t of tables) {
    const cols = (await c.query(`select a.attname, format_type(a.atttypid,a.atttypmod) typ, a.attnotnull nn, pg_get_expr(d.adbin,d.adrelid) def, a.attgenerated gen from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=$1 and a.attnum>0 and not a.attisdropped order by a.attnum`, [t.oid])).rows
    out.push(`create table public.${qi(t.relname)} (\n` + cols.map((x) => `  ${qi(x.attname)} ${x.typ}${x.gen ? ` generated always as (${x.def}) stored` : x.def ? ` default ${x.def}` : ''}${x.nn ? ' not null' : ''}`).join(',\n') + '\n);')
  }
  out.push('')
  const cons = (await c.query(`select c.relname t, con.conname n, con.contype ty, pg_get_constraintdef(con.oid) def from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and con.contype <> 't' order by (con.contype='f'), c.relname, con.conname`)).rows
  for (const k of cons) out.push(`alter table public.${qi(k.t)} add constraint ${qi(k.n)} ${k.def};`)
  out.push('')
  const idx = (await c.query(`select i.tablename t, i.indexname n, i.indexdef def from pg_indexes i where i.schemaname='public' and not exists (select 1 from pg_constraint con join pg_class cl on cl.oid=con.conrelid join pg_namespace ns on ns.oid=cl.relnamespace where ns.nspname='public' and con.conname=i.indexname) order by 1,2`)).rows
  for (const i of idx) out.push(i.def + ';')
  out.push('')
  const fns = (await c.query(`select pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by p.proname, p.oid`)).rows
  for (const f of fns) out.push(f.def + ';')
  out.push('')
  const views = (await c.query(`select c.relname, pg_get_viewdef(c.oid, true) def, c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='v' order by c.oid`)).rows
  for (const v of views) out.push(`create view public.${qi(v.relname)}${v.reloptions && v.reloptions.length ? ` with (${v.reloptions.join(', ')})` : ''} as
${v.def.replace(/;s*$/, '')};`)
  out.push('')
  const trg = (await c.query(`select pg_get_triggerdef(t.oid) def from pg_trigger t join pg_class cl on cl.oid=t.tgrelid join pg_namespace n on n.oid=cl.relnamespace where n.nspname='public' and not t.tgisinternal order by cl.relname, t.tgname`)).rows
  for (const t of trg) out.push(t.def + ';')
  out.push('')
  for (const t of tables) if (t.rls) out.push(`alter table public.${qi(t.relname)} enable row level security;` + (t.frc ? `\nalter table public.${qi(t.relname)} force row level security;` : ''))
  const pols = (await c.query(`select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies where schemaname='public' order by tablename, policyname`)).rows
  for (const p of pols) {
    const roles = String(p.roles).replace(/^\{|\}$/g, '')
    out.push(`create policy ${qi(p.policyname)} on public.${qi(p.tablename)} as ${p.permissive.toLowerCase()} for ${p.cmd.toLowerCase()} to ${roles || 'public'}${p.qual ? ` using (${p.qual})` : ''}${p.with_check ? ` with check (${p.with_check})` : ''};`)
  }
  out.push('')
  for (const t of tables) for (const role of ['anon', 'authenticated', 'service_role']) {
    const priv = (await c.query(`select string_agg(p, ', ' order by p) s from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege($1, $2::regclass, p)`, [role, `public.${qi(t.relname)}`])).rows[0].s
    if (priv) out.push(`grant ${priv} on table public.${qi(t.relname)} to ${role};`)
  }
  for (const v of views) for (const role of ['anon', 'authenticated', 'service_role']) {
    const priv = (await c.query(`select string_agg(p, ', ' order by p) s from unnest(array['SELECT','INSERT','UPDATE','DELETE']) p where has_table_privilege($1, $2::regclass, p)`, [role, `public.${qi(v.relname)}`])).rows[0].s
    if (priv) out.push(`grant ${priv} on table public.${qi(v.relname)} to ${role};`)
  }
  const fg = (await c.query(`select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by 1`)).rows
  for (const f of fg) for (const role of ['anon', 'authenticated', 'service_role']) { const ok = (await c.query(`select has_function_privilege($1, $2::regprocedure, 'EXECUTE') ok`, [role, f.sig])).rows[0].ok; if (ok) out.push(`grant execute on function ${f.sig} to ${role};`) }
  return { text: out.join('\n') + '\n', tables: tables.map((t) => t.relname) }
}

// TLS for the export connection. A remote database is reached ONLY with certificate-chain AND host-name verification against the
// CA file in SUPABASE_CA_CERT_FILE (rejectUnauthorized true). There is no fallback: no CA file, an unreadable or invalid CA file,
// the staging-only NIVENXA_ALLOW_INSECURE_TLS override or NIVENXA_DB_SSL=0 all REFUSE before any connection is opened.
// Plain (non-TLS) connections are allowed only to a loopback host (local throwaway and test databases).
// Until 15 Dec 2026 this line was ssl: { rejectUnauthorized: false } (no verification).
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '::1']
function exportSsl(env) {
  const host = String(env.SUPABASE_host || '')
  if (LOOPBACK_HOSTS.includes(host)) return env.NIVENXA_DB_SSL === '0' ? false : undefined
  const refuse = (why) => { console.error('export refused before connecting: ' + why); process.exit(2) }
  if (!host) refuse('SUPABASE_host is not set')
  if (env.NIVENXA_DB_SSL === '0') refuse('NIVENXA_DB_SSL=0 (no TLS) is allowed only for a loopback host')
  if (!env.SUPABASE_CA_CERT_FILE) refuse('SUPABASE_CA_CERT_FILE is not set: a remote export needs certificate verification against the configured CA file')
  let pem
  try { pem = require('../lib/conn-diagnostics.cjs').loadCa(env.SUPABASE_CA_CERT_FILE).pem } catch (e) { refuse('the CA file could not be used (' + String(e.message).split('\n')[0] + ')') }
  return { ca: pem, rejectUnauthorized: true }   // node-postgres sets servername to the host, so the host name is verified too
}
const EXPORT_SSL = exportSsl(process.env)   // decided before any folder is created or connection opened

;(async () => {
  fs.mkdirSync(path.join(outDir, 'data'), { recursive: true })
  const c = new Client({ host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port || 5432), database: process.env.SUPABASE_database || 'postgres', user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: EXPORT_SSL })
  await c.connect()
  await c.query("set timezone = 'UTC'")   // fingerprints and data files must not depend on the server's local timezone
  await c.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ')   // one consistent snapshot across every table
  const startedAt = new Date().toISOString()
  const version = (await c.query(`select current_setting('server_version') v`)).rows[0].v
  const { text, tables } = await ddl(c)
  fs.writeFileSync(path.join(outDir, 'ddl.sql'), text)
  const manifest = { tool: 'export-database.cjs v1', startedAt, serverVersion: version, files: {}, tables: {}, notes: ['Contains personal and financial data: keep private.', 'No passwords, tokens or keys are included.'] }
  for (const t of tables) {
    const rows = (await c.query(`select to_jsonb(t)::text as r from public.${qi(t)} t order by 1`)).rows
    const file = path.join(outDir, 'data', `${t}.ndjson`)
    const body = rows.map((r) => r.r).join('\n') + (rows.length ? '\n' : '')
    fs.writeFileSync(file, body)
    const fp = (await c.query(`select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text), '')) m from public.${qi(t)} t`)).rows[0].m
    manifest.tables[t] = { rows: rows.length, md5: fp }
    manifest.files[`data/${t}.ndjson`] = sha(body)
  }
  if (!args.includes('--no-auth-users')) {
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='auth' and table_name='users' and column_name in ('id','aud','role','email','phone','created_at','updated_at','last_sign_in_at','email_confirmed_at','phone_confirmed_at','raw_app_meta_data','raw_user_meta_data','is_anonymous') order by ordinal_position`)).rows.map((r) => r.column_name)
    const rows = (await c.query(`select to_jsonb(u)::text r from (select ${cols.map(qi).join(',')} from auth.users) u order by 1`)).rows
    const body = rows.map((r) => r.r).join('\n') + (rows.length ? '\n' : '')
    fs.writeFileSync(path.join(outDir, 'data', 'auth_users.ndjson'), body)
    manifest.auth_users = { rows: rows.length, columns: cols, note: 'credential columns deliberately not exported' }
    manifest.files['data/auth_users.ndjson'] = sha(body)
  }
  const objs = (await c.query(`select bucket_id, name, coalesce((metadata->>'size')::bigint, 0) size, metadata->>'mimetype' mime from storage.objects order by 1,2`)).rows
  fs.writeFileSync(path.join(outDir, 'storage_objects.json'), JSON.stringify(objs, null, 1))
  manifest.storage = { objects: objs.length, files_downloaded: 0 }
  const cat = await extractCatalogue(c)
  fs.writeFileSync(path.join(outDir, 'catalogue.json'), JSON.stringify(cat, null, 1))
  await c.query('ROLLBACK'); await c.end()
  if (args.includes('--include-storage') && objs.length) {
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) throw new Error('--include-storage needs SUPABASE_URL and SUPABASE_SECRET_KEY in the environment file')
    let n = 0
    for (const o of objs) {
      const res = await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/${encodeURIComponent(o.bucket_id)}/${o.name.split('/').map(encodeURIComponent).join('/')}`, { headers: { Authorization: `Bearer ${process.env.SUPABASE_SECRET_KEY}`, apikey: process.env.SUPABASE_SECRET_KEY } })
      if (!res.ok) { console.warn(`storage: could not download ${o.bucket_id}/(object) status ${res.status}`); continue }
      const buf = Buffer.from(await res.arrayBuffer()); const dest = path.join(outDir, 'storage', o.bucket_id, ...o.name.split('/'))
      fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, buf); manifest.files[`storage/${o.bucket_id}/${o.name}`] = sha(buf); n++
    }
    manifest.storage.files_downloaded = n
  }
  for (const f of ['ddl.sql', 'catalogue.json', 'storage_objects.json']) manifest.files[f] = sha(fs.readFileSync(path.join(outDir, f)))
  manifest.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1))
  const rowsTotal = Object.values(manifest.tables).reduce((a, t) => a + t.rows, 0)
  console.log(`export complete: ${tables.length} tables, ${rowsTotal} rows, ${objs.length} storage objects listed (${manifest.storage.files_downloaded} downloaded), server ${version}\nfolder: ${outDir}\nKEEP THIS FOLDER PRIVATE (personal and financial data).`)
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })

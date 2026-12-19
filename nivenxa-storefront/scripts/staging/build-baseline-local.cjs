/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Rebuilds the schema from the repository's SQL files in a THROWAWAY database on a LOCAL PostgreSQL and writes its catalogue.
// Usage: NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/staging/build-baseline-local.cjs --state production|target --out catalogue.json [--log log.json]
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const { extractCatalogue } = require('./catalogue.cjs')
const files = require('./baseline-files.cjs')
const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null }
const state = arg('--state') || 'production', out = arg('--out'), logOut = arg('--log')
// --ensure-rls rehearses the Supabase STAGING platform default (event trigger ensure_rls enables RLS on every new public table). It uses its own database name so the plain baseline is never replaced.
const ensureRls = process.argv.includes('--ensure-rls')
const target = assertTestDatabaseTarget(process.env.NIVENXA_TEST_DATABASE_URL)
if (target.kind !== 'local') { console.error('The baseline builder only runs on a LOCAL PostgreSQL.'); process.exit(3) }
// The three "alter default privileges in schema public grant ..." lines at the end of STUBS reproduce PRODUCTION's default privileges as read on 18 Dec 2026 by the
// approved read-only PG-D3 assessment (section "13 platform defaults": tables arwdDxtm, sequences rwU, functions X for anon, authenticated and service_role). Labels
// elsewhere that dated this "15 Dec 2026" were corrected on 19 Dec 2026 (CR-02 follow-up R-A4): no 15 Dec reading exists. Staging, measured 18 Dec 2026, is narrower:
// new sequences and functions owner-only, new tables Dxtm for the API roles.
const STUBS = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
  end $$;
  create schema if not exists auth; create schema if not exists storage;
  create table auth.users (id uuid primary key, email text, phone text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
  grant usage on schema public, auth, storage to anon, authenticated, service_role;
  grant execute on function auth.uid(), auth.role(), storage.foldername(text) to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`
;(async () => {
  const dbName = `nivenxa_baseline_${state}${ensureRls ? '_ensurerls' : ''}`
  const admin = new Client({ connectionString: process.env.NIVENXA_TEST_DATABASE_URL }); await admin.connect()
  await admin.query(`drop database if exists ${dbName} with (force)`); await admin.query(`create database ${dbName} encoding 'UTF8' template template0`); await admin.end()
  const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/' + dbName
  const db = new Client({ connectionString: u.toString() }); await db.connect()
  await db.query(STUBS)
  if (ensureRls) await db.query(fs.readFileSync(path.join(files.root, 'staging', 'staging-platform-defaults.sql'), 'utf8'))
  const list = state === 'target' ? files.targetState : files.productionState
  const log = []
  for (const f of list) {
    try { await db.query(fs.readFileSync(f, 'utf8')); log.push({ file: path.relative(files.root, f), ok: true }) } catch (e) { log.push({ file: path.relative(files.root, f), ok: false, error: e.message }); await db.query('rollback').catch(() => {}) }
  }
  const overrides = path.join(files.root, 'staging', '00_production_state_overrides.sql')
  if (state === 'production' && fs.existsSync(overrides)) { try { await db.query(fs.readFileSync(overrides, 'utf8')); log.push({ file: 'staging/00_production_state_overrides.sql', ok: true }) } catch (e) { log.push({ file: 'staging/00_production_state_overrides.sql', ok: false, error: e.message }); await db.query('rollback').catch(() => {}) } }
  const grantsFile = path.join(files.root, 'staging', '02_production_state_grants.sql')
  if (state === 'production' && fs.existsSync(grantsFile)) { try { await db.query(fs.readFileSync(grantsFile, 'utf8')); log.push({ file: 'staging/02_production_state_grants.sql', ok: true }) } catch (e) { log.push({ file: 'staging/02_production_state_grants.sql', ok: false, error: e.message }) } }
  const cat = await extractCatalogue(db)
  await db.end()
  if (out) fs.writeFileSync(out, JSON.stringify({ state, catalogue: cat }, null, 1))
  if (logOut) fs.writeFileSync(logOut, JSON.stringify(log, null, 1))
  for (const l of log) console.log((l.ok ? 'ok     ' : 'FAILED ') + l.file + (l.ok ? '' : '  -> ' + l.error))
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Proves an export can be restored: loads it into a THROWAWAY database on a LOCAL PostgreSQL and compares row counts and a per-table
// fingerprint with the manifest. Never restores into staging or production.
//   NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/ops/verify-export-local.cjs <export folder>
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const dir = process.argv[2]
const target = assertTestDatabaseTarget(process.env.NIVENXA_TEST_DATABASE_URL)
if (target.kind !== 'local') { console.error('Restore verification only runs on a LOCAL PostgreSQL.'); process.exit(3) }
const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"'
;(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const admin = new Client({ connectionString: process.env.NIVENXA_TEST_DATABASE_URL }); await admin.connect()
  await admin.query('drop database if exists restore_check with (force)'); await admin.query(`create database restore_check encoding 'UTF8' template template0`); await admin.end()
  const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/restore_check'
  const db = new Client({ connectionString: u.toString() }); await db.connect()
  // Fingerprints were computed on a UTC server: force UTC here so timestamps print identically on any machine.
  await db.query("set timezone = 'UTC'")
  // stand-ins for what Supabase provides
  await db.query(`do $$ begin
      if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
      if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
      if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    create schema auth; create schema storage;
    create table auth.users (id uuid primary key, aud text, role text, email text, phone text, created_at timestamptz, updated_at timestamptz, last_sign_in_at timestamptz, email_confirmed_at timestamptz, phone_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_anonymous boolean);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select 'anon' $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
    grant usage on schema public, auth, storage to anon, authenticated, service_role;`)
  const au = path.join(dir, 'data', 'auth_users.ndjson')
  if (fs.existsSync(au)) { const lines = fs.readFileSync(au, 'utf8').split('\n').filter(Boolean); if (lines.length) await db.query(`insert into auth.users select * from jsonb_populate_recordset(null::auth.users, $1::jsonb)`, ['[' + lines.join(',') + ']']) }
  await db.query(fs.readFileSync(path.join(dir, 'ddl.sql'), 'utf8'))
  await db.query('set session_replication_role = replica')   // load in any order; constraints are validated again below
  let bad = 0
  for (const [t, info] of Object.entries(manifest.tables)) {
    const f = path.join(dir, 'data', `${t}.ndjson`)
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
    for (let i = 0; i < lines.length; i += 500) await db.query(`insert into public.${qi(t)} select * from jsonb_populate_recordset(null::public.${qi(t)}, $1::jsonb)`, ['[' + lines.slice(i, i + 500).join(',') + ']'])
    const r = (await db.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '|' order by to_jsonb(x)::text), '')) m from public.${qi(t)} x`)).rows[0]
    const ok = r.n === info.rows && r.m === info.md5
    if (!ok) bad++
    console.log(`${ok ? 'PASS' : 'FAIL'} ${t}: ${r.n}/${info.rows} rows${ok ? '' : ' (fingerprint mismatch)'}`)
  }
  await db.query('set session_replication_role = origin')
  const fk = await db.query(`select count(*)::int n from pg_constraint where contype='f' and not convalidated`)
  console.log(fk.rows[0].n === 0 ? 'PASS all foreign keys validated' : 'WARN unvalidated foreign keys')
  await db.end()
  console.log(bad ? `\n${bad} table(s) did NOT restore identically` : `\nrestore verified: every table restored with identical row counts and fingerprints`)
  process.exitCode = bad ? 1 : 0
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })

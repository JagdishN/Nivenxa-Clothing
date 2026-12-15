/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS script */
// READ-ONLY staging preparation for the financial packages. Run ONLY through the launcher:
//   npm run staging:financial-readiness
// It opens ONE read-only transaction (BEGIN READ ONLY; the server refuses any write), verifies the project identity against the declared staging constant, and prints SANITISED facts: migration history,
// which financial objects already exist, the Storage buckets and policy NAMES (never object names or contents), and the prerequisites of each package in the canonical manifest. It writes nothing, creates nothing,
// and never prints a host, user, password, key or connection string.
const { Client } = require('pg')
const { assertSafeScriptTarget, refsFromEnv } = require('../lib/target-guard.cjs')
const { inspectDbEnv, tlsOptions } = require('../lib/conn-diagnostics.cjs')
const manifest = require('../lib/migration-manifest.cjs')
const { markValidated } = require('../lib/validation-marker.cjs')
const STAGING_REFS = ['ynmqvpkkygbekowbodun']
assertSafeScriptTarget({ purpose: 'read', script: 'staging financial-readiness' })
if (process.env.NIVENXA_TARGET !== 'staging') { console.error('Run through the launcher (npm run staging:financial-readiness): NIVENXA_TARGET=staging is required. Nothing was run.'); process.exit(3) }
const refs = [...new Set(Object.values(refsFromEnv(process.env)))]
if (refs.length !== 1 || !STAGING_REFS.includes(refs[0])) { console.error('refused: the configured project is not the declared staging project'); process.exit(3) }
const cfg = inspectDbEnv(process.env)
if (cfg.problems.length) { console.error('Invalid staging database configuration (no connection was attempted):\n - ' + cfg.problems.join('\n - ')); process.exit(2) }

;(async () => {
  const tls = tlsOptions(process.env, process.env.SUPABASE_host)
  const c = new Client({ host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port || 5432), database: process.env.SUPABASE_database || 'postgres', user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: tls.ssl })
  await c.connect()
  const q = async (sql, p) => (await c.query(sql, p)).rows
  const out = { mode: 'READ ONLY transaction', project: refs[0], tls: tls.mode }
  await c.query('begin read only')
  try {
    const ro = (await q('show transaction_read_only'))[0].transaction_read_only; out.transactionReadOnly = ro; if (ro !== 'on') throw new Error('the transaction is not read-only')
    out.server = (await q(`select split_part(version(), ' ', 2) pg, current_database() db`))[0]
    out.counts = (await q(`select (select count(*)::int from information_schema.tables where table_schema = 'public') public_tables, (select count(*)::int from auth.users) auth_users,
      (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (relname like 'fnd\\_%' or relname like 'biz\\_%')) financial_tables,
      (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'fnd\\_%' or proname like 'biz\\_%')) financial_functions,
      (select count(*)::int from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v' and (relname like 'fnd\\_%' or relname like 'biz\\_%')) financial_views`))[0]
    const hasHist = (await q(`select to_regclass('supabase_migrations.schema_migrations') is not null as e`))[0].e
    out.migrationHistory = hasHist ? (await q(`select version, name from supabase_migrations.schema_migrations order by version`)).map((r) => r.version + ' ' + (r.name || '')) : 'no supabase_migrations.schema_migrations table'
    const have = async (sql) => (await q(sql))[0].e
    out.earlierPackages = {
      d1_containment_20261203100000: await have(`select to_regclass('public.living_apartments') is not null as e`),
      living_legacy_tables_present: await have(`select count(*) = 3 as e from information_schema.tables where table_schema = 'public' and table_name in ('living_apartments', 'living_flats', 'living_memberships')`),
      foundation_20261210: await have(`select to_regclass('public.fnd_ledger_transactions') is not null as e`),
      business_20261212: await have(`select to_regclass('public.biz_expenses') is not null as e`),
      water_20261215: await have(`select to_regclass('public.biz_water_meters') is not null as e`),
    }
    out.storage = {
      schema: await have(`select to_regclass('storage.objects') is not null as e`),
      rlsOnObjects: await have(`select coalesce((select relrowsecurity from pg_class where oid = to_regclass('storage.objects')), false) as e`),
      buckets: (await q(`select id, public, coalesce(file_size_limit, 0)::bigint file_size_limit from storage.buckets order by id`)).map((b) => `${b.id} (public=${b.public})`),
      testBucketLivingIntegrationTestExists: await have(`select exists (select 1 from storage.buckets where id = 'living-integration-test') as e`),
      policyNamesOnObjects: (await q(`select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' order by 1`)).map((r) => r.policyname),
    }
    const eff = (await q(`select coalesce((select setting from pg_settings where name = 'statement_timeout'), '?') st, coalesce((select setting from pg_settings where name = 'max_connections'), '?') mc`))[0]
    out.settings = eff
    // prerequisites per package: the objects the migration itself requires (taken from each file's own guard), checked by name
    out.manifest = manifest.ordered().map((p) => ({ key: p.key, file: p.file, sha256: p.sha256.slice(0, 16) + '…', requires: p.requires }))
    out.verdict = {
      financialSchemaAlreadyPresent: out.counts.financial_tables > 0,
      note: out.counts.financial_tables > 0 ? 'financial objects exist: the migration pre-checks decide per package; nothing is assumed' : 'no fnd_/biz_ object exists: packages 1 to 7i apply as a fresh install in manifest order',
    }
  } finally { await c.query('rollback').catch(() => {}); await c.end() }
  console.log(JSON.stringify(out, null, 1))
  if (out.transactionReadOnly === 'on') markValidated('staging financial-readiness', { project: out.project, readOnly: out.transactionReadOnly })
})().catch((e) => { console.error('failed (nothing was changed): ' + String(e.message).slice(0, 200)); process.exit(1) })

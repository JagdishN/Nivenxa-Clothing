/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS script */
// READ-ONLY staging assessment for the Living release (document 17). Run ONLY through the launcher:
//   node scripts/ops/with-env.cjs .env.staging.local --purpose read --require-validation -- node scripts/staging/living-assessment.cjs --out <file.json>
// One READ ONLY transaction (the server refuses any write), always rolled back. Catalogue reads and row COUNTS only: no row contents, no personal data,
// no application function is called. Prints and writes no host, user, password, key or connection string.
const fs = require('fs')
const { Client } = require('pg')
const { assertSafeScriptTarget, refsFromEnv } = require('../lib/target-guard.cjs')
const { inspectDbEnv, tlsOptions } = require('../lib/conn-diagnostics.cjs')
const { markValidated } = require('../lib/validation-marker.cjs')
const STAGING_REFS = ['ynmqvpkkygbekowbodun']
assertSafeScriptTarget({ purpose: 'read', script: 'staging living-assessment' })
if (process.env.NIVENXA_TARGET !== 'staging') { console.error('Run through the staging launcher: NIVENXA_TARGET=staging is required. Nothing was run.'); process.exit(3) }
const refs = [...new Set(Object.values(refsFromEnv(process.env)))]
if (refs.length !== 1 || !STAGING_REFS.includes(refs[0])) { console.error('refused: the configured project is not the declared staging project'); process.exit(3) }
const cfg = inspectDbEnv(process.env)
if (cfg.problems.length) { console.error('Invalid staging database configuration (no connection was attempted):\n - ' + cfg.problems.join('\n - ')); process.exit(2) }
const oi = process.argv.indexOf('--out'); const OUT = oi > -1 ? process.argv[oi + 1] : null
if (!OUT) { console.error('--out <file.json> is required. Nothing was run.'); process.exit(2) }

const LIVING = `c.relname ~ '^(biz|fnd|living)_'`
;(async () => {
  const tls = tlsOptions(process.env, process.env.SUPABASE_host)
  const c = new Client({ host: process.env.SUPABASE_host, port: Number(process.env.SUPABASE_port || 5432), database: process.env.SUPABASE_database || 'postgres', user: process.env.SUPABASE_user, password: process.env.SUPABASE_DB_PASSWORD, ssl: tls.ssl, application_name: 'nivenxa-living-assessment-readonly' })
  await c.connect()
  const out = { generatedUtc: new Date().toISOString(), project: refs[0], tls: tls.mode, errors: {} }
  await c.query('begin read only')
  // Each read runs under a savepoint, so one unreadable catalogue (permissions) is recorded and the rest still runs. Savepoints are allowed in a read-only transaction.
  const q = async (key, sql, params) => { await c.query('savepoint s'); try { const r = (await c.query(sql, params)).rows; await c.query('release savepoint s'); return r } catch (e) { await c.query('rollback to savepoint s'); out.errors[key] = e.code + ' ' + e.message.slice(0, 160); return null } }
  try {
    const ro = (await c.query('show transaction_read_only')).rows[0].transaction_read_only
    if (ro !== 'on') throw new Error('the transaction is not read-only')
    await c.query(`set local statement_timeout = '60s'`)
    out.transactionReadOnly = ro
    out.server = (await q('server', `select split_part(version(), ' ', 2) pg, current_database() db, current_setting('TimeZone') tz, current_setting('server_version_num') num`))?.[0]
    out.schemas = (await q('schemas', `select nspname from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema' order by 1`))?.map((r) => r.nspname)
    out.extensions = await q('extensions', `select e.extname name, e.extversion version, n.nspname schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace order by 1`)
    out.extensionsAvailable = await q('extensionsAvailable', `select name, default_version from pg_available_extensions where name in ('btree_gist','pgcrypto','uuid-ossp','pg_trgm') order by 1`)
    // Migration records: Supabase's own table and the runner's protected table.
    out.supabaseMigrations = await q('supabaseMigrations', `select version, name from supabase_migrations.schema_migrations order by version`)
    out.runnerHistory = await q('runnerHistory', `select file_name, left(sha256, 16) sha16, status, target, approval_ref, started_at::text, finished_at::text from nivenxa_ops.migration_history order by started_at`)
    out.runnerHistoryProtection = await q('runnerHistoryProtection', `select c.relrowsecurity rls, (select string_agg(t.tgname, ',') from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal) triggers,
        has_table_privilege('anon', c.oid, 'select') anon_select, has_table_privilege('authenticated', c.oid, 'select') auth_select from pg_class c where c.oid = 'nivenxa_ops.migration_history'::regclass`)
    // Every public table (not only Living): RLS, policies, client grants, estimated size class.
    out.publicTables = await q('publicTables', `select c.relname n, c.relrowsecurity rls, c.relforcerowsecurity force, (select count(*) from pg_policy p where p.polrelid = c.oid)::int pol,
        coalesce((select string_agg(distinct g.grantee || ':' || g.privilege_type, ' ' order by g.grantee || ':' || g.privilege_type) from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee in ('anon','authenticated')), '') grants,
        pg_get_userbyid(c.relowner) owner
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') order by 1`)
    out.views = await q('views', `select c.relname n, coalesce(array_to_string(c.reloptions, ' '), '') opts,
        coalesce((select string_agg(distinct g.grantee || ':' || g.privilege_type, ' ') from information_schema.role_table_grants g where g.table_schema = 'public' and g.table_name = c.relname and g.grantee in ('anon','authenticated')), '') grants
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('v','m') order by 1`)
    out.functions = await q('functions', `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' n, p.prosecdef secdef, coalesce(array_to_string(p.proconfig, ' '), '') cfg, p.provolatile vol,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, md5(replace(p.prosrc, chr(13), '')) body_md5, pg_get_userbyid(p.proowner) owner
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`)
    out.triggers = await q('triggers', `select c.relname tbl, t.tgname n, p.proname fn, t.tgenabled enabled from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and n.nspname = 'public' order by 1, 2`)
    out.indexes = await q('indexes', `select c.relname tbl, i.relname n from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class c on c.oid = x.indrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' order by 1, 2`)
    // Living policies in full (the text of each condition), for the legacy-permission review.
    out.livingPolicies = await q('livingPolicies', `select c.relname tbl, p.polname n, case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end cmd, p.polpermissive permissive,
        coalesce((select string_agg(r.rolname, ',') from pg_roles r where r.oid = any(p.polroles)), 'public') roles, pg_get_expr(p.polqual, p.polrelid) using_expr, pg_get_expr(p.polwithcheck, p.polrelid) check_expr
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and ${LIVING} order by 1, 2`)
    out.columnGrants = await q('columnGrants', `select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' and grantee in ('anon','authenticated') and table_name ~ '^(biz|fnd|living)_' and (table_name, grantee, privilege_type) not in (select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public') order by 1,2,3`)
    out.defaultPrivileges = await q('defaultPrivileges', `select pg_get_userbyid(d.defaclrole) owner, coalesce(n.nspname, '(all)') schema, d.defaclobjtype type, d.defaclacl::text acl from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace order by 1, 2, 3`)
    out.eventTriggers = await q('eventTriggers', `select evtname, evtevent, evtenabled, p.proname fn from pg_event_trigger e join pg_proc p on p.oid = e.evtfoid order by 1`)
    // Living records: counts only.
    const lt = (out.publicTables || []).filter((t) => /^living_/.test(t.n)).map((t) => t.n)
    out.livingRowCounts = {}
    for (const t of lt) { const r = await q('count:' + t, `select count(*)::int n from public.${'"' + t.replace(/"/g, '') + '"'}`); out.livingRowCounts[t] = r ? r[0].n : null }
    // Authentication (database side only; provider settings, redirect URLs, rate limits and e-mail templates live in the dashboard, not the database).
    out.auth = {
      users: (await q('authUsers', `select count(*)::int total, count(*) filter (where email_confirmed_at is not null)::int confirmed, count(*) filter (where last_sign_in_at > now() - interval '30 days')::int signed_in_30d, count(*) filter (where is_anonymous)::int anonymous from auth.users`))?.[0],
      providers: await q('authProviders', `select provider, count(*)::int n from auth.identities group by 1 order by 1`),
      mfaFactors: (await q('authMfa', `select count(*)::int n from auth.mfa_factors`))?.[0],
    }
    out.storage = {
      buckets: await q('buckets', `select id, public, file_size_limit, allowed_mime_types from storage.buckets order by 1`),
      objectCounts: await q('objectCounts', `select bucket_id, count(*)::int n from storage.objects group by 1 order by 1`),
      policies: await q('storagePolicies', `select tablename tbl, policyname n, cmd, roles::text roles, qual, with_check from pg_policies where schemaname = 'storage' order by 1, 2`),
      rlsOnObjects: (await q('storageRls', `select relrowsecurity rls from pg_class where oid = 'storage.objects'::regclass`))?.[0]?.rls,
    }
    out.roles = await q('roles', `select rolname, rolbypassrls bypassrls, rolsuper super from pg_roles where rolname in ('anon','authenticated','service_role','postgres','authenticator') order by 1`)
    out.settings = await q('settings', `select name, setting from pg_settings where name in ('statement_timeout','max_connections','default_transaction_isolation','idle_in_transaction_session_timeout') order by 1`)
  } finally {
    await c.query('rollback')
    await c.end()
  }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1))
  const n = (a) => (a ? a.length : 'unreadable')
  console.log(JSON.stringify({ project: out.project, readOnly: out.transactionReadOnly, pg: out.server && out.server.pg, publicTables: n(out.publicTables), views: n(out.views), functions: n(out.functions), triggers: n(out.triggers), indexes: n(out.indexes), runnerHistory: n(out.runnerHistory), errors: Object.keys(out.errors) }))
  markValidated('staging living-assessment', { project: out.project, readOnly: out.transactionReadOnly })
})().catch((e) => { console.error('ERR', e.code || '', e.message.slice(0, 200)); process.exit(1) })

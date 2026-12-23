// Object inventory of the public schema, used to prove that a restored backup has EVERY database object of the source with the same definition
// and the same privileges (R43). export-database.cjs writes it next to a backup (inventory.json); restore-rehearsal.cjs and verify-export-local.cjs
// compute it again on the restored copy and compare entry by entry. Structure and privileges only: no row data, no secrets.
//
// Determinism: every entry is a plain string, every category is sorted with a byte-wise (collation "C") comparison, and definitions are read with
// search_path = public so that names print the same on any server. Long definitions are reduced to an md5 of their text.

const CATEGORIES = ['extensions', 'tables', 'columns', 'sequences', 'constraints', 'indexes', 'views', 'functions', 'triggers', 'policies', 'privileges', 'default_privileges', 'ops', 'owners', 'schema_privileges']
// Categories added after the first v2 exports. A backup whose inventory.json lacks one is reported "not recorded" for it (never "identical"): the
// backup cannot prove that category, and the restore tools print that limitation instead of passing it silently (R64 audit, 18 Dec 2026).
const ADDED = { owners: '2026-12-18', schema_privileges: '2026-12-18' }
// Supabase-MANAGED objects (R64 audit). Recorded in every export (platform.json) and compared only against a full Supabase stack (R52), never against
// the local stand-ins: role memberships among the API roles and the platform roles (authenticator, postgres, supabase_*), and the owners of the auth and
// storage schemas. A local restore prints them as "classified: platform-managed", not as passed.
const PLATFORM_Q = {
  role_memberships: `select pg_get_userbyid(m.roleid) || ' member=' || pg_get_userbyid(m.member) || ' admin=' || m.admin_option as s from pg_auth_members m
                      where pg_get_userbyid(m.roleid) in ('anon','authenticated','service_role','authenticator') or pg_get_userbyid(m.member) in ('anon','authenticated','service_role','authenticator')`,
  schema_owners: `select nspname || ' owner=' || pg_get_userbyid(nspowner) as s from pg_namespace where nspname in ('public', 'auth', 'storage', 'nivenxa_ops', 'extensions')`,
  api_role_attributes: `select rolname || ' login=' || rolcanlogin || ' bypassrls=' || rolbypassrls || ' inherit=' || rolinherit as s from pg_roles where rolname in ('anon','authenticated','service_role','authenticator')`,
}
// Roles whose privileges are compared. PUBLIC is written as "PUBLIC". Other platform roles are not recreated by a restore and are not compared.
const ROLES = ['anon', 'authenticated', 'service_role']

// Extensions the public schema actually needs: those in the public schema, plus any whose member objects (types, operator classes, functions)
// a public table, index, constraint, column default or function depends on. Platform-only extensions (pg_stat_statements, vault...) are not needed.
const REQUIRED_EXTENSIONS_SQL = `
  with pub as (select oid from pg_namespace where nspname = 'public'),
  deps as (
    select d.refclassid, d.refobjid from pg_depend d
     where (d.classid = 'pg_class'::regclass and d.objid in (select oid from pg_class where relnamespace = (select oid from pub)))
        or (d.classid = 'pg_proc'::regclass and d.objid in (select oid from pg_proc where pronamespace = (select oid from pub)))
        or (d.classid = 'pg_constraint'::regclass and d.objid in (select oid from pg_constraint where connamespace = (select oid from pub)))
        or (d.classid = 'pg_attrdef'::regclass and d.objid in (select a.oid from pg_attrdef a join pg_class c on c.oid = a.adrelid where c.relnamespace = (select oid from pub))))
  select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname <> 'plpgsql'
     and (n.nspname = 'public'
          or exists (select 1 from deps join pg_depend m on m.classid = deps.refclassid and m.objid = deps.refobjid and m.deptype = 'e' and m.refobjid = e.oid))
   order by 1`

const Q = {
  extensions: `select extname || ' schema=' || nspname as s from (${REQUIRED_EXTENSIONS_SQL}) x`,
  tables: `select c.relname || ' rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity as s from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'`,
  columns: `select c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' notnull=' || a.attnotnull || ' identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
              || ' generated=' || coalesce(nullif(a.attgenerated::text, ''), '-') || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-') as s
              from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
             where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and a.attnum > 0 and not a.attisdropped`,
  // definition of each sequence, and its position (so a restored copy hands out the next value the source would have)
  sequences: `select s.sequencename || ' type=' || s.data_type || ' start=' || s.start_value || ' inc=' || s.increment_by || ' min=' || s.min_value || ' max=' || s.max_value
                || ' cache=' || s.cache_size || ' cycle=' || s.cycle || ' last=' || coalesce(s.last_value::text, 'unset') as s from pg_sequences s where s.schemaname = 'public'`,
  constraints: `select c.relname || '.' || con.conname || ' validated=' || con.convalidated || ' ' || pg_get_constraintdef(con.oid) as s from pg_constraint con join pg_class c on c.oid = con.conrelid
                 where c.relnamespace = 'public'::regnamespace`,
  indexes: `select indexname || ' ' || indexdef as s from pg_indexes where schemaname = 'public'`,
  // full definition text (not an md5), so a definition PostgreSQL merely reprints can be told apart from a changed one (see compareInventories)
  views: `select c.relname || ' options=' || coalesce(array_to_string(c.reloptions, ','), '-') || ' ' || pg_get_viewdef(c.oid, true) as s
            from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')`,
  functions: `select p.oid::regprocedure::text || ' md5=' || md5(pg_get_functiondef(p.oid)) as s from pg_proc p
               where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
  triggers: `select c.relname || '.' || t.tgname || ' enabled=' || t.tgenabled::text || ' ' || pg_get_triggerdef(t.oid) as s from pg_trigger t join pg_class c on c.oid = t.tgrelid
              where c.relnamespace = 'public'::regnamespace and not t.tgisinternal`,
  policies: `select tablename || '.' || policyname || ' ' || permissive || ' ' || cmd || ' to ' || roles::text || ' using ' || coalesce(qual, '-') || ' check ' || coalesce(with_check, '-') as s
              from pg_policies where schemaname = 'public'`,
  // effective privileges of the API roles (however granted), and privileges granted to PUBLIC itself, on every table, view, sequence and function
  privileges: `
    with r as (select unnest(array['anon','authenticated','service_role']) rol),
    rel as (select c.oid, c.relname, c.relkind, c.relacl, c.relowner from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','S')),
    fn as (select p.oid, p.oid::regprocedure::text sig, p.proacl, p.proowner from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'))
    select 'table ' || rel.relname || ' ' || r.rol || ' ' || coalesce((select string_agg(pv, ',' order by pv) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) pv
             where has_table_privilege(r.rol, rel.oid, pv)), '-') as s from rel, r where rel.relkind <> 'S'
    union all
    select 'sequence ' || rel.relname || ' ' || r.rol || ' ' || coalesce((select string_agg(pv, ',' order by pv) from unnest(array['USAGE','SELECT','UPDATE']) pv
             where has_sequence_privilege(r.rol, rel.oid, pv)), '-') from rel, r where rel.relkind = 'S'
    union all
    select 'function ' || fn.sig || ' ' || r.rol || ' ' || case when has_function_privilege(r.rol, fn.oid, 'EXECUTE') then 'EXECUTE' else '-' end from fn, r
    union all
    select 'relation ' || rel.relname || ' PUBLIC ' || coalesce((select string_agg(a.privilege_type, ',' order by a.privilege_type) from aclexplode(coalesce(rel.relacl, acldefault(case when rel.relkind = 'S' then 's' else 'r' end::"char", rel.relowner))) a where a.grantee = 0), '-') from rel
    union all
    select 'function ' || fn.sig || ' PUBLIC ' || coalesce((select string_agg(a.privilege_type, ',' order by a.privilege_type) from aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) a where a.grantee = 0), '-') from fn
    union all
    -- column-level grants (18 Dec 2026): a restore that loses them must not compare as identical
    select 'column ' || rel.relname || '.' || a.attname || ' ' || case when ag.grantee = 0 then 'PUBLIC' else pg_get_userbyid(ag.grantee) end || ' ' || string_agg(ag.privilege_type, ',' order by ag.privilege_type)
      from pg_attribute a join rel on rel.oid = a.attrelid cross join lateral aclexplode(a.attacl) ag
     where rel.relkind <> 'S' and a.attnum > 0 and not a.attisdropped and a.attacl is not null and (ag.grantee = 0 or pg_get_userbyid(ag.grantee) in ('anon', 'authenticated', 'service_role'))
     group by rel.relname, a.attname, ag.grantee`,
  // the migration runner's schema nivenxa_ops: every object with its owner and its EXACT access list (owner's own entry excluded)
  ops: `
    with s as (select oid, nspowner, nspacl from pg_namespace where nspname = 'nivenxa_ops')
    select 'schema owner=' || pg_get_userbyid(s.nspowner) || ' acl=' || coalesce((select string_agg(x, ',' order by x) from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end || ':' || a.privilege_type x
             from aclexplode(coalesce(s.nspacl, acldefault('n', s.nspowner))) a where a.grantee <> s.nspowner) q), '-') as s from s
    union all
    select 'table ' || c.relname || ' owner=' || pg_get_userbyid(c.relowner) || ' rls=' || c.relrowsecurity || ' force=' || c.relforcerowsecurity || ' acl=' || coalesce((select string_agg(x, ',' order by x) from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end || ':' || a.privilege_type x
             from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where a.grantee <> c.relowner) q), '-') from pg_class c join s on c.relnamespace = s.oid where c.relkind = 'r'
    union all
    select 'column ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' notnull=' || a.attnotnull || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
      from pg_attribute a join pg_class c on c.oid = a.attrelid join s on c.relnamespace = s.oid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
    union all
    select 'constraint ' || c.relname || '.' || con.conname || ' ' || pg_get_constraintdef(con.oid) from pg_constraint con join pg_class c on c.oid = con.conrelid join s on c.relnamespace = s.oid
    union all
    select 'index ' || indexname || ' ' || indexdef from pg_indexes where schemaname = 'nivenxa_ops'
    union all
    select 'function ' || p.oid::regprocedure::text || ' md5=' || md5(pg_get_functiondef(p.oid)) || ' owner=' || pg_get_userbyid(p.proowner) || ' acl=' || coalesce((select string_agg(x, ',' order by x) from (select case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end || ':' || a.privilege_type x
             from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner) q), '-') from pg_proc p join s on p.pronamespace = s.oid
    union all
    select 'trigger ' || c.relname || '.' || t.tgname || ' enabled=' || t.tgenabled::text || ' ' || pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid = t.tgrelid join s on c.relnamespace = s.oid where not t.tgisinternal
    union all
    select 'policy ' || tablename || '.' || policyname || ' ' || cmd || ' to ' || roles::text || ' using ' || coalesce(qual, '-') || ' check ' || coalesce(with_check, '-') from pg_policies where schemaname = 'nivenxa_ops'`,
  // owner of every public table, view, sequence and function (a view without security_invoker reads with its OWNER's rights; a security-definer
  // function runs as its owner), with the security mode written out even though the function md5 also covers it (R64 audit, 18 Dec 2026)
  owners: `select case c.relkind when 'r' then 'table ' when 'v' then 'view ' when 'm' then 'matview ' else 'sequence ' end || c.relname || ' owner=' || pg_get_userbyid(c.relowner) as s
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','S')
           union all
           select 'function ' || p.oid::regprocedure::text || ' owner=' || pg_get_userbyid(p.proowner) || ' security=' || case when p.prosecdef then 'definer' else 'invoker' end
                  || ' config=' || coalesce(array_to_string(p.proconfig, ';'), '-') from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
  // default privileges of the role that owns the application objects (postgres), for objects it creates later (e.g. the next migration)
  default_privileges: `select 'for ' || pg_get_userbyid(d.defaclrole) || ' in ' || coalesce(n.nspname, '(all schemas)') || ' on ' || d.defaclobjtype::text || ' to '
                         || case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end || ' ' || a.privilege_type as s
                         from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace cross join lateral aclexplode(d.defaclacl) a
                        where pg_get_userbyid(d.defaclrole) = 'postgres' and (d.defaclnamespace = 0 or n.nspname = 'public')
                          and a.grantee <> d.defaclrole and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon','authenticated','service_role'))`,
  // CR-01 (18 Dec 2026): privileges on the public schema itself. PUBLIC from the ACL; the API roles effectively (however granted), as for objects.
  schema_privileges: `select 'schema public PUBLIC ' || coalesce((select string_agg(a.privilege_type, ',' order by a.privilege_type) from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
                         where n.nspname = 'public' and a.grantee = 0), '-') as s
                      union all
                      select 'schema public ' || r.rol || ' ' || coalesce((select string_agg(pv, ',' order by pv) from unnest(array['CREATE','USAGE']) pv where has_schema_privilege(r.rol, 'public', pv)), '-')
                        from unnest(array['anon','authenticated','service_role']) r(rol)`,
}

// CR-01 (18 Dec 2026). A restore target can come with PERMISSIVE default privileges: a new Supabase project grants ALL on every new table, sequence and
// function in public to anon, authenticated and service_role (for objects postgres creates). Plain PostgreSQL has none of that, so restores onto it never
// showed the problem. Before any object is created, the owner's default privileges are brought back to PostgreSQL's BUILT-IN state (no entry at all:
// PUBLIC executes functions and uses types, nothing else), globally and in public. The backup's own statements then add exactly the source's defaults.
// Run as the object owner (postgres) or a member of it. Statements only revoke, or re-grant the two built-in PUBLIC defaults.
const API_AND_PUBLIC = 'public, anon, authenticated, service_role'
const RESET_DEFAULT_PRIVILEGES = [
  ...['tables', 'sequences', 'functions', 'types'].map((o) => `alter default privileges for role postgres in schema public revoke all on ${o} from ${API_AND_PUBLIC}`),
  ...['tables', 'sequences', 'functions', 'types', 'schemas'].map((o) => `alter default privileges for role postgres revoke all on ${o} from ${API_AND_PUBLIC}`),
  'alter default privileges for role postgres grant execute on functions to public',   // built-in default
  'alter default privileges for role postgres grant usage on types to public',          // built-in default
]

const byteSort = (arr) => arr.slice().sort((a, b) => (Buffer.compare(Buffer.from(a), Buffer.from(b))))

async function inventory(client) {
  await client.query('set search_path = public')
  const out = {}
  for (const k of CATEGORIES) out[k] = byteSort((await client.query(Q[k])).rows.map((r) => r.s))
  return out
}

// The Supabase-managed record (platform.json). Not part of inventory(): see PLATFORM_Q.
async function platformInventory(client) {
  const out = {}
  for (const k of Object.keys(PLATFORM_Q)) out[k] = byteSort((await client.query(PLATFORM_Q[k])).rows.map((r) => r.s))
  return out
}

// PostgreSQL stores views, CHECK constraints and trigger conditions as parse trees and PRINTS them back. A tree created by a migration can print
// differently from the same tree after one dump and restore (pg_dump has the same effect): redundant parentheses ((a AND b) AND c) -> (a AND b AND c),
// or automatic names written out (NULL::text -> NULL::text AS text). compareInventories only PAIRS such entries by object name; the restore tool then
// proves each pair with PostgreSQL itself (restore-core.cjs verifyReprints) and anything it cannot prove stays a failure.
const REPRINTABLE = ['constraints', 'views', 'triggers']
const keyOf = (entry) => entry.slice(0, entry.indexOf(' ') < 0 ? entry.length : entry.indexOf(' '))

// Compare two inventories. Returns { equal, categories: { name: { source, restored, missing, extra, pairs } } }. "pairs" are same-name entries of a
// reprintable category whose text differs: they count as differences until verifyReprints proves them. Lists are capped for printing.
function compareInventories(source, restored, cap = 20) {
  const categories = {}
  let equal = true
  for (const k of CATEGORIES) {
    if (!Object.prototype.hasOwnProperty.call(source, k)) { // an older backup: the category was not recorded, so it is NOT proven (and not hidden)
      categories[k] = { notRecorded: true, addedOn: ADDED[k] || null, source: 0, restored: (restored[k] || []).length, missing: [], extra: [], missingCount: 0, extraCount: 0, pairs: [], reprinted: [] }
      continue
    }
    const a = new Set(source[k] || []), b = new Set(restored[k] || [])
    const missing = [...a].filter((x) => !b.has(x)), extra = [...b].filter((x) => !a.has(x))
    const pairs = REPRINTABLE.includes(k) ? missing.map((m) => ({ key: keyOf(m), source: m, restored: extra.find((e) => keyOf(e) === keyOf(m)) })).filter((p) => p.restored) : []
    if (missing.length || extra.length) equal = false
    categories[k] = { source: a.size, restored: b.size, missing: missing.slice(0, cap), extra: extra.slice(0, cap), missingCount: missing.length, extraCount: extra.length, pairs, reprinted: [] }
  }
  const notRecorded = Object.keys(categories).filter((k) => categories[k].notRecorded)
  return { equal, complete: notRecorded.length === 0, notRecorded, categories }
}

// Table fingerprint. 'md5-jsonb-text-C' (export v2, 15 Dec 2026): rows ordered with byte-wise collation "C", so the same rows give the same hash on any
// server whatever its default collation. Backups made before v2 have no "fingerprint" field and used the database default collation for ordering.
const FINGERPRINT_METHOD = 'md5-jsonb-text-C'
function fingerprintSql(method, qualifiedTable) {
  const coll = method === FINGERPRINT_METHOD ? ' collate "C"' : ''
  return `select md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text${coll}), '')) m from ${qualifiedTable} t`
}

module.exports = { RESET_DEFAULT_PRIVILEGES, keyOf, CATEGORIES, ADDED, PLATFORM_Q, platformInventory, ROLES, REQUIRED_EXTENSIONS_SQL, inventory, compareInventories, FINGERPRINT_METHOD, fingerprintSql }

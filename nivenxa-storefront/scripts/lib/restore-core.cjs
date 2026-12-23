/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Shared restore steps for backups made by scripts/ops/export-database.cjs, used by scripts/ops/restore-rehearsal.cjs and
// scripts/ops/verify-export-local.cjs. LOCAL throwaway databases only (the callers enforce that with the target guard).
// Every step is automatic: a restore that needs a manual statement is a FAILED restore (R43, 15 Dec 2026).
const fs = require('fs'), path = require('path')
const { FINGERPRINT_METHOD, fingerprintSql, inventory, compareInventories, RESET_DEFAULT_PRIVILEGES } = require('./db-inventory.cjs')

const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"'

// Stand-ins for what Supabase provides outside the public schema. They are NOT a restore of Supabase Auth or Storage (see the documented limitations).
const PLATFORM_STUBS = `
 do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
 end $$;
 create schema if not exists auth; create schema if not exists storage;
 create table auth.users (id uuid primary key, aud varchar(255), role varchar(255), email varchar(255), phone text, created_at timestamptz, updated_at timestamptz, last_sign_in_at timestamptz,
   email_confirmed_at timestamptz, phone_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_anonymous boolean, deleted_at timestamptz, banned_until timestamptz);
 create table auth.identities (id uuid primary key, user_id uuid not null, provider text not null, provider_id text, created_at timestamptz, updated_at timestamptz, last_sign_in_at timestamptz);
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
 create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
 create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
 create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
 alter table storage.objects enable row level security;
 create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
 grant usage on schema public, auth, storage to anon, authenticated, service_role;
 grant execute on function auth.uid(), auth.role(), storage.foldername(text) to anon, authenticated, service_role;`

// Supabase's own column types of the auth.users columns the export carries (read from staging 15 Dec 2026). Views that read auth.users take their
// column types from it (e.g. email varchar(255)), so the stand-in must match or a restored view has a different column type.
// v2 backups record the source types (manifest.auth_users.types); checkAuthStubTypes compares them with this stand-in.
async function checkAuthStubTypes(c, manifest) {
  const src = manifest.auth_users && manifest.auth_users.types
  if (!src) return null
  const stub = Object.fromEntries((await c.query(`select attname, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = 'auth.users'::regclass and attnum > 0 and not attisdropped`)).rows.map((r) => [r.attname, r.t]))
  const differ = Object.entries(src).filter(([k, t]) => stub[k] !== t).map(([k, t]) => `${k}: source ${t}, stand-in ${stub[k] || 'missing'}`)
  return { checked: Object.keys(src).length, differ }
}

// The fingerprint method a backup used. Backups made before export v2 carry no "fingerprint" field.
const fingerprintMethodOf = (manifest) => manifest.fingerprint || 'md5-jsonb-text-default-collation'

// The DDL as single statements. v2 backups carry ddl-statements.json; for older backups the text is split on ";\n" and re-joined across $$ bodies.
function ddlStatements(dir) {
  const list = path.join(dir, 'ddl-statements.json')
  if (fs.existsSync(list)) return { source: 'ddl-statements.json', statements: JSON.parse(fs.readFileSync(list, 'utf8')) }
  const ddl = fs.readFileSync(path.join(dir, 'ddl.sql'), 'utf8')
  const parts = ddl.split(/;\s*\n/).map((s) => s.replace(/^(\s*--[^\n]*\n)+/g, '').trim()).filter(Boolean)
  const joined = []; let buf = ''
  for (const s of parts) { buf = buf ? buf + ';\n' + s : s; if (((buf.match(/\$[A-Za-z_]*\$/g) || []).length) % 2 === 0) { joined.push(buf); buf = '' } }
  return { source: 'ddl.sql (split)', statements: joined }
}

// Runs every statement, one by one, so each failure is reported precisely. Nothing is retried or skipped.
// CR-01 (18 Dec 2026): the owner's default privileges on the target are first brought to PostgreSQL's built-in state, so objects the DDL creates do not
// pick up a permissive target default (a new Supabase project grants every new public object to the API roles). Backups made before the fix (b19 and
// older) do not carry these statements; newer ones carry them as well, which is harmless.
async function applyStructure(c, dir) {
  const { source, statements: ddl } = ddlStatements(dir)
  const statements = [...RESET_DEFAULT_PRIVILEGES, ...ddl]
  let ran = 0; const failures = []
  for (const s of statements) { try { await c.query(s); ran++ } catch (e) { failures.push(`${e.code}: ${String(e.message).slice(0, 120)} :: ${s.slice(0, 80).replace(/\s+/g, ' ')}`) } }
  return { source, total: statements.length, ran, failures }
}

// Loads one table from its ndjson lines. Generated columns are recomputed, never inserted; identity columns keep their exported values.
// Call with session_replication_role = replica (foreign keys are checked afterwards by checkForeignKeys).
// table is a public table name, or a schema-qualified name from manifest.schemaTables (e.g. nivenxa_ops.migration_history)
const qualified = (table) => (table.includes('.') ? table.split('.').map(qi).join('.') : `public.${qi(table)}`)
async function loadTable(c, table, lines) {
  const q = qualified(table)
  const cols = (await c.query(`select string_agg(quote_ident(attname), ', ' order by attnum) s, bool_or(attidentity = 'a') always_identity from pg_attribute
      where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = ''`, [q])).rows[0]
  const over = cols.always_identity ? ' overriding system value' : ''
  for (let i = 0; i < lines.length; i += 500) {
    await c.query(`insert into ${q} (${cols.s})${over} select ${cols.s} from jsonb_populate_recordset(null::${q}, $1::jsonb)`, ['[' + lines.slice(i, i + 500).join(',') + ']'])
  }
}

async function tableFingerprint(c, manifest, table) {
  return (await c.query(fingerprintSql(fingerprintMethodOf(manifest), qualified(table)))).rows[0].m
}

// Puts every sequence where the source had it. v1 backups did not record positions: then each identity sequence is moved past the largest restored value.
async function restoreSequences(c, manifest) {
  const out = { set: 0, fromMax: 0 }
  if (manifest.sequences && Object.keys(manifest.sequences).length) {
    for (const [name, v] of Object.entries(manifest.sequences)) { await c.query(`select setval($1::regclass, $2::bigint, $3)`, [`public.${qi(name)}`, v.last_value, v.is_called]); out.set++ }
    return out
  }
  const idc = (await c.query(`select c.relname t, a.attname col, pg_get_serial_sequence(quote_ident(c.relname), a.attname) seq from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attidentity <> ''`)).rows
  for (const r of idc) {
    const mx = (await c.query(`select max(${qi(r.col)})::bigint m from public.${qi(r.t)}`)).rows[0].m
    if (mx !== null && r.seq) { await c.query(`select setval($1, $2::bigint, true)`, [r.seq, mx]); out.fromMax++ }
  }
  return out
}

// Proves every foreign key holds on the restored data (rows were loaded with foreign keys switched off). MATCH SIMPLE: a row with any NULL key is skipped.
async function checkForeignKeys(c) {
  const fks = (await c.query(`select con.conname, con.conrelid::regclass::text child, con.confrelid::regclass::text parent,
      array(select quote_ident(attname) from unnest(con.conkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n order by k.o) ccols,
      array(select quote_ident(attname) from unnest(con.confkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n order by k.o) pcols,
      con.confmatchtype m from pg_constraint con where con.contype = 'f' and con.connamespace = 'public'::regnamespace order by 1`)).rows
  let violations = 0; const bad = []
  for (const f of fks) {
    const notNull = f.ccols.map((x) => `x.${x} is not null`).join(' and ')
    const join = f.ccols.map((x, i) => `p.${f.pcols[i]} = x.${x}`).join(' and ')
    const n = (await c.query(`select count(*)::int n from ${f.child} x where ${notNull} and not exists (select 1 from ${f.parent} p where ${join})`)).rows[0].n
    if (n) { violations += n; bad.push(`${f.conname}: ${n}`) }
  }
  const unvalidated = (await c.query(`select count(*)::int n from pg_constraint where connamespace = 'public'::regnamespace and not convalidated`)).rows[0].n
  return { checked: fks.length, violations, bad, unvalidated }
}

// A view, CHECK constraint or trigger whose printed definition differs between source and restored copy is accepted ONLY when PostgreSQL proves the
// difference is reprinting: the SOURCE's printed definition is created again in a scratch schema (inside a transaction that is always rolled back)
// and PostgreSQL must print that scratch object EXACTLY as it prints the restored object. Nothing is normalised by text; anything unproven stays a failure.
const afterNthSpace = (str, n) => { let i = -1; for (let k = 0; k < n; k++) { i = str.indexOf(' ', i + 1); if (i < 0) return null } return str.slice(i + 1) }
const prefixBefore = (str, n) => { let i = -1; for (let k = 0; k < n; k++) { i = str.indexOf(' ', i + 1); if (i < 0) return str } return str.slice(0, i) }
async function verifyReprints(c, cmp) {
  let n = 0
  await c.query('begin')
  try {
    await c.query('set local search_path = public'); await c.query('create schema _reprint_check')
    for (const [cat, v] of Object.entries(cmp.categories)) {
      for (const p of v.pairs || []) {
        n++
        if (prefixBefore(p.source, 2) !== prefixBefore(p.restored, 2)) continue   // name, options, validated or enabled differ: a real difference
        const src = afterNthSpace(p.source, 2), rst = afterNthSpace(p.restored, 2)
        await c.query('savepoint r')
        try {
          let printed = null
          if (cat === 'views') {
            await c.query(`create view _reprint_check.v${n} as ${src}`)
            printed = (await c.query(`select pg_get_viewdef('_reprint_check.v${n}'::regclass, true) d`)).rows[0].d
          } else if (cat === 'constraints' && /^CHECK /.test(src)) {
            const [table, con] = p.key.split('.')
            await c.query(`create table _reprint_check.t${n} (like public.${qi(table)})`)
            await c.query(`alter table _reprint_check.t${n} add constraint ${qi(con)} ${src}`)
            printed = (await c.query(`select pg_get_constraintdef(oid) d from pg_constraint where conrelid = '_reprint_check.t${n}'::regclass and conname = $1`, [con])).rows[0].d
          } else if (cat === 'triggers') {
            const table = p.key.split('.')[0], on = ` ON public.${table} `
            if (src.split(on).length === 2) {
              await c.query(`create table _reprint_check.t${n} (like public.${qi(table)})`)
              await c.query(src.replace(on, ` ON _reprint_check.t${n} `))
              printed = (await c.query(`select pg_get_triggerdef(oid) d from pg_trigger where tgrelid = '_reprint_check.t${n}'::regclass`)).rows[0].d.replace(` ON _reprint_check.t${n} `, on)
            }
          }
          if (printed !== null && printed === rst) p.proven = true
          await c.query('release savepoint r')
        } catch { await c.query('rollback to savepoint r') }
      }
    }
  } finally { await c.query('rollback') }
  cmp.equal = true
  for (const v of Object.values(cmp.categories)) {
    const proven = (v.pairs || []).filter((p) => p.proven)
    v.reprinted = proven.map((p) => p.key)
    v.missing = v.missing.filter((m) => !proven.some((p) => p.source === m)); v.extra = v.extra.filter((e) => !proven.some((p) => p.restored === e))
    v.missingCount -= proven.length; v.extraCount -= proven.length
    v.pairs = undefined
    if (v.missingCount || v.extraCount) cmp.equal = false
  }
  return cmp
}

// CR-01 (18 Dec 2026): access that NO backup ever grants. The inventory compares PUBLIC and the API roles exactly; this check fails on everything else:
//   - any grant on a public or nivenxa_ops table, view, sequence, column or function to a role other than its owner, PUBLIC or an API role;
//   - any grant on the nivenxa_ops schema to anyone but its owner; CREATE on the public schema for PUBLIC or an API role; any other grantee on it
//     except its owner, a member-owner (pg_database_owner) and postgres;
//   - default privileges of postgres (all schemas or public) for any grantee other than PUBLIC and the API roles.
// Returns a list of short descriptions (role and object kind only; empty when nothing unexpected remains).
async function unexpectedAccess(c) {
  const q = `
    with api(rol) as (values ('anon'), ('authenticated'), ('service_role')),
    ok(oid) as (select oid from pg_roles where rolname in (select rol from api)),
    rel as (select c.oid, c.relname, c.relkind, c.relacl, c.relowner, n.nspname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'nivenxa_ops') and c.relkind in ('r','v','m','S','p'))
    select 'relation ' || rel.nspname || '.' || rel.relname || ' grants ' || a.privilege_type || ' to ' || pg_get_userbyid(a.grantee) as s
      from rel cross join lateral aclexplode(rel.relacl) a where a.grantee <> rel.relowner and a.grantee <> 0 and (rel.nspname = 'nivenxa_ops' or a.grantee not in (select oid from ok))
    union all
    select 'column ' || rel.nspname || '.' || rel.relname || '.' || at.attname || ' grants ' || a.privilege_type || ' to ' || case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end
      from rel join pg_attribute at on at.attrelid = rel.oid cross join lateral aclexplode(at.attacl) a
     where at.attnum > 0 and not at.attisdropped and at.attacl is not null and a.grantee <> rel.relowner and (rel.nspname = 'nivenxa_ops' or (a.grantee <> 0 and a.grantee not in (select oid from ok)))
    union all
    select 'function ' || p.oid::regprocedure::text || ' grants ' || a.privilege_type || ' to ' || pg_get_userbyid(a.grantee)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join lateral aclexplode(p.proacl) a
     where n.nspname in ('public', 'nivenxa_ops') and a.grantee <> p.proowner and a.grantee <> 0 and (n.nspname = 'nivenxa_ops' or a.grantee not in (select oid from ok))
    union all
    select 'schema ' || n.nspname || ' grants ' || a.privilege_type || ' to ' || case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end
      from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
     where a.grantee <> n.nspowner and ((n.nspname = 'nivenxa_ops')
        or (n.nspname = 'public' and ((a.privilege_type = 'CREATE' and (a.grantee = 0 or a.grantee in (select oid from ok)))
                                     or (a.grantee <> 0 and a.grantee not in (select oid from ok) and pg_get_userbyid(a.grantee) not in ('pg_database_owner', 'postgres')))))
    union all
    select 'default privileges of postgres in ' || coalesce(n.nspname, '(all schemas)') || ' on ' || d.defaclobjtype::text || ' grant ' || a.privilege_type || ' to ' || pg_get_userbyid(a.grantee)
      from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace cross join lateral aclexplode(d.defaclacl) a
     where pg_get_userbyid(d.defaclrole) = 'postgres' and (d.defaclnamespace = 0 or n.nspname = 'public') and a.grantee <> d.defaclrole and a.grantee <> 0 and a.grantee not in (select oid from ok)
    order by 1`
  return (await c.query(q)).rows.map((r) => r.s)
}

// Compares the restored copy with inventory.json of the backup (v2). Returns null for older backups, which have no inventory.
async function compareWithBackupInventory(c, dir) {
  const f = path.join(dir, 'inventory.json')
  if (!fs.existsSync(f)) return null
  const source = JSON.parse(fs.readFileSync(f, 'utf8'))
  const restored = await inventory(c)
  return verifyReprints(c, compareInventories(source, restored))
}

// Checks of what a local restore carries OUTSIDE the public schema (R64 audit, 18 Dec 2026), after the tables are loaded. Each result has a status:
//   PASS / FAIL       - compared, and it matched or did not;
//   NOT RECORDED      - this backup does not contain it (an older export): the restore cannot prove it, and says so;
//   CLASSIFIED        - Supabase-managed: recorded in the backup, compared only against a full Supabase stack (R52), never against the local stand-ins.
// No values are printed: counts and names of categories only.
const readLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
async function afterRestoreChecks(c, dir, manifest, inv) {
  const out = []
  const add = (status, name, detail = '') => out.push({ status, name, detail })
  // 1. auth users: the same users, by id, as the export recorded
  const auf = path.join(dir, 'data', 'auth_users.ndjson')
  let users = []
  if (fs.existsSync(auf)) {
    users = readLines(auf)
    const ids = new Set((await c.query('select id::text id from auth.users')).rows.map((r) => r.id))
    const missing = users.filter((u) => !ids.has(u.id)).length, extra = ids.size - (users.length - missing)
    add(missing || extra || users.length !== (manifest.auth_users || {}).rows ? 'FAIL' : 'PASS', `auth users: ${users.length - missing}/${(manifest.auth_users || {}).rows} restored with the same ids`, `${missing} missing, ${extra} extra`)
  } else add('NOT RECORDED', 'auth users: this backup carries none (exported with --no-auth-users)')
  // 2. sign-in identities and their link to users
  const aif = path.join(dir, 'data', 'auth_identities.ndjson')
  if (fs.existsSync(aif)) {
    const idn = readLines(aif)
    for (const i of idn) await c.query('insert into auth.identities (id, user_id, provider, provider_id, created_at, updated_at, last_sign_in_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (id) do nothing', [i.id, i.user_id, i.provider, i.provider_id ?? null, i.created_at ?? null, i.updated_at ?? null, i.last_sign_in_at ?? null])
    const n = (await c.query('select count(*)::int n from auth.identities')).rows[0].n
    const orphan = (await c.query('select count(*)::int n from auth.identities i where not exists (select 1 from auth.users u where u.id = i.user_id)')).rows[0].n
    const srcWithout = users.filter((u) => !idn.some((i) => i.user_id === u.id)).length
    const without = (await c.query('select count(*)::int n from auth.users u where not exists (select 1 from auth.identities i where i.user_id = u.id)')).rows[0].n
    const providers = [...new Set(idn.map((i) => i.provider))].sort().join(',')
    add(n === idn.length && n === (manifest.auth_identities || {}).rows && orphan === 0 && without === srcWithout ? 'PASS' : 'FAIL',
      `sign-in identities: ${n}/${(manifest.auth_identities || {}).rows} restored (${providers || 'none'}), each linked to a restored user; users without an identity ${without} (source ${srcWithout})`, `orphaned identities ${orphan}`)
  } else add('NOT RECORDED', 'sign-in identities: not in this backup (exports before 18 Dec 2026); user-to-identity links are NOT proven by this restore')
  // 3. storage files: every downloaded file present with the recorded SHA-256, and every listed object has its file
  const objs = fs.existsSync(path.join(dir, 'storage_objects.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'storage_objects.json'), 'utf8')) : null
  const sfiles = Object.entries(manifest.files || {}).filter(([k]) => k.startsWith('storage/'))
  if (objs && sfiles.length) {
    let badHash = 0, noFile = 0, badSize = 0
    for (const [k, h] of sfiles) { const f = path.join(dir, k); if (!fs.existsSync(f)) { badHash++; continue } if (require('crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex') !== h) badHash++ }
    for (const o of objs) { const k = `storage/${o.bucket_id}/${o.name}`; if (!manifest.files[k]) { noFile++; continue } const f = path.join(dir, k); if (fs.existsSync(f) && Number(o.size) && fs.statSync(f).size !== Number(o.size)) badSize++ }
    add(badHash || noFile || badSize || sfiles.length !== manifest.storage.files_downloaded ? 'FAIL' : 'PASS', `storage files: ${sfiles.length - badHash}/${manifest.storage.files_downloaded} with the recorded SHA-256; ${objs.length - noFile}/${objs.length} listed objects have their file`, `hash/missing ${badHash}, object without file ${noFile}, size differs ${badSize}`)
  } else if (objs && objs.length) add('NOT RECORDED', `storage files: ${objs.length} objects listed but no file content in this backup (exported without --include-storage)`)
  else add('PASS', 'storage files: the source had none')
  if (fs.existsSync(path.join(dir, 'storage_config.json'))) { const sc = JSON.parse(fs.readFileSync(path.join(dir, 'storage_config.json'), 'utf8')); add('CLASSIFIED', `storage buckets (${sc.buckets.length}) and storage policies (${sc.policies.length}): Supabase-managed, recorded; compared only on a full Supabase stack (R52)`) }
  else add('NOT RECORDED', 'storage buckets and policies: not in this backup')
  // 4. Supabase-managed platform record and inventory categories an older backup lacks
  const pf = path.join(dir, 'platform.json')
  if (fs.existsSync(pf)) { const p = JSON.parse(fs.readFileSync(pf, 'utf8')); add('CLASSIFIED', `role memberships (${p.role_memberships.length}), schema owners (${p.schema_owners.length}), API role attributes (${p.api_role_attributes.length}): Supabase-managed, recorded; compared only on a full Supabase stack (R52)`) }
  else add('NOT RECORDED', 'role memberships, schema owners and API role attributes: not in this backup (exports before 18 Dec 2026)')
  for (const k of (inv && inv.notRecorded) || []) add('NOT RECORDED', `${k}: not in this backup's inventory (category added ${inv.categories[k].addedOn}); not proven by this restore`)
  const invFile = path.join(dir, 'inventory.json')
  const colLines = fs.existsSync(invFile) ? (JSON.parse(fs.readFileSync(invFile, 'utf8')).privileges || []).filter((x) => x.startsWith('column ')).length : 0
  if (!(manifest.exportFeatures || []).includes('column-grants') && colLines === 0) add('NOT RECORDED', 'column-level grants: exports before the R64 fix (18 Dec 2026) dropped them, and their inventory did not list them; a restore of this backup cannot prove them (a source with none, as production on 18 Dec 2026, is unaffected; check it read-only)')
  return out
}

module.exports = { unexpectedAccess, afterRestoreChecks, PLATFORM_STUBS, FINGERPRINT_METHOD, fingerprintMethodOf, ddlStatements, applyStructure, loadTable, tableFingerprint, restoreSequences, checkForeignKeys, compareWithBackupInventory, verifyReprints, checkAuthStubTypes, qualified, qi }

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
const { RESET_DEFAULT_PRIVILEGES, REQUIRED_EXTENSIONS_SQL, ROLES, inventory, platformInventory, FINGERPRINT_METHOD, fingerprintSql } = require('../lib/db-inventory.cjs')

const args = process.argv.slice(2)
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d)
const outDir = arg('--out'), envFile = arg('--envfile', '.env.local')
if (!outDir) { console.error('usage: node scripts/ops/export-database.cjs --out <folder> [--envfile <file>] [--no-auth-users] [--include-storage]'); process.exit(2) }
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
assertSafeScriptTarget({ purpose: 'read', script: 'export-database' })

const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"'
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')

// Returns the DDL text, the same DDL as a list of single statements (so a restore never has to split SQL text), and the table names.
// v2 (15 Dec 2026, R43): needed extensions in their own schemas, identity columns and standalone sequences, views in dependency order,
// PUBLIC execute revoked from functions that do not grant it, sequence grants, disabled triggers, and the owner's default privileges.
async function ddl(c) {
  const st = []
  const add = (s) => st.push(s)
  // CR-01 (18 Dec 2026): EXACT privileges, never additive. A restore target may grant new objects to the API roles by default (a new Supabase project
  // does), so the restore first brings the owner's default privileges to the built-in state, and every object below is revoked from PUBLIC and the API
  // roles before it is granted exactly what the source grants. The public schema's own privileges are reproduced exactly too.
  for (const s of RESET_DEFAULT_PRIVILEGES) add(s)
  const API_AND_PUBLIC = ['public', ...ROLES].join(', ')
  const schemaPub = (await c.query(`select case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee) end g, string_agg(a.privilege_type, ', ' order by a.privilege_type) p
      from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a where n.nspname = 'public' and a.grantee <> n.nspowner group by 1 order by 1`)).rows
  add(`revoke all on schema public from ${API_AND_PUBLIC}`)
  for (const g of schemaPub) if (g.g === 'public' || ROLES.includes(g.g)) add(`grant ${g.p} on schema public to ${g.g === 'public' ? 'public' : qi(g.g)}`)
  const exts = (await c.query(REQUIRED_EXTENSIONS_SQL)).rows
  for (const s of [...new Set(exts.map((e) => e.nspname))]) if (s !== 'public') add(`create schema if not exists ${qi(s)}`)
  for (const e of exts) add(`create extension if not exists ${qi(e.extname)} with schema ${qi(e.nspname)}`)
  // sequences that are NOT the internal sequence of an identity column are created first, so column defaults can use them
  const seqs = (await c.query(`select c.oid, c.relname, s.seqtypid::regtype::text typ, s.seqstart, s.seqincrement, s.seqmin, s.seqmax, s.seqcache, s.seqcycle,
      (select d.refobjid::regclass::text || '.' || quote_ident(a.attname) from pg_depend d join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
        where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'a' and d.refclassid = 'pg_class'::regclass limit 1) owned_by
      from pg_class c join pg_sequence s on s.seqrelid = c.oid where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'i') order by c.relname`)).rows
  const seqOpts = (s) => `as ${s.typ} increment by ${s.seqincrement} minvalue ${s.seqmin} maxvalue ${s.seqmax} start with ${s.seqstart} cache ${s.seqcache}${s.seqcycle ? ' cycle' : ' no cycle'}`
  for (const s of seqs) add(`create sequence public.${qi(s.relname)} ${seqOpts(s)}`)
  const tables = (await c.query(`select c.oid, c.relname, c.relrowsecurity rls, c.relforcerowsecurity frc from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by c.relname`)).rows
  for (const t of tables) {
    const cols = (await c.query(`select a.attname, format_type(a.atttypid,a.atttypmod) typ, a.attnotnull nn, pg_get_expr(d.adbin,d.adrelid) def, a.attgenerated gen, a.attidentity idt,
        (select json_build_object('relname', sc.relname, 'typ', sq.seqtypid::regtype::text, 'seqstart', sq.seqstart::text, 'seqincrement', sq.seqincrement::text, 'seqmin', sq.seqmin::text, 'seqmax', sq.seqmax::text, 'seqcache', sq.seqcache::text, 'seqcycle', sq.seqcycle)
           from pg_depend dd join pg_class sc on sc.oid = dd.objid join pg_sequence sq on sq.seqrelid = sc.oid
          where dd.classid = 'pg_class'::regclass and dd.refobjid = a.attrelid and dd.refobjsubid = a.attnum and dd.deptype = 'i' limit 1) idseq
        from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=$1 and a.attnum>0 and not a.attisdropped order by a.attnum`, [t.oid])).rows
    const colSql = (x) => {
      let s = `  ${qi(x.attname)} ${x.typ}`
      if (x.idt) s += ` generated ${x.idt === 'a' ? 'always' : 'by default'} as identity` + (x.idseq ? ` (sequence name public.${qi(x.idseq.relname)} ${seqOpts(x.idseq).replace(/^as \S+ /, '')})` : '')
      else if (x.gen) s += ` generated always as (${x.def}) stored`
      else if (x.def) s += ` default ${x.def}`
      return s + (x.nn ? ' not null' : '')
    }
    add(`create table public.${qi(t.relname)} (\n` + cols.map(colSql).join(',\n') + '\n)')
  }
  for (const s of seqs) if (s.owned_by) add(`alter sequence public.${qi(s.relname)} owned by ${s.owned_by}`)
  const cons = (await c.query(`select c.relname t, con.conname n, con.contype ty, con.convalidated v, pg_get_constraintdef(con.oid) def from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace ns on ns.oid=c.relnamespace where ns.nspname='public' and con.contype <> 't' order by (con.contype='f'), c.relname, con.conname`)).rows
  for (const k of cons) add(`alter table public.${qi(k.t)} add constraint ${qi(k.n)} ${k.def}`)   // NOT VALID is part of the definition when it applies
  const idx = (await c.query(`select i.tablename t, i.indexname n, i.indexdef def from pg_indexes i where i.schemaname='public' and not exists (select 1 from pg_constraint con join pg_class cl on cl.oid=con.conrelid join pg_namespace ns on ns.oid=cl.relnamespace where ns.nspname='public' and con.conname=i.indexname) order by 1,2`)).rows
  for (const i of idx) add(i.def)
  const fns = (await c.query(`select pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by p.proname, p.oid`)).rows
  for (const f of fns) add(f.def.replace(/\s+$/, ''))
  // views in dependency order: a view is created only after every view it reads from (ties broken by creation order)
  const views = (await c.query(`select c.oid, c.relname, pg_get_viewdef(c.oid, true) def, c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='v' order by c.oid`)).rows
  const vdeps = (await c.query(`select distinct r.ev_class v, d.refobjid w from pg_rewrite r join pg_depend d on d.classid='pg_rewrite'::regclass and d.objid=r.oid and d.refclassid='pg_class'::regclass
      join pg_class vc on vc.oid=r.ev_class join pg_class wc on wc.oid=d.refobjid where vc.relkind='v' and wc.relkind='v' and vc.relnamespace='public'::regnamespace and wc.relnamespace='public'::regnamespace and wc.oid<>vc.oid`)).rows
  const needs = new Map(views.map((v) => [String(v.oid), new Set()]))
  for (const d of vdeps) if (needs.has(String(d.v)) && needs.has(String(d.w))) needs.get(String(d.v)).add(String(d.w))
  const ordered = [], done = new Set()
  while (ordered.length < views.length) {
    const next = views.find((v) => !done.has(String(v.oid)) && [...needs.get(String(v.oid))].every((w) => done.has(w)))
    if (!next) throw new Error('view dependencies form a cycle: cannot order views')
    ordered.push(next); done.add(String(next.oid))
  }
  for (const v of ordered) add(`create view public.${qi(v.relname)}${v.reloptions && v.reloptions.length ? ` with (${v.reloptions.join(', ')})` : ''} as\n${v.def.replace(/;\s*$/, '')}`)
  const trg = (await c.query(`select cl.relname t, t.tgname n, t.tgenabled e, pg_get_triggerdef(t.oid) def from pg_trigger t join pg_class cl on cl.oid=t.tgrelid join pg_namespace n on n.oid=cl.relnamespace where n.nspname='public' and not t.tgisinternal order by cl.relname, t.tgname`)).rows
  for (const t of trg) {
    add(t.def)
    if (t.e === 'D') add(`alter table public.${qi(t.t)} disable trigger ${qi(t.n)}`)
    else if (t.e === 'R') add(`alter table public.${qi(t.t)} enable replica trigger ${qi(t.n)}`)
    else if (t.e === 'A') add(`alter table public.${qi(t.t)} enable always trigger ${qi(t.n)}`)
  }
  for (const t of tables) if (t.rls) { add(`alter table public.${qi(t.relname)} enable row level security`); if (t.frc) add(`alter table public.${qi(t.relname)} force row level security`) }
  const pols = (await c.query(`select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies where schemaname='public' order by tablename, policyname`)).rows
  for (const p of pols) {
    const roles = String(p.roles).replace(/^\{|\}$/g, '')
    add(`create policy ${qi(p.policyname)} on public.${qi(p.tablename)} as ${p.permissive.toLowerCase()} for ${p.cmd.toLowerCase()} to ${roles || 'public'}${p.qual ? ` using (${p.qual})` : ''}${p.with_check ? ` with check (${p.with_check})` : ''}`)
  }
  // privileges. Relations and functions are granted exactly what the API roles can do on the source; PUBLIC is set explicitly, because a plain
  // PostgreSQL server grants EXECUTE on every new function to PUBLIC (Supabase revokes it by default), which would widen access on a restored copy.
  const pubPriv = async (sql, arg) => (await c.query(sql, [arg])).rows[0].s
  for (const t of [...tables.map((x) => x.relname), ...views.map((v) => v.relname)]) {
    add(`revoke all on table public.${qi(t)} from ${API_AND_PUBLIC}`)   // also removes column privileges; the exact ones are granted below
    const pp = await pubPriv(`select string_agg(a.privilege_type, ', ' order by a.privilege_type) s from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a where c.oid = $1::regclass and a.grantee = 0`, `public.${qi(t)}`)
    if (pp) add(`grant ${pp} on table public.${qi(t)} to public`)
    for (const role of ROLES) {
      const priv = (await c.query(`select string_agg(p, ', ' order by p) s from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p where has_table_privilege($1, $2::regclass, p)`, [role, `public.${qi(t)}`])).rows[0].s
      if (priv) add(`grant ${priv} on table public.${qi(t)} to ${role}`)
    }
  }
  // Column-level privileges (for example R51B: signed-in users read 8 of living_flats' 10 columns). has_table_privilege() above does not see them, so without
  // this a restored copy silently loses them (found 18 Dec 2026 on b17's restore). Written after the table grants; only PUBLIC and the API roles, as above.
  const colGrants = (await c.query(`select c.relname t, case when ag.grantee = 0 then 'public' else pg_get_userbyid(ag.grantee) end g, ag.privilege_type p,
      string_agg(quote_ident(a.attname), ', ' order by a.attnum) cols
      from pg_attribute a join pg_class c on c.oid = a.attrelid cross join lateral aclexplode(a.attacl) ag
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and a.attnum > 0 and not a.attisdropped and a.attacl is not null
     group by 1, 2, 3 order by 1, 2, 3`)).rows
  for (const g of colGrants) if (g.g === 'public' || ROLES.includes(g.g)) add(`grant ${g.p} (${g.cols}) on table public.${qi(g.t)} to ${g.g}`)
  const allSeqs = (await c.query(`select c.relname from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='S' order by 1`)).rows.map((r) => r.relname)
  for (const s of allSeqs) {
    add(`revoke all on sequence public.${qi(s)} from ${API_AND_PUBLIC}`)
    const pp = await pubPriv(`select string_agg(a.privilege_type, ', ' order by a.privilege_type) s from pg_class c, aclexplode(coalesce(c.relacl, acldefault('s', c.relowner))) a where c.oid = $1::regclass and a.grantee = 0`, `public.${qi(s)}`)
    if (pp) add(`grant ${pp} on sequence public.${qi(s)} to public`)
  }
  for (const s of allSeqs) for (const role of ROLES) {
    const priv = (await c.query(`select string_agg(p, ', ' order by p) s from unnest(array['USAGE','SELECT','UPDATE']) p where has_sequence_privilege($1, $2::regclass, p)`, [role, `public.${qi(s)}`])).rows[0].s
    if (priv) add(`grant ${priv} on sequence public.${qi(s)} to ${role}`)
  }
  const fg = (await c.query(`select p.oid::regprocedure::text sig, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') pub
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by 1`)).rows
  for (const f of fg) {
    add(`revoke all on function ${f.sig} from ${API_AND_PUBLIC}`)
    if (f.pub) add(`grant execute on function ${f.sig} to public`)
    for (const role of ROLES) { const ok = (await c.query(`select has_function_privilege($1, $2::regprocedure, 'EXECUTE') ok`, [role, f.sig])).rows[0].ok; if (ok) add(`grant execute on function ${f.sig} to ${role}`) }
  }
  // default privileges of postgres (the owner of the application objects), so objects created on a restored copy get the same access as on the source
  const OBJ = { r: 'tables', S: 'sequences', f: 'functions', T: 'types', n: 'schemas' }
  const dacl = (await c.query(`select d.defaclobjtype t, coalesce(n.nspname, '') nsp, case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee) end g, a.privilege_type p,
      (a.grantee = 0 or pg_get_userbyid(a.grantee) = any($1)) wanted
      from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace cross join lateral aclexplode(d.defaclacl) a
     where pg_get_userbyid(d.defaclrole) = 'postgres' and (d.defaclnamespace = 0 or n.nspname = 'public') and a.grantee <> d.defaclrole order by 1, 2, 3, 4`, [ROLES])).rows
  const globalTypes = new Set((await c.query(`select defaclobjtype t from pg_default_acl d where pg_get_userbyid(d.defaclrole) = 'postgres' and d.defaclnamespace = 0`)).rows.map((r) => r.t))
  // a global entry REPLACES the built-in defaults (which give PUBLIC execute on functions and usage on types): reset PUBLIC first, then grant what it holds
  for (const t of globalTypes) if (t === 'f' || t === 'T') add(`alter default privileges for role postgres revoke all on ${OBJ[t]} from public`)
  for (const d of dacl) if (d.wanted && OBJ[d.t]) add(`alter default privileges for role postgres${d.nsp ? ` in schema ${qi(d.nsp)}` : ''} grant ${d.p} on ${OBJ[d.t]} to ${d.g === 'public' ? 'public' : qi(d.g)}`)
  const skippedDefaultGrants = dacl.filter((d) => !d.wanted).length
  const opsTables = await opsSection(c, add)
  const text = ['-- DDL generated from the live catalogue by scripts/ops/export-database.cjs v2. Public schema, the extensions it needs, and the runner schema nivenxa_ops.', 'set check_function_bodies = off;', '', ...st.map((s) => s + ';')].join('\n') + '\n'
  return { text, statements: ['set check_function_bodies = off', ...st], tables: tables.map((t) => t.relname), opsTables, skippedDefaultGrants }
}

// The migration runner's own schema, nivenxa_ops (migration history and its immutability trigger), added 15 Dec 2026 (R43): without it a restored copy
// has no migration history and the controlled runner cannot be used on it. Privileges are reproduced EXACTLY from the source ACLs (owner excluded):
// everything is revoked first, then only what the source grants to PUBLIC or an API role is granted again.
const OPS_SCHEMA = 'nivenxa_ops'
async function opsSection(c, add) {
  if (!(await c.query('select 1 from pg_namespace where nspname = $1', [OPS_SCHEMA])).rows.length) return []
  const S = qi(OPS_SCHEMA), grantees = ['public', ...ROLES]
  const aclGrants = async (aclExpr, from, kind) => (await c.query(`select case when a.grantee = 0 then 'public' else pg_get_userbyid(a.grantee) end g, string_agg(a.privilege_type, ', ' order by a.privilege_type) p
      from ${from}, aclexplode(${aclExpr}) a where a.grantee <> owner_oid group by 1 order by 1`)).rows.filter((r) => grantees.includes(r.g)).map((r) => `grant ${r.p} on ${kind} to ${r.g === 'public' ? 'public' : qi(r.g)}`)
  add(`create schema if not exists ${S}`)
  add(`revoke all on schema ${S} from ${grantees.join(', ')}`)
  for (const g of await aclGrants(`coalesce(n.nspacl, acldefault('n', n.nspowner))`, `(select n.*, n.nspowner owner_oid from pg_namespace n where n.nspname = '${OPS_SCHEMA}') n`, `schema ${S}`)) add(g)
  const tables = (await c.query(`select c.oid, c.relname, c.relrowsecurity rls, c.relforcerowsecurity frc from pg_class c where c.relnamespace = $1::regnamespace and c.relkind = 'r' order by c.relname`, [OPS_SCHEMA])).rows
  for (const t of tables) {
    const cols = (await c.query(`select a.attname, format_type(a.atttypid, a.atttypmod) typ, a.attnotnull nn, pg_get_expr(d.adbin, d.adrelid) def, a.attgenerated gen, a.attidentity idt
        from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = $1 and a.attnum > 0 and not a.attisdropped order by a.attnum`, [t.oid])).rows
    add(`create table ${S}.${qi(t.relname)} (\n` + cols.map((x) => `  ${qi(x.attname)} ${x.typ}` + (x.idt ? ` generated ${x.idt === 'a' ? 'always' : 'by default'} as identity` : x.gen ? ` generated always as (${x.def}) stored` : x.def ? ` default ${x.def}` : '') + (x.nn ? ' not null' : '')).join(',\n') + '\n)')
  }
  for (const k of (await c.query(`select c.relname t, con.conname n, pg_get_constraintdef(con.oid) def from pg_constraint con join pg_class c on c.oid = con.conrelid where c.relnamespace = $1::regnamespace order by (con.contype = 'f'), 1, 2`, [OPS_SCHEMA])).rows) add(`alter table ${S}.${qi(k.t)} add constraint ${qi(k.n)} ${k.def}`)
  for (const i of (await c.query(`select indexdef def from pg_indexes i where schemaname = $1 and not exists (select 1 from pg_constraint con where con.connamespace = $1::regnamespace and con.conname = i.indexname) order by indexname`, [OPS_SCHEMA])).rows) add(i.def)
  const fns = (await c.query(`select p.oid, p.oid::regprocedure::text sig, pg_get_functiondef(p.oid) def from pg_proc p where p.pronamespace = $1::regnamespace and p.prokind = 'f' order by p.proname, p.oid`, [OPS_SCHEMA])).rows
  for (const f of fns) add(f.def.replace(/\s+$/, ''))
  for (const t of (await c.query(`select c.relname t, t.tgname n, t.tgenabled::text e, pg_get_triggerdef(t.oid) def from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = $1::regnamespace and not t.tgisinternal order by 1, 2`, [OPS_SCHEMA])).rows) {
    add(t.def); if (t.e === 'D') add(`alter table ${S}.${qi(t.t)} disable trigger ${qi(t.n)}`)
  }
  for (const t of tables) if (t.rls) { add(`alter table ${S}.${qi(t.relname)} enable row level security`); if (t.frc) add(`alter table ${S}.${qi(t.relname)} force row level security`) }
  for (const p of (await c.query(`select tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies where schemaname = $1 order by 1, 2`, [OPS_SCHEMA])).rows) {
    add(`create policy ${qi(p.policyname)} on ${S}.${qi(p.tablename)} as ${p.permissive.toLowerCase()} for ${p.cmd.toLowerCase()} to ${String(p.roles).replace(/^\{|\}$/g, '') || 'public'}${p.qual ? ` using (${p.qual})` : ''}${p.with_check ? ` with check (${p.with_check})` : ''}`)
  }
  for (const t of tables) {
    add(`revoke all on table ${S}.${qi(t.relname)} from ${grantees.join(', ')}`)
    for (const g of await aclGrants(`coalesce(c.relacl, acldefault('r', c.relowner))`, `(select c.*, c.relowner owner_oid from pg_class c where c.oid = ${t.oid}) c`, `table ${S}.${qi(t.relname)}`)) add(g)
  }
  for (const f of fns) {
    add(`revoke all on function ${f.sig} from ${grantees.join(', ')}`)
    for (const g of await aclGrants(`coalesce(p.proacl, acldefault('f', p.proowner))`, `(select p.*, p.proowner owner_oid from pg_proc p where p.oid = ${f.oid}) p`, `function ${f.sig}`)) add(g)
  }
  return tables.map((t) => `${OPS_SCHEMA}.${t.relname}`)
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
  await c.query('set search_path = public')   // definitions print the same on any server (names outside public are schema-qualified)
  await c.query('BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ')   // one consistent snapshot across every table
  const startedAt = new Date().toISOString()
  const version = (await c.query(`select current_setting('server_version') v`)).rows[0].v
  const { text, statements, tables, opsTables, skippedDefaultGrants } = await ddl(c)
  fs.writeFileSync(path.join(outDir, 'ddl.sql'), text)
  fs.writeFileSync(path.join(outDir, 'ddl-statements.json'), JSON.stringify(statements, null, 1))   // the same DDL, one statement per entry: restores never split SQL text
  // exportFeatures: what this export records beyond v2's first version, so a restore can tell "none in the source" from "not recorded" (R64 audit)
  const manifest = { tool: 'export-database.cjs v2', exportFeatures: ['column-grants', 'owners', 'auth-identities', 'platform-record'], startedAt, serverVersion: version, fingerprint: FINGERPRINT_METHOD, files: {}, tables: {}, sequences: {},
    notes: ['Contains personal and financial data: keep private.', 'No passwords, tokens or keys are included.',
      'Fingerprint md5-jsonb-text-C: md5 of every row as jsonb text, rows ordered byte-wise (collate "C"), so it does not depend on the server collation.',
      'inventory.json lists every public object, its definition (md5) and its privileges; restore tools compare a restored copy against it.'] }
  if (skippedDefaultGrants) manifest.notes.push(`${skippedDefaultGrants} default-privilege grant(s) to platform roles other than ${ROLES.join(', ')} were not exported.`)
  for (const t of tables) {
    const rows = (await c.query(`select to_jsonb(t)::text as r from public.${qi(t)} t order by to_jsonb(t)::text collate "C"`)).rows
    const file = path.join(outDir, 'data', `${t}.ndjson`)
    const body = rows.map((r) => r.r).join('\n') + (rows.length ? '\n' : '')
    fs.writeFileSync(file, body)
    const fp = (await c.query(fingerprintSql(FINGERPRINT_METHOD, `public.${qi(t)}`))).rows[0].m
    manifest.tables[t] = { rows: rows.length, md5: fp }
    manifest.files[`data/${t}.ndjson`] = sha(body)
  }
  // tables of the runner's schema (migration history): same data file format and fingerprint, keyed by schema-qualified name
  manifest.schemaTables = {}
  for (const qt of opsTables) {
    const [sch, tb] = qt.split('.')
    const rows = (await c.query(`select to_jsonb(t)::text as r from ${qi(sch)}.${qi(tb)} t order by to_jsonb(t)::text collate "C"`)).rows
    const body = rows.map((r) => r.r).join('\n') + (rows.length ? '\n' : '')
    fs.writeFileSync(path.join(outDir, 'data', `${qt}.ndjson`), body)
    manifest.schemaTables[qt] = { rows: rows.length, md5: (await c.query(fingerprintSql(FINGERPRINT_METHOD, `${qi(sch)}.${qi(tb)}`))).rows[0].m }
    manifest.files[`data/${qt}.ndjson`] = sha(body)
  }
  // sequence positions, so a restored copy hands out the same next value (identity columns included)
  for (const sq of (await c.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'S' order by 1`)).rows) {
    const v = (await c.query(`select last_value::text lv, is_called from public.${qi(sq.relname)}`)).rows[0]
    manifest.sequences[sq.relname] = { last_value: v.lv, is_called: v.is_called }
  }
  const inv = await inventory(c)
  fs.writeFileSync(path.join(outDir, 'inventory.json'), JSON.stringify(inv, null, 1))
  manifest.inventory = Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, v.length]))
  if (!args.includes('--no-auth-users')) {
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='auth' and table_name='users' and column_name in ('id','aud','role','email','phone','created_at','updated_at','last_sign_in_at','email_confirmed_at','phone_confirmed_at','raw_app_meta_data','raw_user_meta_data','is_anonymous') order by ordinal_position`)).rows.map((r) => r.column_name)
    const rows = (await c.query(`select to_jsonb(u)::text r from (select ${cols.map(qi).join(',')} from auth.users) u order by 1`)).rows
    const body = rows.map((r) => r.r).join('\n') + (rows.length ? '\n' : '')
    fs.writeFileSync(path.join(outDir, 'data', 'auth_users.ndjson'), body)
    const types = Object.fromEntries((await c.query(`select attname, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = 'auth.users'::regclass and attname = any($1)`, [cols])).rows.map((r) => [r.attname, r.t]))
    manifest.auth_users = { rows: rows.length, columns: cols, types, note: 'credential columns deliberately not exported' }
    manifest.files['data/auth_users.ndjson'] = sha(body)
    // sign-in identities (R64 audit, 18 Dec 2026): which provider each user signs in with, so a recovery can prove every user still has a way in.
    // Link columns only: identity_data (email, profile) is NOT exported, and identities never carry passwords.
    const icols = (await c.query(`select column_name from information_schema.columns where table_schema='auth' and table_name='identities' and column_name in ('id','user_id','provider','provider_id','created_at','updated_at','last_sign_in_at') order by ordinal_position`)).rows.map((r) => r.column_name)
    if (icols.length) {
      const irows = (await c.query(`select to_jsonb(i)::text r from (select ${icols.map(qi).join(',')} from auth.identities) i order by 1`)).rows
      const ibody = irows.map((r) => r.r).join('\n') + (irows.length ? '\n' : '')
      fs.writeFileSync(path.join(outDir, 'data', 'auth_identities.ndjson'), ibody)
      manifest.auth_identities = { rows: irows.length, columns: icols, note: 'link columns only; identity_data not exported' }
      manifest.files['data/auth_identities.ndjson'] = sha(ibody)
    }
  }
  const objs = (await c.query(`select bucket_id, name, coalesce((metadata->>'size')::bigint, 0) size, metadata->>'mimetype' mime from storage.objects order by 1,2`)).rows
  fs.writeFileSync(path.join(outDir, 'storage_objects.json'), JSON.stringify(objs, null, 1))
  manifest.storage = { objects: objs.length, files_downloaded: 0 }
  // Storage CONFIGURATION as a record (R43): bucket settings and the storage.objects/buckets policies. Restore tools do NOT apply it (Supabase Storage is
  // a separate service); it is the written reference for recreating Storage in a new project. No file content, no keys.
  const storageConfig = {
    note: 'Reference only: recreate in a new Supabase project through its own Storage tools; restore tools do not apply this.',
    buckets: (await c.query(`select id, name, public, file_size_limit, allowed_mime_types from storage.buckets order by id`)).rows,
    policies: (await c.query(`select tablename, policyname, permissive, roles::text roles, cmd, qual, with_check from pg_policies where schemaname = 'storage' order by tablename, policyname`)).rows,
  }
  fs.writeFileSync(path.join(outDir, 'storage_config.json'), JSON.stringify(storageConfig, null, 1))
  manifest.storage.buckets = storageConfig.buckets.length; manifest.storage.policies = storageConfig.policies.length
  // Supabase-managed record (R64 audit): role memberships, schema owners and API role attributes. Compared only against a full Supabase stack (R52).
  fs.writeFileSync(path.join(outDir, 'platform.json'), JSON.stringify({ note: 'Supabase-managed: compared against a full Supabase stack only (R52), not by local restores', ...(await platformInventory(c)) }, null, 1))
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
  for (const f of ['ddl.sql', 'ddl-statements.json', 'inventory.json', 'catalogue.json', 'storage_objects.json', 'storage_config.json', 'platform.json']) manifest.files[f] = sha(fs.readFileSync(path.join(outDir, f)))
  manifest.finishedAt = new Date().toISOString()
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1))
  const rowsTotal = Object.values(manifest.tables).reduce((a, t) => a + t.rows, 0)
  console.log(`export complete: ${tables.length} tables, ${rowsTotal} rows, ${objs.length} storage objects listed (${manifest.storage.files_downloaded} downloaded), server ${version}\nfolder: ${outDir}\nKEEP THIS FOLDER PRIVATE (personal and financial data).`)
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })

/* eslint-disable @typescript-eslint/no-require-imports */
// Repository copy (CR-10, 18 Dec 2026) of tools/r64/r64-planted-omissions.cjs from the report folder; the report-folder original is kept until this copy is verified.
// R64 audit (18 Dec 2026): proves that the backup comparison DETECTS missing or altered security-critical objects, by planting each omission in a
// LOCAL restored copy of a real staging recovery point and checking that the comparison reports it, in the right category, as a NEW difference
// (the baseline restore of the same backup is compared first; its proven reprints are not counted).
// Every database plant runs inside a transaction that is rolled back. File plants work on a temporary COPY of the backup folder (the recovery point
// itself is never modified; its file hashes are checked before and after). LOCAL PostgreSQL only. No values are printed.
//   NIVENXA_DB_SSL=0 NIVENXA_TEST_DATABASE_URL=postgres://postgres@localhost:54331/postgres node r64-planted-omissions.cjs <backup dir> <restored db> <out.json>
// <restored db>: a local database restored from <backup dir> by scripts/ops/restore-rehearsal.cjs --keep.
const REPO = (require('path').resolve(__dirname, '../../..').split(require('path').sep).join('/') + '/')
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto')
const { Client } = require(REPO + 'node_modules/pg')
const { assertTestDatabaseTarget } = require(REPO + 'scripts/lib/target-guard.cjs')
const inv = require(REPO + 'scripts/lib/db-inventory.cjs')
const core = require(REPO + 'scripts/lib/restore-core.cjs')
const [dir, dbName, outFile] = process.argv.slice(2)
const BASE = process.env.NIVENXA_TEST_DATABASE_URL
if (!BASE || assertTestDatabaseTarget(BASE).kind !== 'local' || !dir || !dbName) { console.error('usage: see header (local PostgreSQL only)'); process.exit(3) }
const u = new URL(BASE); u.pathname = '/' + dbName
const results = []
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 300) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 300))) }
const hashDir = (d) => { const h = {}; const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else h[path.relative(d, f)] = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') } }; walk(d); return h }
const copyDir = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, e.name), t = path.join(b, e.name); if (e.isDirectory()) copyDir(s, t); else fs.copyFileSync(s, t) } }

;(async () => {
  const before = hashDir(dir)
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const source = JSON.parse(fs.readFileSync(path.join(dir, 'inventory.json'), 'utf8'))
  const c = new Client({ connectionString: u.toString() }); await c.connect()
  const q1 = async (sql, p) => (await c.query(sql, p)).rows[0]
  const keyset = (cmp) => { const s = new Set(); for (const [k, v] of Object.entries(cmp.categories)) { for (const m of v.missing) s.add(`${k}|-|${m}`); for (const e of v.extra) s.add(`${k}|+|${e}`) } return s }
  try {
    await c.query("set timezone = 'UTC'")
    // baseline: the restored copy against the backup inventory, uncapped
    const base = inv.compareInventories(source, await inv.inventory(c), 1e9)
    const baseKeys = keyset(base)
    const proven = await core.compareWithBackupInventory(c, dir)
    rec(`BASELINE: the unplanted restore compares identical once PostgreSQL's proven reprints are set aside (${baseKeys.size / 2} reprint pair(s)), every category recorded`, proven.equal && proven.complete, JSON.stringify(proven.notRecorded))
    const newDiffs = async () => { const cmp = inv.compareInventories(source, await inv.inventory(c), 1e9); const out = {}; for (const k of keyset(cmp)) if (!baseKeys.has(k)) { const cat = k.split('|')[0]; out[cat] = (out[cat] || 0) + 1 } return out }
    // pick real objects of this backup
    const pick = {
      colGrant: await q1(`select c.relname t, a.attname col, pg_get_userbyid(g.grantee) r, g.privilege_type p from pg_attribute a join pg_class c on c.oid = a.attrelid cross join lateral aclexplode(a.attacl) g where c.relnamespace = 'public'::regnamespace and a.attacl is not null and pg_get_userbyid(g.grantee) = 'authenticated' limit 1`),
      tblGrant: await q1(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'SELECT') and exists (select 1 from aclexplode(c.relacl) g where pg_get_userbyid(g.grantee) = 'authenticated' and g.privilege_type = 'SELECT') order by 1 limit 1`),
      // run 1 picked a table where anon ALREADY had DELETE, so its "widened" plant changed nothing (kept as r64-planted-omissions.run1.cjs)
      noAnonDelete: await q1(`select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not has_table_privilege('anon', c.oid, 'DELETE') order by 1 limit 1`),
      fnNoAnon: await q1(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef and not has_function_privilege('anon', p.oid, 'EXECUTE') and has_function_privilege('authenticated', p.oid, 'EXECUTE') order by 1 limit 1`),
      definerSp: await q1(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef and array_to_string(p.proconfig, ';') like 'search_path=%' order by 1 limit 1`),
      policy: await q1(`select tablename t, policyname p from pg_policies where schemaname = 'public' order by 1, 2 limit 1`),
      rlsTable: await q1(`select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relrowsecurity order by 1 limit 1`),
      invokerView: await q1(`select relname v from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v' and array_to_string(reloptions, ',') like '%security_invoker=true%' order by 1 limit 1`),
      trigger: await q1(`select c.relname t, t.tgname g from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgenabled = 'O' order by 1, 2 limit 1`),
      seq: await q1(`select sequencename s from pg_sequences where schemaname = 'public' order by 1 limit 1`),
      check: await q1(`select c.relname t, con.conname n from pg_constraint con join pg_class c on c.oid = con.conrelid where c.relnamespace = 'public'::regnamespace and con.contype = 'c' order by 1, 2 limit 1`),
      fk: await q1(`select c.relname t, con.conname n from pg_constraint con join pg_class c on c.oid = con.conrelid where c.relnamespace = 'public'::regnamespace and con.contype = 'f' order by 1, 2 limit 1`),
      index: await q1(`select i.indexname n from pg_indexes i where i.schemaname = 'public' and not exists (select 1 from pg_constraint con where con.conname = i.indexname) order by 1 limit 1`),
      notnull: await q1(`select c.relname t, a.attname col from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and a.attnotnull and not a.attisdropped and not exists (select 1 from pg_index x where x.indrelid = c.oid and x.indisprimary and a.attnum = any (x.indkey)) order by 1, 2 limit 1`),
      dataTable: await q1(`select t from (values ('living_flats'), ('biz_expenses'), ('fnd_management_roles')) v(t) limit 1`),
    }
    rec('SETUP: the backup has an object of every kind to plant on', Object.values(pick).every(Boolean), JSON.stringify(Object.fromEntries(Object.entries(pick).map(([k, v]) => [k, !!v]))))
    const qi = core.qi
    const plants = [
      ['column-level grant removed (the R64 case)', 'privileges', `revoke ${pick.colGrant.p} (${qi(pick.colGrant.col)}) on public.${qi(pick.colGrant.t)} from authenticated`],
      ['table-level grant removed', 'privileges', `revoke select on public.${qi(pick.tblGrant.t)} from authenticated`],
      ['table-level grant widened (anon may delete)', 'privileges', `grant delete on public.${qi(pick.noAnonDelete.t)} to anon`],
      ['function execute widened to anon', 'privileges', `grant execute on function public.${pick.fnNoAnon.f.replace(/^public\./, '')} to anon`],
      ['function execute removed from authenticated', 'privileges', `revoke execute on function public.${pick.fnNoAnon.f.replace(/^public\./, '')} from authenticated, public`],
      ['RLS policy missing', 'policies', `drop policy ${qi(pick.policy.p)} on public.${qi(pick.policy.t)}`],
      ['RLS switched off on a table', 'tables', `alter table public.${qi(pick.rlsTable.t)} disable row level security`],
      ['security-definer function turned invoker', 'functions', `alter function public.${pick.definerSp.f.replace(/^public\./, '')} security invoker`],
      ['function search path widened', 'functions', `alter function public.${pick.definerSp.f.replace(/^public\./, '')} set search_path = public, pg_temp`],
      ['function owner changed', 'owners', `create role r64_planted_owner; alter function public.${pick.definerSp.f.replace(/^public\./, '')} owner to r64_planted_owner`],
      ['table owner changed', 'owners', `create role r64_planted_owner2; alter table public.${qi(pick.rlsTable.t)} owner to r64_planted_owner2`],
      ['view loses security_invoker (would read with its owner\'s rights)', 'views', `alter view public.${qi(pick.invokerView.v)} reset (security_invoker)`],
      ['trigger disabled', 'triggers', `alter table public.${qi(pick.trigger.t)} disable trigger ${qi(pick.trigger.g)}`],
      ['sequence position moved', 'sequences', `select setval('public.${qi(pick.seq.s)}', coalesce((select last_value from public.${qi(pick.seq.s)}), 1) + 1000)`],
      ['CHECK constraint missing', 'constraints', `alter table public.${qi(pick.check.t)} drop constraint ${qi(pick.check.n)}`],
      ['foreign key missing', 'constraints', `alter table public.${qi(pick.fk.t)} drop constraint ${qi(pick.fk.n)}`],
      ['index missing', 'indexes', `drop index public.${qi(pick.index.n)}`],
      ['column definition changed (NOT NULL dropped)', 'columns', `alter table public.${qi(pick.notnull.t)} alter column ${qi(pick.notnull.col)} drop not null`],
      ['default privileges widened', 'default_privileges', `alter default privileges for role postgres in schema public grant delete on tables to anon`],
      ['migration-history schema privilege widened', 'ops', `grant select on nivenxa_ops.migration_history to anon`],
    ]
    // setval is NOT transactional (run 2 found run 1's sequence plant had survived its rollback; kept as r64-planted-omissions.run2.cjs): the
    // position is read first and put back explicitly, and every plant is followed by a check that the copy compares as the baseline again
    const seqPos = await q1(`select last_value::text lv, is_called from public.${qi(pick.seq.s)}`)
    for (const [name, cat, sql] of plants) {
      await c.query('begin')
      try {
        await c.query(sql)
        const d = await newDiffs()
        rec(`PLANT ${name}: detected in "${cat}"`, (d[cat] || 0) > 0, JSON.stringify(d))
      } catch (e) { rec(`PLANT ${name}: planted`, false, e.code + ' ' + e.message) } finally {
        await c.query('rollback')
        if (cat === 'sequences') await c.query(`select setval('public.${qi(pick.seq.s)}', $1::bigint, $2)`, [seqPos.lv, seqPos.is_called])
        const left = await newDiffs(); if (Object.keys(left).length) rec(`PLANT ${name}: fully undone afterwards`, false, JSON.stringify(left))
      }
    }
    // data plants: the table fingerprint the export recorded
    for (const [name, table, sql] of [
      ['a table record changed', pick.dataTable.t, `update public.${pick.dataTable.t} set ${pick.dataTable.t === 'living_flats' ? 'flat_no = flat_no || \'x\'' : 'id = id'} where ctid = (select min(ctid) from public.${pick.dataTable.t})`],
      ['a table record deleted', 'biz_expense_documents', `delete from public.biz_expense_documents where ctid = (select min(ctid) from public.biz_expense_documents)`],
      ['a migration-history entry deleted', 'nivenxa_ops.migration_history', `delete from nivenxa_ops.migration_history where ctid = (select max(ctid) from nivenxa_ops.migration_history)`],
    ]) {
      await c.query('begin')
      try {
        await c.query('set local session_replication_role = replica') // past triggers and foreign keys: the plant itself must not be blocked
        const n = (await c.query(sql)).rowCount
        const info = manifest.tables[table] || (manifest.schemaTables || {})[table]
        const fp = await core.tableFingerprint(c, manifest, table)
        rec(`PLANT ${name} (${table}): the fingerprint no longer matches the backup`, n === 1 && fp !== info.md5, `rows ${n}`)
      } catch (e) { rec(`PLANT ${name}: planted`, false, e.code + ' ' + e.message) } finally { await c.query('rollback') }
    }
    // outside the public schema: auth users, identities and storage files (afterRestoreChecks), on a temporary COPY of the folder
    const T = fs.mkdtempSync(path.join(os.tmpdir(), 'r64-plant-')); copyDir(dir, T)
    const statusOf = async (d, pred) => { await c.query('begin'); try { await c.query('delete from auth.identities'); return (await core.afterRestoreChecks(c, d, manifest, proven)).filter(pred) } finally { await c.query('rollback') } }
    const clean = await statusOf(T, () => true)
    rec('AFTER-RESTORE baseline: auth users, identities and storage files PASS; storage configuration and role memberships CLASSIFIED; nothing NOT RECORDED',
      clean.filter((x) => /^(auth users|sign-in identities|storage files)/.test(x.name)).every((x) => x.status === 'PASS') && clean.filter((x) => x.status === 'CLASSIFIED').length === 2 && !clean.some((x) => x.status === 'NOT RECORDED' || x.status === 'FAIL'), JSON.stringify(clean.map((x) => x.status + ' ' + x.name.slice(0, 40))))
    {
      await c.query('begin')
      try {
        await c.query('delete from auth.identities'); await c.query('set local session_replication_role = replica')
        await c.query('delete from auth.users where id = (select id from auth.users order by id limit 1)')
        const r = await core.afterRestoreChecks(c, T, manifest, proven)
        rec('PLANT an auth user missing: auth users FAIL and its identity is reported orphaned', r.find((x) => x.name.startsWith('auth users')).status === 'FAIL' && r.find((x) => x.name.startsWith('sign-in identities')).status === 'FAIL', JSON.stringify(r.map((x) => x.status)))
      } finally { await c.query('rollback') }
    }
    const idf = path.join(T, 'data', 'auth_identities.ndjson'), idOrig = fs.readFileSync(idf, 'utf8')
    fs.writeFileSync(idf, idOrig.split('\n').filter(Boolean).slice(1).join('\n') + '\n')
    rec('PLANT a sign-in identity missing from the backup: identities FAIL', (await statusOf(T, (x) => x.name.startsWith('sign-in identities')))[0].status === 'FAIL')
    fs.writeFileSync(idf, idOrig)
    const sfile = Object.keys(manifest.files).find((k) => k.startsWith('storage/'))
    const sp = path.join(T, sfile), sOrig = fs.readFileSync(sp)
    fs.writeFileSync(sp, Buffer.concat([sOrig, Buffer.from('x')]))
    rec('PLANT a storage file altered: storage files FAIL (checksum)', (await statusOf(T, (x) => x.name.startsWith('storage files')))[0].status === 'FAIL')
    fs.rmSync(sp)
    rec('PLANT a storage file missing: storage files FAIL', (await statusOf(T, (x) => x.name.startsWith('storage files')))[0].status === 'FAIL')
    fs.writeFileSync(sp, sOrig)
    fs.rmSync(path.join(T, 'platform.json'))
    rec('PLANT the platform record missing: reported NOT RECORDED (never passed silently)', (await statusOf(T, (x) => /role memberships/.test(x.name)))[0].status === 'NOT RECORDED')
    // an older backup: inventory without "owners" and no identities file -> NOT RECORDED, not identical
    const src2 = { ...source }; delete src2.owners
    const cmpOld = inv.compareInventories(src2, await inv.inventory(c), 1e9)
    rec('OLDER BACKUP: an inventory without the owners category is reported not recorded (complete = false), not identical', cmpOld.complete === false && cmpOld.notRecorded.includes('owners'))
    fs.rmSync(T, { recursive: true, force: true })
    // platform record: the R52 comparison (pure, on two records)
    const pf = JSON.parse(fs.readFileSync(path.join(dir, 'platform.json'), 'utf8'))
    const cmpP = (a, b) => Object.keys(inv.PLATFORM_Q).flatMap((k) => [...a[k].filter((x) => !b[k].includes(x)).map((x) => `${k} missing ${x}`), ...b[k].filter((x) => !a[k].includes(x)).map((x) => `${k} extra ${x}`)])
    const pf2 = JSON.parse(JSON.stringify(pf)); pf2.role_memberships = pf2.role_memberships.filter((x) => !/^authenticated member=authenticator/.test(x))
    rec('PLATFORM (for R52): the record equals itself, and a missing role membership (authenticated -> authenticator) is reported', cmpP(pf, pf).length === 0 && cmpP(pf, pf2).length === 1, JSON.stringify(cmpP(pf, pf2)))
  } catch (e) { rec('UNEXPECTED ERROR', false, String((e && e.stack) || e).slice(0, 400)) }
  finally { await c.end().catch(() => {}) }
  const after = hashDir(dir)
  rec('the recovery point itself is unchanged (every file hash as before)', JSON.stringify(before) === JSON.stringify(after))
  const roles = new Client({ connectionString: BASE }); await roles.connect(); const left = (await roles.query("select count(*)::int n from pg_roles where rolname like 'r64_planted%'")).rows[0].n; await roles.end()
  rec('no planted role is left behind', left === 0, left)
  if (outFile) fs.writeFileSync(outFile, JSON.stringify({ at: new Date().toISOString(), backup: dir, passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results }, null, 1))
  console.log(`${results.filter((r) => r.ok).length}/${results.length} passed`)
})()

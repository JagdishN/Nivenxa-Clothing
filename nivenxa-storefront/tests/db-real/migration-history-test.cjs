/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Authoritative database-level migration history (nivenxa_ops.migration_history): bootstrap, identity, checksums, dependencies, append-only, atomicity. LOCAL ONLY (a throwaway database cloned from the local baseline template);
// never aimed at staging or production. Creating the table on staging is NOT authorised and this test cannot do it.
//   NIVENXA_TEST_PG_ADMIN_URL=postgres://postgres:<pw>@localhost:<port>/postgres NIVENXA_DB_SSL=0 node tests/db-real/migration-history-test.cjs [results.json]
const fs = require('fs'), os = require('os'), path = require('path')
const { Client } = require('pg')
const { runMigration, initHistory, sha256File } = require('../../scripts/ops/migrate.cjs')
const mm = require('../../scripts/lib/migration-manifest.cjs')
const ADMIN = process.env.NIVENXA_TEST_PG_ADMIN_URL
const TEMPLATE = process.env.NIVENXA_TEMPLATE_DB || 'nivenxa_baseline_production'
if (!ADMIN || !/@(localhost|127\.0\.0\.1)[:/]/.test(ADMIN)) { console.error('Set NIVENXA_TEST_PG_ADMIN_URL to a LOCAL PostgreSQL admin URL. Nothing was run.'); process.exit(2) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-'))
const results = []; let fails = 0
const rec = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: ok ? '' : String(detail) }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + String(detail).slice(0, 500))) }
const u = (db) => { const x = new URL(ADMIN); x.pathname = '/' + db; return x.toString() }
let n = 0
async function admin(sql) { const c = new Client({ connectionString: ADMIN }); await c.connect(); try { return await c.query(sql) } finally { await c.end() } }
async function fresh() { const name = 'mh_t' + (++n) + '_' + process.pid; await admin(`create database ${name} template ${TEMPLATE}`); return name }
async function q(db, sql, p) { const c = new Client({ connectionString: u(db) }); await c.connect(); try { return (await c.query(sql, p)).rows } finally { await c.end() } }
const pkgFile = (k) => path.join(mm.dir, mm.load().packages.find((p) => p.key === k).file)
const o = (db, k, extra = {}) => ({ file: pkgFile(k), sha256: sha256File(pkgFile(k)), packageKey: k, approvalRef: 'TEST-APPROVAL-0002', connection: { connectionString: u(db) }, auditDir: path.join(tmp, 'audit'), ...extra })

;(async () => {
  console.log('== Migration history bootstrap, identity, dependencies (local PostgreSQL) ==')
  const db = await fresh()
  rec('BEFORE BOOTSTRAP there is no history table, and a manifest run is REFUSED (fail closed): dependency checks need the durable history', (await q(db, "select to_regclass('nivenxa_ops.migration_history') is null as x"))[0].x && (await runMigration(o(db, '1'))).outcome === 'refused')
  await initHistory({ connection: { connectionString: u(db) }, approvalRef: 'TEST-APPROVAL-0002' }); await initHistory({ connection: { connectionString: u(db) }, approvalRef: 'TEST-APPROVAL-0002' })
  const cols = (await q(db, "select column_name from information_schema.columns where table_schema = 'nivenxa_ops' and table_name = 'migration_history'")).map((r) => r.column_name)
  rec('THE BOOTSTRAP IS IDEMPOTENT, CREATES THE FULL RECORD SHAPE (identifier, checksum, executor, timestamps, package, dependencies) AND FABRICATES NOTHING: the table is empty', ['run_id', 'file_name', 'sha256', 'executed_by', 'started_at', 'finished_at', 'package_key', 'requires', 'approval_ref', 'target'].every((c) => cols.includes(c)) && (await q(db, 'select count(*)::int n from nivenxa_ops.migration_history'))[0].n === 0, cols.join())
  const dep = await runMigration(o(db, '2'))
  rec('A DEPENDENCY IS ENFORCED: package 2 (needs package 1) is refused while package 1 is not recorded as committed with its manifest checksum', dep.outcome === 'refused' && /needs package 1/.test(dep.error), dep.error)
  const wrongFile = await runMigration({ ...o(db, '2'), file: pkgFile('3'), sha256: sha256File(pkgFile('3')) })
  rec('THE MANIFEST IS AUTHORITATIVE: the file of package 3 cannot be run as package 2 (refused)', wrongFile.outcome === 'refused' && /not the manifest file/.test(wrongFile.error), wrongFile.error)
  const badSha = await runMigration({ ...o(db, '1'), sha256: 'a'.repeat(64) })
  rec('THE APPROVED CHECKSUM STILL HAS TO MATCH THE FILE (the runner validation is not weakened): a wrong --sha256 is refused', badSha.outcome === 'refused' || badSha.outcome === 'invalid_script', badSha.outcome)
  const r1 = await runMigration(o(db, '1'))
  const h1 = (await q(db, "select package_key, requires, sha256, executed_by, status, started_at, finished_at, approval_ref from nivenxa_ops.migration_history where status = 'committed'"))[0]
  rec('PACKAGE 1 COMMITS AND THE HISTORY ROW IS WRITTEN IN THE SAME TRANSACTION: package key, exact manifest checksum, the executing database role, timestamps, approval reference and an empty dependency list', r1.outcome === 'committed' && h1 && h1.package_key === '1' && h1.sha256 === mm.load().packages[0].sha256 && h1.executed_by === 'postgres' && h1.requires.length === 0 && h1.finished_at >= h1.started_at && h1.approval_ref === 'TEST-APPROVAL-0002', J(h1) + ' ' + r1.error)
  const r2 = await runMigration(o(db, '2'))
  const h2 = (await q(db, "select requires from nivenxa_ops.migration_history where package_key = '2' and status = 'committed'"))[0]
  rec('WITH ITS DEPENDENCY RECORDED, PACKAGE 2 RUNS AND RECORDS ITS DEPENDENCY ON PACKAGE 1', r2.outcome === 'committed' && h2 && h2.requires.join() === '1', r2.error)
  const again = await runMigration(o(db, '2'))
  rec('THE SAME CHECKSUM CANNOT BE APPLIED TWICE (refused) unless an explicit re-run is requested', again.outcome === 'refused' && /already recorded as committed/.test(again.error), again.error)
  rec('THE HISTORY IS APPEND-ONLY (an update or a delete is refused even to the owner)', await (async () => { const c = new Client({ connectionString: u(db) }); await c.connect(); let a = null, b = null; try { await c.query("update nivenxa_ops.migration_history set approval_ref = 'x'") } catch (e) { a = e.code } try { await c.query('delete from nivenxa_ops.migration_history') } catch (e) { b = e.code } await c.end(); return a === '55000' && b === '55000' })())
  const priv = (await q(db, "select has_table_privilege('authenticated', 'nivenxa_ops.migration_history', 'SELECT') a, has_table_privilege('anon', 'nivenxa_ops.migration_history', 'SELECT') b, has_schema_privilege('authenticated', 'nivenxa_ops', 'USAGE') c"))[0]
  rec('CLIENTS CANNOT SEE OR TOUCH THE HISTORY', !priv.a && !priv.b && !priv.c)
  // atomic: a migration that fails writes NO committed row; a rolled-back row is recorded separately
  const bad = path.join(tmp, 'bad.sql'); fs.writeFileSync(bad, "create table public.mh_probe (x int);\ndo $$ begin raise exception 'injected'; end $$;\n")
  const before = (await q(db, "select count(*)::int n from nivenxa_ops.migration_history where status = 'committed'"))[0].n
  const rb = await runMigration({ file: bad, sha256: sha256File(bad), approvalRef: 'TEST-APPROVAL-0002', connection: { connectionString: u(db) }, auditDir: path.join(tmp, 'audit') })
  rec('ATOMIC: a failing migration leaves no table, no committed history row, and one rolled-back record with the executing role', rb.outcome === 'rolled_back' && (await q(db, "select to_regclass('public.mh_probe') is null as x"))[0].x && (await q(db, "select count(*)::int n from nivenxa_ops.migration_history where status = 'committed'"))[0].n === before && (await q(db, "select count(*)::int n from nivenxa_ops.migration_history where status = 'rolled_back' and executed_by = 'postgres'"))[0].n === 1, rb.error)
  const pending = await runMigration({ ...o(db, '3'), beforeCommit: async () => { throw new Error('simulated failure at the commit point') } })
  rec('ATOMIC AT THE COMMIT POINT: a failure just before COMMIT rolls back the migration and its history row together (package 3 is not recorded)', pending.outcome !== 'committed' && (await q(db, "select count(*)::int n from nivenxa_ops.migration_history where package_key = '3' and status = 'committed'"))[0].n === 0)
  // concurrent execution protection
  const holder = new Client({ connectionString: u(db) }); await holder.connect(); await holder.query('select pg_advisory_lock(7261903455)')
  const lockedRun = await runMigration(o(db, '3')); await holder.query('select pg_advisory_unlock(7261903455)'); await holder.end()
  rec('CONCURRENT EXECUTION IS REFUSED (the migration lock is held by another session): nothing runs', lockedRun.outcome === 'locked')
  await admin(`drop database if exists ${db} with (force)`)
  const out = process.argv[2]; if (out) fs.writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), engine: 'local PostgreSQL (not Supabase)', results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
  function J(x) { return JSON.stringify(x) }
})().catch((e) => { console.error(e); process.exit(1) })

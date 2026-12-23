/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Proves an export can be restored: loads it into a THROWAWAY database on a LOCAL PostgreSQL and compares row counts and a per-table
// fingerprint with the manifest, then (export v2 backups) every object, definition and privilege with the backup's inventory.
// Never restores into staging or production. Same restore steps as scripts/ops/restore-rehearsal.cjs (scripts/lib/restore-core.cjs).
//   NIVENXA_TEST_DATABASE_URL=postgres://postgres:...@localhost:PORT/postgres node scripts/ops/verify-export-local.cjs <export folder>
const fs = require('fs'), path = require('path')
const { Client } = require('pg')
const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
const core = require('../lib/restore-core.cjs')
const dir = process.argv[2]
if (!dir) { console.error('usage: node scripts/ops/verify-export-local.cjs <export folder>'); process.exit(2) }
const target = assertTestDatabaseTarget(process.env.NIVENXA_TEST_DATABASE_URL)
if (target.kind !== 'local') { console.error('Restore verification only runs on a LOCAL PostgreSQL.'); process.exit(3) }
;(async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const admin = new Client({ connectionString: process.env.NIVENXA_TEST_DATABASE_URL }); await admin.connect()
  await admin.query('drop database if exists restore_check with (force)'); await admin.query(`create database restore_check encoding 'UTF8' template template0`); await admin.end()
  const u = new URL(process.env.NIVENXA_TEST_DATABASE_URL); u.pathname = '/restore_check'
  const db = new Client({ connectionString: u.toString() }); await db.connect()
  let bad = 0
  const notProven = []
  let inv = null
  try {
    // Fingerprints were computed on a UTC server: force UTC here so timestamps print identically on any machine.
    await db.query("set timezone = 'UTC'")
    await db.query(core.PLATFORM_STUBS)
    const at = await core.checkAuthStubTypes(db, manifest)
    if (at) { console.log(`${at.differ.length ? 'FAIL' : 'PASS'} auth.users stand-in column types: ${at.checked - at.differ.length}/${at.checked}`); if (at.differ.length) bad++ }
    const au = path.join(dir, 'data', 'auth_users.ndjson')
    if (fs.existsSync(au)) { const lines = fs.readFileSync(au, 'utf8').split('\n').filter(Boolean); if (lines.length) await db.query(`insert into auth.users select * from jsonb_populate_recordset(null::auth.users, $1::jsonb)`, ['[' + lines.join(',') + ']']) }
    const st = await core.applyStructure(db, dir)
    console.log(`${st.failures.length ? 'FAIL' : 'PASS'} structure: ${st.ran} of ${st.total} DDL statements ran`)
    for (const f of st.failures.slice(0, 5)) console.log('  ' + f)
    if (st.failures.length) bad++
    await db.query('set session_replication_role = replica')   // load in any order; foreign keys are checked below
    for (const [t, info] of [...Object.entries(manifest.tables), ...Object.entries(manifest.schemaTables || {})]) {
      const lines = fs.readFileSync(path.join(dir, 'data', `${t}.ndjson`), 'utf8').split('\n').filter(Boolean)
      await core.loadTable(db, t, lines)
      const n = (await db.query(`select count(*)::int n from ${core.qualified(t)}`)).rows[0].n
      const m = await core.tableFingerprint(db, manifest, t)
      const ok = n === info.rows && m === info.md5
      if (!ok) bad++
      console.log(`${ok ? 'PASS' : 'FAIL'} ${t}: ${n}/${info.rows} rows${ok ? '' : ' (fingerprint mismatch)'}`)
    }
    await db.query('set session_replication_role = origin')
    await core.restoreSequences(db, manifest)
    const fk = await core.checkForeignKeys(db)
    console.log(`${fk.violations ? 'FAIL' : 'PASS'} foreign keys: ${fk.checked} checked, ${fk.violations} violating rows`)
    if (fk.violations) bad++
    inv = await core.compareWithBackupInventory(db, dir)
    if (inv) {
      for (const [k, v] of Object.entries(inv.categories)) {
        if (v.notRecorded) continue // reported once below, by afterRestoreChecks
        const ok = !v.missingCount && !v.extraCount
        console.log(`${ok ? 'PASS' : 'FAIL'} ${k}: ${v.restored}/${v.source}${ok ? '' : ` (${v.missingCount} missing, ${v.extraCount} extra)`}${v.reprinted.length ? ` (${v.reprinted.length} proven reprinted by PostgreSQL: ${v.reprinted.join(', ')})` : ''}`)
        if (!ok) { bad++; for (const x of [...v.missing.slice(0, 3).map((s) => '  missing ' + s), ...v.extra.slice(0, 3).map((s) => '  extra ' + s)]) console.log(x.slice(0, 200)) }
      }
    } else console.log('INFO no inventory.json (backup made before export v2): objects not compared')
    // CR-01: no access the source could not have granted
    const ua = await core.unexpectedAccess(db)
    console.log(`${ua.length ? 'FAIL' : 'PASS'} no unexpected access: ${ua.length} unexpected grant(s)`)
    for (const x of ua.slice(0, 5)) console.log('  ' + x.slice(0, 200))
    if (ua.length) bad++
    // outside the public schema: auth users and identities, storage files, Supabase-managed records (R64 audit)
    for (const x of await core.afterRestoreChecks(db, dir, manifest, inv)) {
      if (x.status === 'FAIL') bad++
      if (x.status !== 'PASS') notProven.push(x.name)
      console.log(`${x.status} ${x.name}${x.status === 'FAIL' && x.detail ? ` (${x.detail})` : ''}`)
    }
  } finally { await db.end() }
  console.log(bad ? `\n${bad} check(s) did NOT pass: the backup did not restore identically` : `\nrestore verified: structure, every table (rows and fingerprints), foreign keys and every recorded object identical`)
  if (notProven.length) console.log(`not proven by this local restore (see the NOT RECORDED / CLASSIFIED lines): ${notProven.length} item(s)`)
  process.exitCode = bad ? 1 : 0
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(e && e.message)); process.exit(2) })

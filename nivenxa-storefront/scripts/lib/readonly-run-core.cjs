/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// SHARED EXECUTION CORE of the controlled read-only runner. The production CLI (scripts/ops/production-readonly-run.cjs) and the staging validation
// harness (tests/staging/readonly-run-staging-validation.cjs) both call THIS function, so staging validation exercises the same connect, verify,
// execute, roll back and clean-up code that production would use. Only the PROFILE (which database is expected) differs, and the production CLI
// hard-codes the production profile: nothing here lets a caller point the production CLI at another database.
//
// Order: strict TLS connect -> BEGIN READ ONLY -> local timeouts -> independent target verification (inside the transaction) -> run once -> ALWAYS ROLLBACK -> disconnect.
// Exit codes: 0 ok, 1 connection or query error (rolled back, never retried), 4 target verification failed (script NOT run), 5 output too large (nothing written).
const fs = require('fs')
const { Client } = require('pg')
const { sanitise } = require('./conn-diagnostics.cjs')
const { checkReadOnlyScript } = require('./readonly-sql-guard.cjs')

const APP_NAME = 'nivenxa-readonly-run'
const MAX_ROWS = 20000
const MAX_BYTES = 5 * 1024 * 1024

/**
 * profile: { name, projectRef, expect: { publicTables, serverVersionPrefix, fnMd5, fnLen } }
 * opts: { sqlText, host, port, password, caPem, statementTimeout, lockTimeout, out, print, gate }
 * `gate` exists so a TEST can prove the DATABASE itself refuses writes when the static gate is bypassed; the production CLI never passes it.
 */
async function executeReadOnly(profile, opts) {
  const st = opts.statementTimeout || '15s'; const lk = opts.lockTimeout || '2s'
  const gate = (opts.gate || checkReadOnlyScript)(opts.sqlText)
  const summary = { target: `${profile.name} ${profile.projectRef}`, host: opts.host, port: opts.port, tls: 'strict (certificate and host name verified)', statementTimeout: st, lockTimeout: lk, gate: { functions: gate.functions } }
  if (!gate.ok) return { code: 3, summary: { ...summary, outcome: 'REFUSED by the read-only gate: ' + gate.problems.join('; ') + '. Nothing was run.' } }
  if (opts.port !== 5432) return { code: 3, summary: { ...summary, outcome: 'REFUSED: only the session pooler (port 5432) is allowed. Nothing was run.' } }
  const user = 'postgres.' + profile.projectRef
  const c = new Client({ host: opts.host, port: opts.port, database: 'postgres', user, password: opts.password, application_name: APP_NAME, ssl: { ca: opts.caPem, rejectUnauthorized: true }, connectionTimeoutMillis: 15000 })
  c.on('error', () => { /* a dropped idle connection must not crash the process; the query path reports its own errors */ })
  try { await c.connect() } catch (err) { return { code: 1, summary: { ...summary, outcome: 'connection failed (no retry): ' + sanitise(String(err.message)).slice(0, 160) + (err.code ? ' [' + err.code + ']' : '') } } }
  let code = 0
  try {
    await c.query('begin read only')
    await c.query("set local timezone = 'UTC'")
    await c.query(`set local statement_timeout = '${st}'`)
    await c.query(`set local lock_timeout = '${lk}'`)
    await c.query("set local idle_in_transaction_session_timeout = '60s'")
    const id = (await c.query("select current_database() db, current_user u, current_setting('transaction_read_only') ro, current_setting('server_version') v, (select count(*)::int from information_schema.tables where table_schema='public' and table_type='BASE TABLE') t")).rows[0]
    const fb = (await c.query("select md5(replace(prosrc, chr(13), '')) m, length(replace(prosrc, chr(13), ''))::int l from pg_proc where pronamespace = 'public'::regnamespace and proname = 'chess_ai_rate_limit_increment' limit 1")).rows[0]
    const x = profile.expect
    // The database cannot tell us its own project reference, so identity rests on several independent facts together: database, role, read-only mode, server version, table count and the exact body of one known function.
    const checks = { database: id.db === 'postgres', role: id.u === 'postgres', readOnlyTransaction: id.ro === 'on', serverVersion: String(id.v).startsWith(x.serverVersionPrefix), publicTables: id.t === x.publicTables, fnBodyMd5: !!fb && fb.m === x.fnMd5, fnLength: !!fb && fb.l === x.fnLen }
    const verified = Object.values(checks).every(Boolean)
    summary.targetVerification = { checks, observed: { publicTables: id.t, serverVersion: id.v }, expected: { publicTables: x.publicTables, serverVersionPrefix: x.serverVersionPrefix }, verified }
    if (!verified) { code = 4; summary.outcome = 'TARGET VERIFICATION FAILED: the script was NOT run' } else {
      const t0 = Date.now()
      // A NAMED statement forces the extended protocol, which accepts exactly ONE command: a script such as `select 1; commit; ...` is refused by the server,
      // so even if the static gate were bypassed the script cannot end the READ ONLY transaction and continue outside it.
      const r = await c.query({ name: 'nivenxa_ro_script', text: opts.sqlText })
      summary.elapsedMs = Date.now() - t0; summary.rowCount = r.rows.length; summary.columns = r.fields.map((f) => f.name)
      const payload = JSON.stringify({ ...summary, at: new Date().toISOString(), rows: r.rows }, null, 2)
      if (r.rows.length > MAX_ROWS || Buffer.byteLength(payload) > MAX_BYTES) { code = 5; summary.outcome = `OUTPUT TOO LARGE (${r.rows.length} rows, ${Buffer.byteLength(payload)} bytes; limits ${MAX_ROWS} rows / ${MAX_BYTES} bytes): nothing was written or printed` } else {
        // 'wx': never overwrite an existing file; 0600: owner only.
        if (opts.out) fs.writeFileSync(opts.out, payload, { flag: 'wx', mode: 0o600 })
        summary.outcome = 'completed; transaction will be rolled back'; summary.resultFile = opts.out || null
        if (opts.print) summary.rows = r.rows
      }
    }
  } catch (err) {
    code = 1
    summary.outcome = 'ERROR (rolled back, NOT retried): ' + sanitise(String(err.message)).slice(0, 220) + (err.code ? ' [' + err.code + ']' : '')
    summary.sqlstate = err.code || null
  } finally {
    summary.rollback = await c.query('rollback').then(() => 'done', () => 'not needed (connection ended)')
    await c.end().catch(() => {})
  }
  return { code, summary }
}

module.exports = { executeReadOnly, APP_NAME, MAX_ROWS, MAX_BYTES }

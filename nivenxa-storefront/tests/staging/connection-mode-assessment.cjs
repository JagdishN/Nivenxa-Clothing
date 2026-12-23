/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-025: which Supabase connection mode can safely carry a migration? An EVIDENCE-GATHERING assessment against the ACTUAL staging project.
// It does NOT enable the transaction pooler anywhere: the runner keeps refusing port 6543 by default. The one runner experiment in transaction mode
// passes the explicit experiment flag only inside this script, to observe (not to make a test pass) what would go wrong.
//   npm run staging:connection-modes
const fs = require('fs')
const os = require('os')
const dns = require('dns').promises
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { runMigration, sha256File } = require(path.join(REPO, 'scripts', 'ops', 'migrate.cjs'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { markValidated } = require(path.join(REPO, 'scripts', 'lib', 'validation-marker.cjs'))

const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_user || '').endsWith(REF)) { console.error('REFUSED: staging project only, through the launcher. Nothing was run.'); process.exit(3) }
const ssl = tlsOptions(e, e.SUPABASE_host).ssl
const mk = (port, host = e.SUPABASE_host, user = e.SUPABASE_user) => ({ host, port, database: e.SUPABASE_database || 'postgres', user, password: e.SUPABASE_DB_PASSWORD, ssl, connectionTimeoutMillis: 15000 })
const OUT = path.resolve(REPO, '..', '..', 'Stage1-Reports', 'D1-Release', 'staging-connection-mode-assessment.json')
const TESTKEY = 7261903499 // a test-only advisory key, never the migration key
const rows = []
const note = (mode, test, observed, verdict) => { rows.push({ mode, test, observed, verdict }); console.log(`[${mode}] ${verdict.padEnd(9)} ${test}: ${observed}`) }
const safe = async (fn) => { try { return await fn() } catch (err) { return { error: sanitise(err.code ? err.code + ' ' + err.message : err.message).slice(0, 140) } } }

/** Many clients interleave on the same pooler. A session pooler keeps each client on ONE backend; a transaction pooler may not. */
async function stress(mode, port, n = 24, iters = 20, extra = {}) {
  const clients = []
  for (let i = 0; i < n; i++) clients.push(new Client(mk(port, extra.host, extra.user)))
  const conn = await Promise.all(clients.map((c) => c.connect().then(() => null, (err) => sanitise(err.code ? err.code + ' ' + err.message : err.message).slice(0, 90))))
  const connectErrors = conn.filter(Boolean)
  const live = clients.filter((_, i) => !conn[i])
  const stats = { clients: n, connected: live.length, clientsWithBackendChange: 0, clientsLostSessionState: 0, lostAdvisoryLock: 0, queryErrors: 0 }
  await Promise.all(live.map(async (c, i) => {
    const pids = new Set(); let lost = false; let lockGot = false; let err = false
    try {
      await c.query("set application_name = $1".replace('$1', "'nxm-" + i + "'")); await c.query('create temp table nxm_s (x int)')
      lockGot = (await c.query('select pg_try_advisory_lock($1) g', [TESTKEY + 1 + i])).rows[0].g
      for (let k = 0; k < iters; k++) {
        await new Promise((res) => setTimeout(res, Math.floor(Math.random() * 25)))
        pids.add((await c.query('select pg_backend_pid() p')).rows[0].p)
        const st = (await c.query("select current_setting('application_name') a, to_regclass('pg_temp.nxm_s') is not null t")).rows[0]
        if (st.a !== 'nxm-' + i || !st.t) lost = true
      }
      const rel = (await c.query('select pg_advisory_unlock($1) r', [TESTKEY + 1 + i])).rows[0].r
      if (lockGot && !rel) stats.lostAdvisoryLock++
    } catch { err = true }
    if (err) stats.queryErrors++
    if (pids.size > 1) stats.clientsWithBackendChange++
    if (lost) stats.clientsLostSessionState++
  }))
  await Promise.all(live.map((c) => c.end().catch(() => {})))
  const adm = new Client(mk(5432)); await safe(async () => { await adm.connect(); const leaked = await adm.query("select pid from pg_locks where locktype='advisory' and ((classid::bigint << 32) | objid::bigint) between $1 and $2", [TESTKEY + 1, TESTKEY + n]); stats.leakedAdvisoryLocksAfter = leaked.rows.length; for (const r of leaked.rows) await adm.query('select pg_terminate_backend($1)', [r.pid]) }); await adm.end().catch(() => {})
  const bad = stats.clientsWithBackendChange + stats.clientsLostSessionState + stats.lostAdvisoryLock + (stats.leakedAdvisoryLocksAfter || 0)
  note(mode, n + ' clients interleaving x ' + iters + ' statements each (contention test)', JSON.stringify(stats) + (connectErrors.length ? ' | connect errors: ' + connectErrors[0] + ' (x' + connectErrors.length + ')' : ''), bad === 0 && !connectErrors.length && !stats.queryErrors ? 'OK' : (bad ? 'UNSAFE' : 'LIMITED'))
}

async function assess(mode, port, extra = {}) {
  // a: backend stability across consecutive autocommit statements
  let c = new Client(mk(port, extra.host, extra.user)); const a = await safe(async () => { await c.connect(); const pids = new Set(); for (let i = 0; i < 12; i++) pids.add((await c.query('select pg_backend_pid() p')).rows[0].p); return pids.size })
  if (a.error) { note(mode, 'connect', a.error, 'UNREACHABLE'); await c.end().catch(() => {}); return false }
  note(mode, 'backend stays the same across 12 consecutive statements', a + ' distinct backend(s)', a === 1 ? 'OK' : 'UNSAFE')
  // b: one explicit transaction keeps a temp table (ON COMMIT DROP)
  const b = await safe(async () => { await c.query('begin'); await c.query('create temp table nxm_b on commit drop as select 7 v'); const v = (await c.query('select v from nxm_b')).rows[0].v; await c.query('commit'); return v })
  note(mode, 'temp table ON COMMIT DROP readable inside one explicit transaction', b.error || 'v=' + b, b === 7 ? 'OK' : 'UNSAFE')
  // c: session-scoped state across statements (temp table, SET)
  const cc = await safe(async () => { await c.query('create temp table nxm_c (x int)'); await c.query("set application_name = 'nxm-assess'"); const r1 = await c.query("select current_setting('application_name') a"); const r2 = await c.query("select to_regclass('pg_temp.nxm_c') is not null as t"); return { app: r1.rows[0].a, temp: r2.rows[0].t } })
  note(mode, 'session state (temp table, SET) persists across statements', cc.error || JSON.stringify(cc), cc.temp === true && cc.app === 'nxm-assess' ? 'OK' : 'UNSAFE')
  // d: session-level advisory lock: acquired, still held on the next statement, released by the same session
  const d = await safe(async () => { const got = (await c.query('select pg_try_advisory_lock($1) g', [TESTKEY])).rows[0].g; const held = (await c.query("select count(*)::int n from pg_locks where locktype='advisory' and ((classid::bigint << 32) | objid::bigint) = $1 and pid = pg_backend_pid()", [TESTKEY])).rows[0].n; const rel = (await c.query('select pg_advisory_unlock($1) r', [TESTKEY])).rows[0].r; return { got, heldByThisBackend: held, released: rel } })
  note(mode, 'session advisory lock is held by the SAME backend on the next statement and releasable', d.error || JSON.stringify(d), d.got && d.heldByThisBackend === 1 && d.released ? 'OK' : 'UNSAFE')
  // e: ownership of the transaction id across a lost connection
  const f = await safe(async () => { await c.query('begin'); const x = (await c.query('select pg_current_xact_id()::text x')).rows[0].x; await c.query('commit'); const c2 = new Client(mk(port, extra.host, extra.user)); await c2.connect(); const s = (await c2.query('select pg_xact_status($1::text::xid8) s', [x])).rows[0].s; await c2.end(); return s })
  note(mode, 'pg_xact_status of an earlier transaction readable from a NEW connection (ambiguous-commit reconciliation)', f.error || f, f === 'committed' ? 'OK' : 'UNSAFE')
  await c.end().catch(() => {})
  // cleanup of any leaked test lock (only our TESTKEY): terminate the backend that holds it, using the session pooler
  const adm = new Client(mk(5432)); await safe(async () => { await adm.connect(); const leaked = await adm.query("select pid from pg_locks where locktype='advisory' and ((classid::bigint << 32) | objid::bigint) = $1", [TESTKEY]); for (const r of leaked.rows) await adm.query('select pg_terminate_backend($1)', [r.pid]); if (leaked.rows.length) note(mode, 'clean-up', 'a leaked TEST advisory lock (test key only) was found and its backend terminated', 'LEAKED') }); await adm.end().catch(() => {})
  return true
}

;(async () => {
  console.log('== connection-mode assessment on ACTUAL Supabase staging (' + REF + ') ==')
  await assess('session pooler 5432', 5432)
  await stress('session pooler 5432', 5432)
  await assess('transaction pooler 6543', 6543)
  await stress('transaction pooler 6543', 6543)

  // direct connection: DNS and reachability (the free plan direct host is IPv6-only)
  const dh = 'db.' + REF + '.supabase.co'
  const addrs = await dns.lookup(dh, { all: true }).catch((err) => err.code)
  note('direct db.<ref>.supabase.co:5432', 'address family the OS resolver returns for the direct host', Array.isArray(addrs) ? addrs.map((x) => 'IPv' + x.family).join(',') : String(addrs), Array.isArray(addrs) && addrs.every((x) => x.family === 6) ? 'IPv6-ONLY' : 'INFO')
  if (await assess('direct 5432', 5432, { host: dh, user: 'postgres' })) await stress('direct 5432', 5432, 12, 20, { host: dh, user: 'postgres' })

  // the runner itself in transaction mode: an OBSERVATION with the explicit experiment flag (default stays refused)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxm-'))
  const f = path.join(tmp, 'tx_mode.sql'); fs.writeFileSync(f, '-- ' + Date.now() + '\nbegin;\ncreate schema if not exists nx025_probe;\ncreate temp table nxm_t on commit drop as select 1 v;\ndo $$ begin perform 1 from nxm_t; end $$;\ncreate table if not exists nx025_probe.txmode_t (id int);\ncommit;\n')
  const r = await runMigration({ file: f, sha256: sha256File(f), approvalRef: 'STAGING-VALIDATION-2026-12-04', expectRef: REF, connection: mk(6543), auditDir: path.resolve(REPO, '..', '..', 'Stage1-Reports', 'Migration-Audit', 'staging-connection-mode'), allowTransactionPooler: true }, e)
  note('transaction pooler 6543', 'the RUNNER (experiment flag set only here): outcome', r.outcome + (r.error ? ' | ' + r.error.slice(0, 120) : '') + ' | advisory-lock held at the end by a leaked session? see next line', r.outcome === 'committed' ? 'WORKED' : 'FAILED')
  const adm = new Client(mk(5432)); await adm.connect()
  const leak = await adm.query("select pid from pg_locks where locktype='advisory' and ((classid::bigint << 32) | objid::bigint) = 7261903455")
  note('transaction pooler 6543', 'migration advisory lock left held after the runner finished', leak.rows.length + ' lock(s)', leak.rows.length === 0 ? 'OK' : 'LEAKED')
  for (const x of leak.rows) await adm.query('select pg_terminate_backend($1)', [x.pid])
  await adm.query('drop schema if exists nx025_probe cascade'); await adm.end(); fs.rmSync(tmp, { recursive: true, force: true })

  fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), target: 'ACTUAL Supabase staging ' + REF, rows }, null, 2))
  markValidated('connection-mode-assessment', { rows: rows.length })
  console.log('\nassessment recorded (not a pass/fail suite): see verdict column; the runner default is unchanged (6543 refused).')
})().catch((err) => { console.error('ERR', sanitise(err && err.message)); process.exit(2) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NIVENXA controlled migration runner (finding NXP-025). PROPOSED: reviewed and tested locally; NOT approved for production use.
//
// WHY: on 4 Dec 2026 the Supabase SQL editor did not run the D1.1A script as one transaction (a temporary table created ON COMMIT DROP had
// vanished by the final assertion block). A runner that owns ONE connection and ONE transaction removes that uncertainty.
//
// WHAT IT GUARANTEES (each is exercised by tests/db-real/migration-runner-test.cjs):
//   * ONE dedicated connection for the whole run; the runner (not the SQL file) owns BEGIN / COMMIT / ROLLBACK. A leading `begin;` and a
//     trailing `commit;` in the file are recognised and removed; any other transaction control, CONCURRENTLY, VACUUM, ALTER SYSTEM or
//     database-level statement makes the runner REFUSE the file before connecting.
//   * The file's SHA-256 must equal the approved value. Production needs the target guard's written-approval variables AND an approval
//     reference that matches --approval-ref AND --expect-ref equal to the project reference seen in the connection. Blocked by default.
//   * Pre-execution verification (read-only), then the migration, then the post-verification INSIDE the same transaction: COMMIT happens only
//     if that verification says PASS. Any SQL error, failed assertion or failed verification => ROLLBACK. No automatic retry, ever.
//   * If the connection is lost while COMMIT is in flight the outcome is AMBIGUOUS: the runner reconnects and asks the server for the status
//     of its own transaction (pg_xact_status) and reports committed / rolled back / unknown. It never retries.
//   * HOSTED databases (CR-08, 19 Dec 2026): a run needs --package with a known package identifier AND an open written approval for that package,
//     checksum, project and approval reference in supabase/proposed/hosted-package-register.json. Test files, files outside supabase/, unknown or
//     unapproved packages, --no-history and an unapproved --allow-rerun are refused before connecting (a dry run included). Local databases are unchanged.
//   * Audit evidence (JSON, no credentials) is written outside the repository: file, SHA-256, target reference, versions, timings, transaction
//     id, outcome, pre/post verification verdicts.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { Client } = require('pg')
const guard = require('../lib/target-guard.cjs')
const { sanitise, tlsOptions, modeOf, loadCa } = require('../lib/conn-diagnostics.cjs')

const RUNNER_VERSION = '2'
const LOCK_KEY = '7261903455' // advisory-lock key shared by every NIVENXA migration run: only ONE run at a time per database

// Exit codes: 0 committed/dry-run ok; 1 rolled back (SQL or verification failure); 2 missing/empty/invalid script or usage; 3 refused by policy; 4 AMBIGUOUS outcome (manual reconciliation); 5 another run holds the lock.
const EXIT = { committed: 0, dry_run_ok: 0, rolled_back: 1, invalid_script: 2, refused: 3, ambiguous_committed: 4, ambiguous_rolled_back: 4, ambiguous_unknown: 4, locked: 5 }

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]']

/** Replace comments, string literals and dollar-quoted bodies with spaces (same length) so statement scanning cannot be fooled by text inside them. */
function mask(sql) {
  const out = sql.split('')
  let i = 0
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' ' }
  while (i < sql.length) {
    const c = sql[i]
    const n = sql[i + 1]
    if (c === '-' && n === '-') { let j = sql.indexOf('\n', i); if (j < 0) j = sql.length; blank(i, j); i = j; continue }
    if (c === '/' && n === '*') { let depth = 1; let j = i + 2; while (j < sql.length && depth) { if (sql[j] === '/' && sql[j + 1] === '*') { depth++; j += 2 } else if (sql[j] === '*' && sql[j + 1] === '/') { depth--; j += 2 } else j++ } blank(i, j); i = j; continue }
    if (c === "'") { let j = i + 1; while (j < sql.length) { if (sql[j] === "'" && sql[j + 1] === "'") j += 2; else if (sql[j] === "'") { j++; break } else j++ } blank(i, j); i = j; continue }
    if (c === '"') { let j = i + 1; while (j < sql.length && sql[j] !== '"') j++; blank(i, j + 1); i = j + 1; continue }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 80))
      if (m) { const tag = m[0]; const j = sql.indexOf(tag, i + tag.length); if (j < 0) throw new Error('unterminated dollar-quoted string'); blank(i, j + tag.length); i = j + tag.length; continue }
    }
    i++
  }
  return out.join('')
}

/** Split into top-level statements using the masked text for boundaries and the original for content. */
function statements(sql) {
  const m = mask(sql)
  const list = []
  let start = 0
  for (let i = 0; i < m.length; i++) if (m[i] === ';') { list.push({ start, end: i + 1, masked: m.slice(start, i).trim().toLowerCase().replace(/\s+/g, ' ') }); start = i + 1 }
  const tail = m.slice(start).trim()
  if (tail) list.push({ start, end: sql.length, masked: tail.toLowerCase().replace(/\s+/g, ' ') })
  return list
}

/** Validates transaction control and returns the body the runner will execute inside ITS transaction. Throws (message = reason) when not acceptable. */
function prepareBody(sql) {
  const list = statements(sql)
  if (!list.length) throw new Error('the file contains no statements')
  const isBegin = (s) => /^(begin|start transaction)( work| transaction)?$/.test(s)
  const isCommit = (s) => /^(commit|end)( work| transaction)?$/.test(s)
  let first = 0
  let last = list.length - 1
  if (isBegin(list[0].masked)) first = 1
  if (last >= first && isCommit(list[last].masked)) last--
  const bodyStatements = list.slice(first, last + 1)
  for (const s of bodyStatements) {
    const t = s.masked
    if (isBegin(t) || isCommit(t) || /^(rollback|abort)( work| transaction)?( and (no )?chain)?$/.test(t) || /^prepare transaction\b/.test(t) || /^(commit|rollback) prepared\b/.test(t)) throw new Error('refused: the file contains transaction control other than one leading BEGIN and one trailing COMMIT (found: ' + t.slice(0, 40) + ')')
    if (/\bconcurrently\b/.test(t)) throw new Error('refused: a CONCURRENTLY statement cannot run inside a transaction')
    if (/^vacuum\b/.test(t) || /^alter system\b/.test(t) || /^(create|drop) database\b/.test(t) || /^(create|drop) tablespace\b/.test(t) || /^cluster\b/.test(t)) throw new Error('refused: statement not allowed inside a transaction block (' + t.slice(0, 30) + ')')
  }
  if (!bodyStatements.length) throw new Error('the file contains no statements besides BEGIN/COMMIT')
  const from = bodyStatements[0].start
  const to = bodyStatements[bodyStatements.length - 1].end
  return { body: sql.slice(from, to), statementCount: bodyStatements.length, hadBegin: first === 1, hadCommit: last < list.length - 1 }
}

function redact(msg, secrets = [], env = process.env) {
  let m = String(msg)
  for (const x of secrets) if (x && String(x).length > 3) m = m.split(String(x)).join('<redacted>')
  return sanitise(m, env)
}

function sha256File(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }

/** Reads a script that must exist, be non-empty and (when an approved hash is given) match it. Throws an error with .invalidScript = true. */
function loadScript(file, label, approvedSha) {
  let buf
  try { buf = fs.readFileSync(file) } catch { const e = new Error(label + ' is missing or unreadable'); e.invalidScript = true; throw e }
  if (!buf.length || !buf.toString('utf8').trim()) { const e = new Error(label + ' is EMPTY'); e.invalidScript = true; throw e }
  const sha = crypto.createHash('sha256').update(buf).digest('hex')
  if (approvedSha !== undefined && (!/^[0-9a-f]{64}$/i.test(String(approvedSha || '')) || sha.toLowerCase() !== String(approvedSha).toLowerCase())) { const e = new Error(label + ' SHA-256 does not equal the approved value (a ' + label + ' SHA-256 is required)'); e.refused = true; throw e }
  return { text: buf.toString('utf8'), sha }
}

function verdictOf(rows) {
  const r = (rows || []).find((x) => Number(x.seq) === 0)
  return r ? { status: String(r.status), detail: String(r.detail || '') } : { status: 'NO_VERDICT_ROW', detail: '' }
}

/** Runs a read-only verification (one SELECT) in its own READ ONLY transaction on the given client, or inside the caller's transaction. */
async function runVerification(client, sql, inTxn) {
  if (!inTxn) { await client.query("set timezone = 'UTC'"); await client.query('begin read only') }
  try {
    const res = await client.query(sql)
    const last = Array.isArray(res) ? res[res.length - 1] : res
    return { verdict: verdictOf(last.rows), rows: last.rows.map((r) => ({ seq: r.seq, check: r.check_name, status: r.status, detail: r.detail })) }
  } finally { if (!inTxn) await client.query('rollback').catch(() => {}) }
}

function identityOf(opts) {
  const url = opts.connection.connectionString ? new URL(opts.connection.connectionString) : null
  const host = url ? url.hostname : opts.connection.host
  const user = url ? decodeURIComponent(url.username) : opts.connection.user
  const port = String(url ? url.port || 5432 : opts.connection.port || 5432)
  return { host, user, port, ref: guard.refOf(host) || guard.refOf(user) }
}

/** Pre-connection policy. Returns {target,...} or throws an Error (message = reason). Nothing here connects. */
function checkPolicy(opts, env) {
  const id = identityOf(opts)
  if (!opts.sha256 || !/^[0-9a-f]{64}$/i.test(opts.sha256)) throw new Error('--sha256 (the approved 64-hex SHA-256 of the file) is required')
  if (!opts.approvalRef || String(opts.approvalRef).length < 8) throw new Error('--approval-ref (the owner approval reference, 8+ characters) is required')
  if (id.port === '6543' && !opts.allowTransactionPooler) throw new Error('refused: port 6543 is the transaction pooler; use the session pooler (5432) or a direct connection so one session carries the whole transaction')
  const local = LOCAL_HOSTS.includes(id.host)
  if (!local && !(opts.connection.ssl && opts.connection.ssl.rejectUnauthorized === true)) throw new Error('refused: TLS certificate verification must be ON for a remote database (set SUPABASE_CA_CERT_FILE); the runner never disables it')
  if (id.ref) {
    if (!opts.expectRef || opts.expectRef.toLowerCase() !== id.ref) throw new Error('refused: --expect-ref must equal the project reference seen in the connection (' + id.ref + ')')
    if (guard.PRODUCTION_REFS.includes(id.ref)) {
      if (env.NIVENXA_ALLOW_PRODUCTION_WRITE !== 'I_HAVE_WRITTEN_APPROVAL' || String(env.NIVENXA_PRODUCTION_APPROVAL_REF || '') !== String(opts.approvalRef)) throw new Error('refused: PRODUCTION is blocked by default (needs NIVENXA_ALLOW_PRODUCTION_WRITE=I_HAVE_WRITTEN_APPROVAL and NIVENXA_PRODUCTION_APPROVAL_REF equal to --approval-ref)')
      return { target: 'production', mode: modeOf(id.host, id.port), ...id }
    }
    if (env.NIVENXA_TARGET !== 'staging') throw new Error('refused: project ' + id.ref + ' is not declared as staging (NIVENXA_TARGET=staging)')
    return { target: 'staging', mode: modeOf(id.host, id.port), ...id }
  }
  if (!local) throw new Error('refused: the host is neither localhost nor a recognised Supabase project')
  return { target: 'local', mode: 'local', ...id }
}

const SUPABASE_DIR = path.resolve(__dirname, '..', '..', 'supabase')
const REGISTER = path.join(SUPABASE_DIR, 'proposed', 'hosted-package-register.json')
const TEST_FILE = /(^|[\\/])(tests?|test-results|scratchpad|te?mp)[\\/]|(^|[\\/])(syn_|tx_mode|failure_|verification_gate_|mh_|bad|probe|fixture)[^\\/]*$|\.(tmp|test|spec)\./i
/** CR-08: what may run on a hosted database. Returns the package entry or throws. Nothing here connects. `opts.register` (tests) counts only for a dry run. */
function hostedPackage(opts, pol, sha) {
  const file = path.resolve(opts.file)
  if (TEST_FILE.test(path.relative(SUPABASE_DIR, file))) throw new Error('refused: a test-only file never runs on a hosted database (' + path.basename(file) + ')')
  if (!opts.packageKey) throw new Error('refused: a hosted database needs --package with an approved package identifier')
  if (opts.noHistory) throw new Error('refused: --no-history is for local tests only')
  const register = opts.dryRun && opts.register ? opts.register : JSON.parse(fs.readFileSync(REGISTER, 'utf8'))
  const mm = require('../lib/migration-manifest.cjs')
  const inManifest = mm.load().packages.find((p) => p.key === opts.packageKey), own = register.packages.find((p) => p.key === opts.packageKey)
  if (own && !own.file) throw new Error('refused: ' + own.key + ' is not a file package (use --init-history)')
  const entry = inManifest ? { key: inManifest.key, path: path.join(mm.dir, inManifest.file), sha256: inManifest.sha256 } : own && { key: own.key, path: path.join(SUPABASE_DIR, own.file), sha256: own.sha256 }
  if (!entry) throw new Error('refused: ' + opts.packageKey + ' is not a known package identifier')
  if (path.resolve(entry.path).toLowerCase() !== file.toLowerCase()) throw new Error('refused: the file is not the registered file of package ' + entry.key)
  if (entry.sha256 !== sha) throw new Error('refused: the file checksum differs from the registered checksum of package ' + entry.key)
  approvalFor(register, opts, pol, entry.key, sha)
  return entry
}
/** The open written approval for exactly this package, checksum, target, project and reference. */
function approvalFor(register, opts, pol, key, sha) {
  const a = register.approvals.find((x) => x.state === 'open' && x.package === key && x.sha256 === sha && x.target === pol.target && x.projectRef === pol.ref && x.approvalRef === opts.approvalRef)
  if (!a) throw new Error('refused: package ' + key + ' has no open owner approval for this ' + pol.target + ' project, checksum and approval reference (hosted-package-register.json)')
  if (opts.allowRerun && a.allowRerun !== true) throw new Error('refused: the approval of package ' + key + ' does not cover --allow-rerun')
  return a
}

function writeAudit(opts, record) {
  const dir = opts.auditDir
  if (!dir) return null
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(dir, stamp + '-' + path.basename(opts.file) + '.audit.json')
  fs.writeFileSync(file, JSON.stringify(record, null, 2))
  fs.appendFileSync(path.join(dir, 'migration-history.jsonl'), JSON.stringify({ at: record.finishedAtUtc, runId: record.runId, file: path.basename(opts.file), sha256: record.sha256, target: record.target, ref: record.ref, outcome: record.outcome }) + '\n')
  return file
}

function newClient(opts) {
  const c = opts.clientFactory ? opts.clientFactory() : new Client(opts.connection.connectionString ? { connectionString: opts.connection.connectionString, ...(opts.connection.ssl ? { ssl: opts.connection.ssl } : {}) } : opts.connection)
  c.on('error', () => {}) // a dropped connection must surface through the pending query, not as an unhandled event
  return c
}

const HISTORY_DDL = `create schema if not exists nivenxa_ops;
revoke all on schema nivenxa_ops from public, anon, authenticated;
create table if not exists nivenxa_ops.migration_history (
  run_id uuid primary key,
  file_name text not null,
  sha256 text not null,
  approval_ref text not null,
  target text not null,
  project_ref text,
  status text not null check (status in ('committed', 'rolled_back', 'refused', 'ambiguous')),
  error text,
  pg_version text,
  runner_version text,
  transaction_id text,
  started_at timestamptz not null,
  finished_at timestamptz not null default now()
);
alter table nivenxa_ops.migration_history add column if not exists executed_by text, add column if not exists package_key text, add column if not exists requires text[];
create or replace function nivenxa_ops.migration_history_immutable() returns trigger language plpgsql as $f$ begin raise exception 'the migration history is append-only' using errcode = '55000'; end $f$;
drop trigger if exists migration_history_immutable on nivenxa_ops.migration_history;
create trigger migration_history_immutable before update or delete on nivenxa_ops.migration_history for each row execute function nivenxa_ops.migration_history_immutable();
alter table nivenxa_ops.migration_history enable row level security;
revoke all on table nivenxa_ops.migration_history from public, anon, authenticated;
revoke all on function nivenxa_ops.migration_history_immutable() from public, anon, authenticated;`

/** Creates the durable history table (explicit, separate step; it is itself a schema change and obeys the same policy). Idempotent. */
async function initHistory(opts, env = process.env) {
  const pol = checkPolicy({ ...opts, sha256: opts.sha256 || 'a'.repeat(64) }, env)
  // on a hosted database the history table is itself a package ("history-bootstrap", checksum of HISTORY_DDL) and needs its own approval
  if (pol.target !== 'local') approvalFor(JSON.parse(fs.readFileSync(REGISTER, 'utf8')), opts, pol, 'history-bootstrap', crypto.createHash('sha256').update(HISTORY_DDL).digest('hex'))
  const c = newClient(opts); await c.connect()
  try { await c.query('begin'); await c.query(HISTORY_DDL); await c.query('commit'); return { ok: true } } catch (e) { await c.query('rollback').catch(() => {}); throw e } finally { await c.end().catch(() => {}) }
}

const histTableExists = async (c) => (await c.query("select to_regclass('nivenxa_ops.migration_history') is not null as x")).rows[0].x

/** Returns the audit record. record.outcome is one of: committed, rolled_back, refused, invalid_script, locked, ambiguous_committed, ambiguous_rolled_back, ambiguous_unknown, dry_run_ok. record.exitCode follows EXIT. Never throws for SQL failures. */
async function runMigration(opts, env = process.env) {
  const runId = crypto.randomUUID()
  const rec = { runId, runnerVersion: RUNNER_VERSION, startedAtUtc: new Date().toISOString(), file: path.basename(opts.file), approvalRef: opts.approvalRef, steps: [] }
  const secrets = [env.SUPABASE_DB_PASSWORD, env.SUPABASE_SECRET_KEY, opts.connection && opts.connection.password]
  if (opts.connection.connectionString) { try { secrets.push(decodeURIComponent(new URL(opts.connection.connectionString).password)) } catch { /* not a URL */ } }
  const finish = (outcome, extra = {}) => { rec.outcome = outcome; rec.exitCode = EXIT[outcome] ?? 1; Object.assign(rec, extra); rec.finishedAtUtc = new Date().toISOString(); rec.auditFile = writeAudit(opts, rec); return rec }
  let prepared, mainSql, preSql, postSql, pol
  try {
    const f = loadScript(opts.file, 'the migration file', opts.sha256)
    rec.sha256 = f.sha; mainSql = f.text
    if (opts.preVerify) { const v = loadScript(opts.preVerify, 'the pre-check script', opts.preVerifySha256 || ''); preSql = v.text; rec.preVerifySha256 = v.sha }
    if (opts.postVerify) { const v = loadScript(opts.postVerify, 'the post-check script', opts.postVerifySha256 || ''); postSql = v.text; rec.postVerifySha256 = v.sha }
    pol = checkPolicy(opts, env)
    const hosted = pol.target === 'local' ? null : hostedPackage(opts, pol, f.sha)
    if (hosted) rec.packageKey = hosted.key
    if (opts.packageKey && !(hosted && !require('../lib/migration-manifest.cjs').load().packages.some((p) => p.key === hosted.key))) {
      const mm = require('../lib/migration-manifest.cjs'); const entry = mm.load().packages.find((p) => p.key === opts.packageKey)
      if (!entry) throw new Error('refused: --package ' + opts.packageKey + ' is not in the canonical migration manifest')
      if (entry.file !== path.basename(opts.file)) throw new Error('refused: the file is not the manifest file of package ' + opts.packageKey)
      if (entry.sha256 !== f.sha) throw new Error('refused: the file checksum differs from the canonical manifest checksum of package ' + opts.packageKey)
      rec.packageKey = entry.key; rec.requires = entry.requires; rec.requiredShas = Object.fromEntries(entry.requires.map((r) => [r, mm.load().packages.find((p) => p.key === r).sha256]))
    }
    rec.target = pol.target; rec.ref = pol.ref || null; rec.connectionMode = pol.mode
    prepared = prepareBody(mainSql)
    rec.statementCount = prepared.statementCount; rec.fileHadBegin = prepared.hadBegin; rec.fileHadCommit = prepared.hadCommit
    if (opts.dryRun) return finish('dry_run_ok')
  } catch (e) {
    return finish(e.invalidScript ? 'invalid_script' : 'refused', { error: redact(e.message, secrets, env) })
  }
  let client = newClient(opts)
  let xid = null
  let phase = 'connect'
  let lockHeld = false
  const record = async (status, error) => { // best-effort durable row for runs that did NOT commit (a committed run writes its row INSIDE its own transaction)
    try { const c = newClient(opts); await c.connect(); try { if (await histTableExists(c)) await c.query('insert into nivenxa_ops.migration_history (run_id, file_name, sha256, approval_ref, target, project_ref, status, error, pg_version, runner_version, transaction_id, started_at, executed_by, package_key, requires) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, current_user, $13, $14) on conflict do nothing', [runId, rec.file, rec.sha256, rec.approvalRef, rec.target, rec.ref, status, error ? String(error).slice(0, 500) : null, rec.pgVersion || null, RUNNER_VERSION, xid, rec.startedAtUtc, rec.packageKey || null, rec.requires || null]); else rec.historyNote = 'history table not present; run not recorded in the database (audit file only)' } finally { await c.end().catch(() => {}) } } catch (e2) { rec.historyError = redact(e2.message, secrets, env) }
  }
  try {
    await client.connect()
    await client.query("set timezone = 'UTC'") // row text in verification fingerprints must not depend on the server default
    const v = await client.query("select current_database() db, current_user u, split_part(version(), ' ', 2) pg, current_setting('server_version_num')::int vn")
    rec.database = v.rows[0].db; rec.pgVersion = v.rows[0].pg
    if (v.rows[0].vn < 130000) throw new Error('refused: PostgreSQL 13+ is required (pg_xact_status)')
    // One migration at a time per database: a session-level advisory lock, taken without waiting.
    const got = (await client.query('select pg_try_advisory_lock($1::bigint) as g', [LOCK_KEY])).rows[0].g
    if (!got) { rec.error = 'another migration run holds the migration lock on this database; nothing was run'; try { await client.end() } catch { /* closed */ } return finish('locked') }
    lockHeld = true
    const hasHistory = await histTableExists(client)
    rec.historyTable = hasHistory
    if (!hasHistory && !opts.noHistory) throw new Error('refused: the durable history table nivenxa_ops.migration_history does not exist (run --init-history first, or --no-history for a local test)')
    if (rec.requires) {
      if (!hasHistory) throw new Error('refused: dependency checks need the durable history table (nivenxa_ops.migration_history); run --init-history first')
      for (const [r, sha] of Object.entries(rec.requiredShas)) {
        const dep = await client.query("select 1 from nivenxa_ops.migration_history where package_key = $1 and sha256 = $2 and target = $3 and status = 'committed' limit 1", [r, sha, rec.target])
        if (!dep.rows.length) throw new Error('refused: package ' + rec.packageKey + ' needs package ' + r + ', which is not recorded as committed with the manifest checksum on this target')
      }
    }
    if (hasHistory && !opts.allowRerun) {
      const prior = await client.query("select run_id from nivenxa_ops.migration_history where sha256 = $1 and target = $2 and status = 'committed' limit 1", [rec.sha256, rec.target])
      if (prior.rows.length) throw new Error('refused: this exact file (same SHA-256) is already recorded as committed on this target (run ' + prior.rows[0].run_id + '); use --allow-rerun only if re-applying is intended')
    }
    phase = 'pre-verification'
    if (preSql) {
      const pre = await runVerification(client, preSql, false)
      rec.preVerification = { verdict: pre.verdict, failing: pre.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq), rows: pre.rows }
      if (opts.preExpect && opts.preExpect !== 'any' && pre.verdict.status !== opts.preExpect) throw new Error('refused: pre-verification verdict is ' + pre.verdict.status + ', expected ' + opts.preExpect + ' (the starting state is not the one the migration was approved for)')
    }
    phase = 'execute'
    await client.query('begin')
    await client.query("set local lock_timeout = '" + (opts.lockTimeout || '5s') + "'")
    await client.query("set local statement_timeout = '" + (opts.statementTimeout || '60s') + "'")
    await client.query("set local idle_in_transaction_session_timeout = '" + (opts.idleTxTimeout || '120s') + "'")
    xid = (await client.query('select pg_current_xact_id()::text as x')).rows[0].x
    rec.transactionId = xid
    await client.query(prepared.body)
    rec.steps.push('migration body executed')
    phase = 'post-verification'
    if (postSql) {
      const post = await runVerification(client, postSql, true)
      rec.postVerificationInTransaction = { verdict: post.verdict, failing: post.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq) }
      if (post.verdict.status !== (opts.postExpect || 'PASS')) throw new Error('the in-transaction verification returned ' + post.verdict.status + ' (expected ' + (opts.postExpect || 'PASS') + '); rolling back')
    }
    phase = 'commit'
    if (hasHistory) await client.query("insert into nivenxa_ops.migration_history (run_id, file_name, sha256, approval_ref, target, project_ref, status, pg_version, runner_version, transaction_id, started_at, executed_by, package_key, requires) values ($1,$2,$3,$4,$5,$6,'committed',$7,$8,$9,$10, current_user, $11, $12)", [runId, rec.file, rec.sha256, rec.approvalRef, rec.target, rec.ref, rec.pgVersion, RUNNER_VERSION, xid, rec.startedAtUtc, rec.packageKey || null, rec.requires || null]) // atomic with the migration: it exists if and only if the commit happened
    if (opts.beforeCommit) await opts.beforeCommit(client) // test hook only
    await client.query('commit')
    rec.outcome = 'committed'
  } catch (e) {
    rec.error = redact(e.message, secrets, env); rec.failedPhase = phase
    const lost = /terminat|ECONNRESET|Connection|EPIPE|closed|ended/i.test(String(e.message)) || e.code === 'ECONNRESET' || e.code === '57P01' || e.code === '08006'
    if (phase === 'commit' && lost) {
      rec.outcome = 'ambiguous_unknown'
      try {
        await client.end().catch(() => {})
        const c2 = newClient(opts); await c2.connect()
        const st = (await c2.query('select pg_xact_status($1::text::xid8) as s', [xid])).rows[0].s
        rec.serverReportedTransactionStatus = st
        try { if (await histTableExists(c2)) { const h = await c2.query('select status from nivenxa_ops.migration_history where run_id = $1', [runId]); rec.historyRowForThisRun = h.rows.length ? h.rows[0].status : 'absent' } } catch { /* optional corroboration */ }
        await c2.end()
        rec.outcome = st === 'committed' ? 'ambiguous_committed' : st === 'aborted' ? 'ambiguous_rolled_back' : 'ambiguous_unknown'
      } catch (e2) { rec.statusLookupError = redact(e2.message, secrets, env) }
      rec.reconciliation = [
        'The outcome of this migration is AMBIGUOUS. Do NOT run it again.',
        `1. On a fresh connection run:  select status, finished_at from nivenxa_ops.migration_history where run_id = '${runId}';   (a row with status committed means it committed; no row means it did not)`,
        `2. Also run:  select pg_xact_status('${xid}'::xid8);   (committed / aborted / in progress; null means the server no longer knows)`,
        '3. Run the post-check script read-only and compare with the pre-check and the data fingerprints taken before the run.',
        '4. If still unclear, treat the database as UNKNOWN: take no further migration until the owner has reconciled it by hand.',
      ].join('\n')
    } else {
      rec.outcome = phase === 'connect' || phase === 'pre-verification' ? 'refused' : 'rolled_back'
      try { await client.query('rollback') } catch { /* connection already gone: the server rolls back an open transaction on disconnect */ }
    }
  } finally {
    if (lockHeld) { try { await client.query('select pg_advisory_unlock($1::bigint)', [LOCK_KEY]) } catch { /* session ending releases it */ } }
    try { await client.end() } catch { /* already closed */ }
  }
  if (rec.outcome === 'rolled_back' || rec.outcome === 'refused') await record(rec.outcome, rec.error)
  if (rec.outcome.startsWith('ambiguous')) await record('ambiguous', rec.error)
  if ((rec.outcome === 'committed' || rec.outcome === 'ambiguous_committed') && postSql) {
    try { const c3 = newClient(opts); await c3.connect(); const post = await runVerification(c3, postSql, false); await c3.end(); rec.postVerificationFreshConnection = { verdict: post.verdict, failing: post.rows.filter((r) => r.status === 'FAIL').map((r) => r.seq), rows: post.rows } } catch (e) { rec.postVerificationFreshConnectionError = redact(e.message, secrets, env) }
  }
  return finish(rec.outcome)
}

module.exports = { mask, statements, prepareBody, runMigration, initHistory, checkPolicy, hostedPackage, redact, sha256File, verdictOf, loadScript, EXIT, HISTORY_DDL }

// ── command line ──
if (require.main === module) {
  const args = process.argv.slice(2)
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
  const has = (k) => args.includes(k)
  if (has('--help') || (!get('--file') && !has('--init-history'))) {
    console.log('usage: node scripts/ops/migrate.cjs --file <sql> --sha256 <approved> --approval-ref <ref> [--expect-ref <project ref>]\n         [--pre-verify <sql> --pre-verify-sha256 <h> [--pre-expect FAIL|PASS|any]] [--post-verify <sql> --post-verify-sha256 <h>]\n         [--lock-timeout 5s] [--statement-timeout 60s] [--audit-dir <dir>] [--dry-run] [--allow-rerun] [--no-history]\n       node scripts/ops/migrate.cjs --init-history --approval-ref <ref> [--expect-ref <ref>]   (creates nivenxa_ops.migration_history)\nConnection: NIVENXA_MIGRATE_DATABASE_URL (local only), or the SUPABASE_host/port/database/user/DB_PASSWORD settings supplied by the staging launcher, or EXPLICIT FLAGS (production/staging session pooler): --pooler-host <host> --project-ref <ref> --password-from-env-file <file> --ca-file <file>  (the password is read in-process from SUPABASE_DB_PASSWORD in that file; it is never copied, printed or stored).\nTLS: verification is ALWAYS on for a remote database; set SUPABASE_CA_CERT_FILE to the Supabase CA certificate.\nExit codes: 0 ok, 1 rolled back, 2 missing/empty/invalid script or usage, 3 refused by policy, 4 AMBIGUOUS outcome (reconcile by hand), 5 another run holds the lock.\nProduction is blocked by default.')
    process.exit(has('--help') ? 0 : 2)
  }
  const e = process.env
  let connection
  try {
    if (get('--pooler-host')) {
      // Explicit session-pooler connection (port 5432, user postgres.<ref>, strict TLS with the given CA). No credential is passed on the command line.
      const host = get('--pooler-host'); const ref = get('--project-ref'); const pwFile = get('--password-from-env-file'); const caFile = get('--ca-file')
      if (!host || !/^[A-Za-z0-9.-]+$/.test(host) || !ref || !/^[a-z0-9]{20}$/.test(ref) || !pwFile || !caFile) throw new Error('--pooler-host (bare host), --project-ref (20 characters), --password-from-env-file and --ca-file are all required together')
      let pw = ''
      for (const l of fs.readFileSync(pwFile, 'utf8').replace(/^\uFEFF/, '').split('\n')) { const m = l.replace('\r', '').match(/^\s*SUPABASE_DB_PASSWORD\s*=\s*(.*?)\s*$/); if (m) pw = m[1].replace(/^["']|["']$/g, '') }
      if (!pw) throw new Error('SUPABASE_DB_PASSWORD is not set in the given file')
      process.env.SUPABASE_DB_PASSWORD = process.env.SUPABASE_DB_PASSWORD || pw // so sanitise() knows the secret to redact; never printed
      connection = { host, port: 5432, database: 'postgres', user: 'postgres.' + ref, password: pw, ssl: { ca: loadCa(caFile).pem, rejectUnauthorized: true } }
    } else if (e.NIVENXA_MIGRATE_DATABASE_URL) {
      const h = new URL(e.NIVENXA_MIGRATE_DATABASE_URL).hostname
      connection = { connectionString: e.NIVENXA_MIGRATE_DATABASE_URL, ssl: LOCAL_HOSTS.includes(h) ? undefined : tlsOptions(e, h).ssl }
    } else {
      connection = { host: e.SUPABASE_host, port: Number(e.SUPABASE_port || 5432), database: e.SUPABASE_database || 'postgres', user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl }
    }
  } catch (err) { console.error('ERR', sanitise(err.message)); process.exit(2) }
  const base = { expectRef: get('--expect-ref'), approvalRef: get('--approval-ref'), connection, auditDir: get('--audit-dir') || e.NIVENXA_AUDIT_DIR || path.resolve(__dirname, '..', '..', '..', '..', 'Stage1-Reports', 'Migration-Audit') }
  if (has('--init-history')) {
    initHistory(base).then(() => { console.log('history table ready: nivenxa_ops.migration_history'); process.exit(0) }).catch((err) => { console.error('ERR', sanitise(err.message)); process.exit(3) })
  } else {
    runMigration({
      ...base, file: path.resolve(get('--file')), sha256: get('--sha256'),
      preVerify: get('--pre-verify') && path.resolve(get('--pre-verify')), preVerifySha256: get('--pre-verify-sha256'), preExpect: get('--pre-expect'),
      postVerify: get('--post-verify') && path.resolve(get('--post-verify')), postVerifySha256: get('--post-verify-sha256'),
      lockTimeout: get('--lock-timeout'), statementTimeout: get('--statement-timeout'), dryRun: has('--dry-run'), allowRerun: has('--allow-rerun'), noHistory: has('--no-history'), packageKey: get('--package'),
    }).then((r) => {
      const { preVerification, postVerificationFreshConnection, reconciliation, ...brief } = r
      console.log(JSON.stringify({ ...brief, preVerificationVerdict: preVerification && preVerification.verdict, postVerificationVerdict: postVerificationFreshConnection && postVerificationFreshConnection.verdict }, null, 2))
      if (reconciliation) console.log('\n' + reconciliation)
      process.exit(r.exitCode)
    })
  }
}

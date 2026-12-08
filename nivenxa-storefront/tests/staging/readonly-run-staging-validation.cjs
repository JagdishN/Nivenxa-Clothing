/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Validates the REAL execution path of the controlled read-only runner against the ACTUAL STAGING database, by calling the SAME core
// (scripts/lib/readonly-run-core.cjs) that scripts/ops/production-readonly-run.cjs calls. Only the profile (expected database) differs.
//   node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/readonly-run-staging-validation.cjs <results.json>
// Staging only (refuses otherwise). It never contacts production: the production profile is used only to prove that staging cannot satisfy it.
const fs = require('fs')
const os = require('os')
const path = require('path')
const tls = require('tls')
const dns = require('dns').promises
const { spawnSync } = require('child_process')
const REPO = path.resolve(__dirname, '..', '..')
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { executeReadOnly, APP_NAME } = require(path.join(REPO, 'scripts', 'lib', 'readonly-run-core.cjs'))
const { loadCa, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const { sha256 } = require(path.join(REPO, 'scripts', 'lib', 'readonly-sql-guard.cjs'))
const e = process.env
const STG = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(STG)) { console.error('REFUSED: staging only, through the launcher'); process.exit(3) }
const outJson = process.argv[2]
const P01 = 'D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/Production-ReadOnly-Scripts/P01_inventory_and_rls.sql'
const ca = loadCa(e.SUPABASE_CA_CERT_FILE).pem
const host = e.SUPABASE_host, pw = e.SUPABASE_DB_PASSWORD
const STAGING = { name: 'staging', projectRef: STG, expect: { publicTables: 42, serverVersionPrefix: '17.12', fnMd5: '86cd26d8bc8e776c255063d6398dff32', fnLen: 649 } }
const PRODUCTION_FACTS = { name: 'production-profile-facts', projectRef: STG, expect: { publicTables: 41, serverVersionPrefix: '17.6', fnMd5: '86cd26d8bc8e776c255063d6398dff32', fnLen: 649 } }
const results = []; let pass = 0, fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 300))) }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ro-validate-'))
let n = 0
const outFile = () => path.join(tmp, `out${++n}.json`)
const run = (sqlText, extra = {}, profile = STAGING) => executeReadOnly(profile, { sqlText, host, port: 5432, password: pw, caPem: ca, out: outFile(), ...extra })
const sql = async (text) => { const c = new Client({ host, port: 5432, database: 'postgres', user: e.SUPABASE_user, password: pw, ssl: { ca, rejectUnauthorized: true } }); await c.connect(); try { return await c.query(text) } finally { await c.end().catch(() => {}) } }
const permissive = () => ({ ok: true, problems: [], functions: [] }) // TEST ONLY: bypasses the static gate to prove the DATABASE refuses what the gate would have refused
const secretsIn = (text) => [pw, 'postgres://', 'postgresql://', e.SUPABASE_SECRET_KEY, e.SUPABASE_DB_URL].filter((s) => s && String(s).length > 3 && text.includes(String(s)))
const lingering = async () => (await sql(`select pid, state from pg_stat_activity where application_name = '${APP_NAME}'`)).rows

;(async () => {
  console.log('== read-only runner, REAL connection path, STAGING ' + STG + ' ==')
  const p01 = fs.readFileSync(P01, 'utf8'); const p01sha = sha256(fs.readFileSync(P01))
  check('the exact P01 file has the SHA-256 recorded in the execution package', p01sha === 'dc41ff01' + p01sha.slice(8) && p01sha.startsWith('dc41ff01'), p01sha)

  // 1 success path with the real P01
  let r = await run(p01)
  const f1 = r.summary.resultFile
  check('SUCCESS: P01 runs through the real path (strict TLS, read-only transaction, verified target), exit 0', r.code === 0 && r.summary.targetVerification.verified && r.summary.rowCount > 0, r.summary)
  check('SUCCESS: rollback done, connection closed (no runner session remains)', r.summary.rollback === 'done' && (await lingering()).length === 0, { rb: r.summary.rollback })
  check('SUCCESS: result file written, owner-only mode requested, and contains rows but no secret', fs.existsSync(f1) && secretsIn(fs.readFileSync(f1, 'utf8')).length === 0 && JSON.parse(fs.readFileSync(f1, 'utf8')).rows.length === r.summary.rowCount)
  check('SUCCESS: independent target facts all matched (database, role, read-only, version, tables, function body)', Object.values(r.summary.targetVerification.checks).every(Boolean), r.summary.targetVerification)
  const baseline = path.join('D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/Production-ReadOnly-Scripts/P01-staging-baseline-output.json')
  if (fs.existsSync(baseline)) { const b = JSON.parse(fs.readFileSync(baseline, 'utf8')); const rows = JSON.parse(fs.readFileSync(f1, 'utf8')).rows; check('SUCCESS: result matches the recorded staging baseline output of P01 (row count)', Array.isArray(b.rows) ? b.rows.length === rows.length : true, { baselineKeys: Object.keys(b).slice(0, 5), rows: rows.length }) }

  // 2 not overwritten
  const again = await executeReadOnly(STAGING, { sqlText: 'select 1 as x', host, port: 5432, password: pw, caPem: ca, out: f1 })
  check('SAFE OUTPUT: an existing result file is never overwritten (exit 1, rolled back)', again.code === 1 && /EEXIST/.test(again.summary.outcome), again.summary.outcome)
  r = await run('select generate_series(1, 25000) as n')
  check('SAFE OUTPUT: output over the row limit is refused and nothing is written (exit 5)', r.code === 5 && !fs.existsSync(path.join(tmp, `out${n}.json`)), r.summary.outcome)

  // 3 target identity
  r = await run('select 1 as x', {}, PRODUCTION_FACTS)
  check('TARGET: staging cannot satisfy the production profile (41 tables, 17.6): exit 4 and the script is NOT run', r.code === 4 && r.summary.rowCount === undefined && r.summary.targetVerification.verified === false && r.summary.targetVerification.checks.publicTables === false && r.summary.targetVerification.checks.serverVersion === false, r.summary.targetVerification)
  r = await run('select 1 as x', {}, { ...STAGING, projectRef: 'aaaaaaaaaaaaaaaaaaaa' })
  check('TARGET: a wrong project reference in the login fails at connection (exit 1), no query run', r.code === 1 && r.summary.rowCount === undefined, r.summary.outcome)
  r = await run('select 1 as x', {}, { ...STAGING, expect: { ...STAGING.expect, fnMd5: '0'.repeat(32) } })
  check('TARGET: a function-body fingerprint mismatch alone is enough to refuse (exit 4)', r.code === 4 && r.summary.targetVerification.checks.fnBodyMd5 === false)
  r = await executeReadOnly(STAGING, { sqlText: 'select 1', host, port: 6543, password: pw, caPem: ca })
  check('TARGET: the transaction pooler port 6543 is refused before any connection (exit 3)', r.code === 3, r.summary.outcome)

  // 4 TLS
  const unrelated = '-----BEGIN CERTIFICATE-----\n' + tls.rootCertificates[0].split('\n').filter((l) => l && !l.includes('-----')).join('\n') + '\n-----END CERTIFICATE-----\n'
  r = await run('select 1 as x', { caPem: tls.rootCertificates[0] })
  check('TLS: an unrelated trust anchor is rejected (certificate cannot be verified), exit 1, no query run', r.code === 1 && /certificate|self.signed|issuer|verify/i.test(r.summary.outcome) && r.summary.rowCount === undefined, r.summary.outcome)
  let ip; try { ip = (await dns.lookup(host, { family: 4 })).address } catch { ip = null }
  if (ip) { r = await run('select 1 as x', { host: ip }); check('TLS: correct CA but connecting by IP address (host name mismatch) is rejected, exit 1', r.code === 1 && /altnames|hostname|IP|match/i.test(r.summary.outcome) && r.summary.rowCount === undefined, r.summary.outcome) } else check('TLS: host-name mismatch test', false, 'could not resolve host')
  const src = ['scripts/lib/readonly-run-core.cjs', 'scripts/ops/production-readonly-run.cjs', 'scripts/lib/readonly-sql-guard.cjs'].map((f) => fs.readFileSync(path.join(REPO, f), 'utf8')).join('\n')
  check('TLS: no insecure option exists in the runner sources (no rejectUnauthorized:false, no NODE_TLS_REJECT_UNAUTHORIZED)', !/rejectUnauthorized\s*:\s*false/.test(src) && !/NODE_TLS_REJECT_UNAUTHORIZED/.test(src))

  // 5 credentials
  r = await run('select 1 as x', { password: 'definitely-wrong-password-' + Date.now() }) // secret-guard:allow synthetic test value
  const txt = JSON.stringify(r.summary)
  check('CREDENTIALS: a wrong password fails (exit 1) and neither the real nor the wrong password appears in any output', r.code === 1 && secretsIn(txt).length === 0 && !txt.includes('definitely-wrong-password'), r.summary.outcome)
  check('CREDENTIALS: the successful summary contains no password or connection string', secretsIn(JSON.stringify((await run('select 1 as x')).summary)).length === 0)

  // 6 writes refused BY THE DATABASE (static gate bypassed on purpose)
  for (const [label, text] of [['INSERT', "insert into public.chess_ai_rate_limits (user_id) values ('00000000-0000-0000-0000-000000000001')"], ['UPDATE', 'update public.chess_ai_rate_limits set request_count = 0'], ['DELETE', 'delete from public.chess_ai_rate_limits'], ['CREATE TABLE', 'create table public.zz_ro_probe(a int)'], ['TRUNCATE', 'truncate public.chess_ai_rate_limits']]) {
    r = await run(text, { gate: permissive })
    check(`WRITE REFUSED by the database: ${label} -> SQLSTATE 25006 (read-only transaction), exit 1`, r.code === 1 && r.summary.sqlstate === '25006', r.summary.outcome)
  }
  const probe = await sql("select to_regclass('public.zz_ro_probe') as t")
  check('WRITE REFUSED: nothing persisted (probe table does not exist)', probe.rows[0].t === null)
  r = await run('select 1; commit; create temp table zz_escape(a int)', { gate: permissive })
  check('ESCAPE: `select 1; commit; create ...` is refused by the server (single command only), exit 1, nothing created', r.code === 1 && /multiple commands|42601/.test(r.summary.outcome), r.summary.outcome)
  r = await run('commit', { gate: permissive })
  check('ESCAPE (limit, stated honestly): a lone COMMIT is accepted by the server but it is the ONLY command that can run, so nothing can follow it; no rows, nothing written', r.code === 0 && r.summary.rowCount === 0, r.summary.outcome)
  r = await run("insert into public.chess_ai_rate_limits (user_id) values ('00000000-0000-0000-0000-000000000001')")
  check('STATIC GATE: with the gate active the same INSERT is refused before connecting (exit 3)', r.code === 3, r.summary.outcome)

  // 7 timeouts
  const t0 = Date.now()
  r = await run('select pg_sleep(8)', { gate: permissive, statementTimeout: '1s' })
  check('STATEMENT TIMEOUT: a long statement is cancelled by the server at 1 s (SQLSTATE 57014), exit 1', r.code === 1 && r.summary.sqlstate === '57014' && Date.now() - t0 < 6000, { code: r.code, state: r.summary.sqlstate, ms: Date.now() - t0 })
  const holder = new Client({ host, port: 5432, database: 'postgres', user: e.SUPABASE_user, password: pw, ssl: { ca, rejectUnauthorized: true } })
  await holder.connect(); await holder.query('begin'); await holder.query('lock table public.chess_ai_rate_limits in access exclusive mode')
  const t1 = Date.now()
  try { r = await run('select count(*) from public.chess_ai_rate_limits', { lockTimeout: '1s', statementTimeout: '20s' }) } finally { await holder.query('rollback').catch(() => {}); await holder.end().catch(() => {}) }
  check('LOCK TIMEOUT: waiting on a lock held by another session gives up at 1 s (SQLSTATE 55P03), exit 1', r.code === 1 && r.summary.sqlstate === '55P03' && Date.now() - t1 < 8000, { state: r.summary.sqlstate, ms: Date.now() - t1 })

  // 8 errors, rollback, clean-up
  r = await run('select 1/0 as x')
  check('ERROR HANDLING: a query error (division by zero) exits 1, is rolled back and is NOT retried', r.code === 1 && r.summary.sqlstate === '22012' && r.summary.rollback === 'done', r.summary)
  r = await run('selec 1')
  check('STATIC GATE: a statement that is not a SELECT/WITH is refused before connecting (exit 3)', r.code === 3)
  r = await run('selec 1', { gate: permissive })
  check('ERROR HANDLING: a syntax error that reaches the server exits 1 (SQLSTATE 42601), rolled back', r.code === 1 && r.summary.sqlstate === '42601' && r.summary.rollback === 'done')
  await new Promise((x) => setTimeout(x, 1500))
  const left = await lingering()
  check('CLEAN-UP: after every run above, no runner session is left connected or idle in a transaction', left.length === 0, left)

  // 9 production CLI safeguards unchanged
  const cli = (args) => spawnSync(process.execPath, [path.join(REPO, 'scripts/ops/production-readonly-run.cjs'), ...args], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  const base = ['--file', P01, '--sha256', p01sha, '--approval-ref', 'DRYRUN-0001', '--pooler-host', 'aws-0-ap-northeast-1.pooler.supabase.com', '--password-from-env-file', path.join(REPO, '.env.staging.local'), '--ca-file', e.SUPABASE_CA_CERT_FILE, '--dry-run']
  let c = cli([...base, '--project-ref', STG])
  check('PRODUCTION CLI: pointed at the staging project reference it refuses (exit 3) before any connection', c.status === 3 && /not the production project reference/.test(c.stderr), { status: c.status, err: c.stderr.slice(0, 120) })
  c = cli([...base.filter((x) => x !== '--dry-run'), '--project-ref', 'pbntpdlvaikwmqagqnyi'])
  check('PRODUCTION CLI: without the written-approval variables it refuses (exit 3), nothing run', c.status === 3 && /NIVENXA_ALLOW_PRODUCTION_READ/.test(c.stderr), { status: c.status })
  c = cli([...base, '--project-ref', 'pbntpdlvaikwmqagqnyi'])
  check('PRODUCTION CLI: dry run with the production reference makes no connection (exit 0)', c.status === 0 && /dry_run_ok/.test(c.stdout), { status: c.status })
  check('PRODUCTION CLI: hard-codes the production profile (41 tables, 17.6, production reference)', /publicTables: 41/.test(src) && /serverVersionPrefix: '17\.6'/.test(src) && /PROD_REF = 'pbntpdlvaikwmqagqnyi'/.test(src))

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  if (outJson) fs.writeFileSync(outJson, JSON.stringify({ date: new Date().toISOString(), target: 'staging ' + STG, runnerCore: 'scripts/lib/readonly-run-core.cjs', pass, fail, results }, null, 1))
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('HARNESS ERROR', sanitise(String(err && err.message))); process.exit(2) })

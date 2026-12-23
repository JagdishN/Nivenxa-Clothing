/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-026 / NXP-027: the staging safety tooling must FAIL CLOSED and must never print a credential. Local only (a local PostgreSQL stands in for staging).
//   NIVENXA_TEST_PG_ADMIN_URL=postgres://postgres:<pw>@localhost:<port>/postgres  NIVENXA_TEMPLATE_DB=nivenxa_baseline_production  node tests/staging-safety-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { Client } = require('pg')

const ADMIN = process.env.NIVENXA_TEST_PG_ADMIN_URL
const TEMPLATE = process.env.NIVENXA_TEMPLATE_DB || 'nivenxa_baseline_production'
if (!ADMIN || !/@(localhost|127\.0\.0\.1)[:/]/.test(ADMIN)) { console.error('Set NIVENXA_TEST_PG_ADMIN_URL to a LOCAL PostgreSQL admin URL. Nothing was run.'); process.exit(2) }
const ROOT = path.resolve(__dirname, '..')
const LAUNCHER = path.join(ROOT, 'scripts', 'ops', 'with-env.cjs')
const STAGING = path.join(ROOT, 'scripts', 'staging', 'staging.cjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx026-'))
const SENTINEL_PW = 'SentinelPw_7c41e2b9'
const SENTINEL_KEY = 'sb_secret_SentinelKey_55aa91d2' // secret-guard:allow synthetic test value
const A = new URL(ADMIN)
const STAGING_REF = 'abcdefghijklmnopqrst'
const PROD_REF = 'pbntpdlvaikwmqagqnyi'
const results = []
let pass = 0
let fail = 0
function check(name, ok, detail) { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail)) } }
const admin = async (sql) => { const c = new Client({ connectionString: ADMIN }); await c.connect(); try { return await c.query(sql) } finally { await c.end() } }

function envFile(name, over = {}, drop = []) {
  const base = {
    NIVENXA_TARGET: 'staging', NIVENXA_STAGING_LOCAL_TEST: '1',
    SUPABASE_URL: `https://${STAGING_REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
    SUPABASE_host: 'localhost', SUPABASE_port: A.port, SUPABASE_database: 'postgres', SUPABASE_user: 'postgres', SUPABASE_DB_PASSWORD: decodeURIComponent(A.password),
    SUPABASE_SECRET_KEY: SENTINEL_KEY,
  }
  const e = { ...base, ...over }
  for (const k of drop) delete e[k]
  const p = path.join(tmp, name)
  fs.writeFileSync(p, Object.entries(e).map(([k, v]) => `${k}=${v}`).join('\n') + '\n')
  return p
}
const outputOf = (r) => (r.stdout || '') + (r.stderr || '')
function launch(envPath, purpose, args, { requireValidation = true, extraEnv = {} } = {}) {
  const a = [LAUNCHER, envPath, '--purpose', purpose, ...(requireValidation ? ['--require-validation'] : []), '--', ...args]
  return spawnSync('node', a, { cwd: ROOT, encoding: 'utf8', timeout: 120000, env: { ...process.env, ...extraEnv } })
}
const REAL_PW = decodeURIComponent(A.password)
const leaks = (r, extra = []) => [REAL_PW.length >= 8 ? REAL_PW : null, SENTINEL_PW, SENTINEL_KEY, 'postgresql://', 'postgres://', ...extra].filter((s) => s && outputOf(r).includes(s))
let dbn = 0
async function copyDb() { const n = 'nx026_t' + (++dbn) + '_' + process.pid; await admin(`create database ${n} template ${TEMPLATE}`); return n }

;(async () => {
  const good = envFile('good.env', { SUPABASE_database: TEMPLATE })

  // ── the launcher itself ──
  let r = launch(path.join(tmp, 'nope.env'), 'read', ['node', STAGING, 'check'])
  check('launcher: missing env file -> exit 2, nothing run', r.status === 2 && /Missing/.test(outputOf(r)), { s: r.status })
  r = launch(envFile('prod.env', { SUPABASE_URL: `https://${PROD_REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD_REF}.supabase.co` }), 'read', ['node', STAGING, 'check'])
  check('launcher: an env file pointing at PRODUCTION is refused (exit 3) and nothing runs', r.status === 3 && /REFUSED/.test(outputOf(r)) && !/\[staging launcher\] target ok/.test(outputOf(r)), { s: r.status })
  r = launch(envFile('prodwrite.env', { SUPABASE_URL: `https://${PROD_REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD_REF}.supabase.co` }), 'write', ['node', STAGING, 'baseline'])
  check('launcher: PRODUCTION with a write purpose is refused (exit 3)', r.status === 3, { s: r.status })
  r = launch(envFile('mixed.env', { SUPABASE_host: 'aws-1-ap-southeast-1.pooler.supabase.com', SUPABASE_user: `postgres.${PROD_REF}` }), 'read', ['node', STAGING, 'check'])
  check('launcher: a MIXED target (staging URL with a production database user) is refused (exit 3)', r.status === 3 && /mixes|PRODUCTION|REFUSED/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })
  r = launch(envFile('nourl.env', {}, ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL']), 'read', ['node', STAGING, 'check'])
  check('launcher: no project URL in the env file -> refused, nothing runs (non-zero)', r.status !== 0 && !/\[staging launcher\] target ok/.test(outputOf(r)), { s: r.status })
  const emptyScript = path.join(tmp, 'empty.cjs'); fs.writeFileSync(emptyScript, '')
  r = launch(good, 'read', ['node', emptyScript])
  check('FAIL CLOSED: an EMPTY (0-byte) script is refused (exit 6), never reported as success', r.status === 6 && /EMPTY/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })
  r = launch(good, 'read', ['node', path.join(tmp, 'missing.cjs')])
  check('FAIL CLOSED: a MISSING script is refused (exit 6)', r.status === 6 && /missing/.test(outputOf(r)), { s: r.status })
  const silent = path.join(tmp, 'silent.cjs'); fs.writeFileSync(silent, 'process.exit(0)\n')
  r = launch(good, 'read', ['node', silent])
  check('FAIL CLOSED: a script that exits 0 WITHOUT proving a validation ran is a failure (exit 5)', r.status === 5 && /FAILED CLOSED/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })
  const proves = path.join(tmp, 'proves.cjs'); fs.writeFileSync(proves, `require(${JSON.stringify(path.join(ROOT, 'scripts', 'lib', 'validation-marker.cjs'))}).markValidated('t', {})\n`)
  r = launch(good, 'read', ['node', proves])
  check('a script that records its validation exits 0', r.status === 0, { s: r.status, o: outputOf(r).slice(0, 200) })
  const failing = path.join(tmp, 'failing.cjs'); fs.writeFileSync(failing, 'process.exit(7)\n')
  r = launch(good, 'read', ['node', failing])
  check('a failing script keeps its own non-zero exit code', r.status === 7, { s: r.status })
  const stale = path.join(tmp, 'stale.cjs'); fs.writeFileSync(stale, `require('fs').writeFileSync(process.env.NIVENXA_VALIDATION_MARKER, '{"ok":false}'); process.exit(0)\n`)
  r = launch(good, 'read', ['node', stale])
  check('FAIL CLOSED: an invalid marker is a failure (exit 5)', r.status === 5, { s: r.status })

  // ── staging.cjs: configuration problems (no connection attempted), every one non-zero and secret-free ──
  const cfgCases = [
    ['host given as a full connection URI (the owner\'s actual mistake)', { SUPABASE_host: `postgresql://postgres.${STAGING_REF}:${SENTINEL_PW}@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres` }, [], /bare host name/],
    ['host missing', {}, ['SUPABASE_host'], /SUPABASE_host is not set/],
    ['user missing', {}, ['SUPABASE_user'], /SUPABASE_user is not set/],
    ['password missing', {}, ['SUPABASE_DB_PASSWORD'], /SUPABASE_DB_PASSWORD is not set/],
    ['port not a number', { SUPABASE_port: 'abc' }, [], /SUPABASE_port must be a number/],
    ['transaction pooler (6543)', { SUPABASE_host: 'aws-1-ap-southeast-1.pooler.supabase.com', SUPABASE_port: '6543', SUPABASE_user: `postgres.${STAGING_REF}`, SUPABASE_DB_PASSWORD: SENTINEL_PW }, [], /transaction pooler/],
    ['database user for ANOTHER project than SUPABASE_URL', { SUPABASE_host: 'aws-1-ap-southeast-1.pooler.supabase.com', SUPABASE_user: 'postgres.zzzzzzzzzzzzzzzzzzzz', SUPABASE_DB_PASSWORD: SENTINEL_PW }, [], /DIFFERENT project|mixes|REFUSED/],
    ['a remote host that does not identify a project', { SUPABASE_host: 'db.example.com', SUPABASE_user: 'postgres', SUPABASE_DB_PASSWORD: SENTINEL_PW }, [], /does not identify a Supabase project/],
    ['local database without the test-only flag', { NIVENXA_STAGING_LOCAL_TEST: '0' }, [], /only accepted for the safety tests/],
  ]
  for (const [label, over, drop, re] of cfgCases) {
    r = launch(envFile('cfg.env', over, drop), 'read', ['node', STAGING, 'check'])
    check(`invalid configuration (${label}): non-zero, a reason is given, NO connection attempted, no credential printed`, r.status !== 0 && r.status !== 5 && re.test(outputOf(r)) && /no connection was attempted|REFUSED/.test(outputOf(r)) && leaks(r).length === 0, { s: r.status, leaks: leaks(r), o: outputOf(r).slice(0, 240) })
  }
  r = launch(envFile('unreach.env', { SUPABASE_host: '127.0.0.1', SUPABASE_port: '1', SUPABASE_DB_PASSWORD: SENTINEL_PW }), 'read', ['node', STAGING, 'check'])
  check('failed database connection (nothing listening): exit 2, sanitised, no credential printed, never reported as success', r.status === 2 && /ERR/.test(outputOf(r)) && leaks(r).length === 0, { s: r.status, leaks: leaks(r), o: outputOf(r).slice(0, 240) })
  r = launch(envFile('badpw.env', { SUPABASE_DB_PASSWORD: SENTINEL_PW, SUPABASE_database: TEMPLATE }), 'read', ['node', STAGING, 'check'])
  check('wrong database password: non-zero and the wrong password is not echoed', r.status !== 0 && leaks(r).length === 0, { s: r.status, leaks: leaks(r) })
  r = spawnSync('node', [STAGING, 'check'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NIVENXA_TARGET: '' } })
  check('running staging.cjs directly (no launcher) is refused (exit 3)', r.status === 3, { s: r.status })
  r = launch(good, 'read', ['node', STAGING, 'frobnicate'])
  check('unknown command -> exit 2', r.status === 2 && /unknown command/.test(outputOf(r)), { s: r.status })
  r = launch(good, 'read', ['node', STAGING])
  check('no command -> exit 2', r.status === 2 && /no command given/.test(outputOf(r)), { s: r.status })
  r = launch(envFile('othproj.env', { SUPABASE_URL: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co', NEXT_PUBLIC_SUPABASE_URL: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co', NIVENXA_STAGING_LOCAL_TEST: '0' }), 'write', ['node', STAGING, 'users'])
  check('PER-WRITE TARGET CHECK: a write command aimed at a project that is NOT the declared staging project is refused even though it is "not production" (exit 2, nothing created)', r.status === 2 && /write refused: the configured project is not the declared staging project/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(-200) })
  r = launch(envFile('nokey.env', {}, ['SUPABASE_SECRET_KEY']), 'write', ['node', STAGING, 'users'])
  check('users without the secret key -> exit 2, nothing created', r.status === 2 && /SUPABASE_SECRET_KEY/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })

  // ── every supported command against a local stand-in for staging ──
  r = launch(good, 'read', ['node', STAGING, 'check'])
  check('check: exit 0, validation proven, prints references/counts only (sanitised)', r.status === 0 && /"publicTables"/.test(outputOf(r)) && /"mode": "local"/.test(outputOf(r)) && leaks(r).length === 0, { s: r.status, leaks: leaks(r), o: outputOf(r).slice(0, 300) })
  r = launch(good, 'write', ['node', STAGING, 'baseline', '--dry-run'])
  check('baseline --dry-run: exit 0, lists the plan, validation proven', r.status === 0 && /would apply, in order/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })
  r = launch(good, 'write', ['node', STAGING, 'baseline'])
  check('baseline on a NON-empty database is refused (exit 3) and changes nothing', r.status === 3 && /REFUSED/.test(outputOf(r)), { s: r.status })
  r = launch(good, 'write', ['node', STAGING, 'seed'])
  check('seed without the synthetic accounts is refused (exit 3)', r.status === 3, { s: r.status, o: outputOf(r).slice(0, 200) })
  r = launch(good, 'read', ['node', STAGING, 'parity'])
  check('parity: runs (exit 0 or 1 = identical or differences), proves validation, prints the total', [0, 1].includes(r.status) && /TOTAL unexplained differences/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(0, 200) })
  {
    // parity must neither hide drift nor fail on a DOCUMENTED platform difference (supabase/staging/intentional-differences.json)
    const db = await copyDb()
    const inDb = async (sql) => { const u = new URL(ADMIN); u.pathname = '/' + db; const c = new Client({ connectionString: u.toString() }); await c.connect(); try { await c.query(sql) } finally { await c.end() } }
    try {
      await inDb('create function public.rls_auto_enable() returns void language sql as $$ select 1 $$')
      r = launch(envFile('par.env', { SUPABASE_database: db }), 'read', ['node', STAGING, 'parity'])
      check('parity: the documented Supabase platform function is reported as INTENTIONAL and does not fail the check (exit 0)', r.status === 0 && /intentional \(documented\)/.test(outputOf(r)) && /unexplained differences[^:]*: 0 \(documented intentional differences: 1\)/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(-300) })
      await inDb('create function public.some_unexplained_function() returns void language sql as $$ select 1 $$')
      r = launch(envFile('par2.env', { SUPABASE_database: db }), 'read', ['node', STAGING, 'parity'])
      check('parity: an UNEXPLAINED extra object still fails the check (exit 1) and is named', r.status === 1 && /some_unexplained_function/.test(outputOf(r)) && /unexplained differences[^:]*: 1/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(-300) })
    } finally { await admin(`drop database if exists ${db} with (force)`) }
  }
  for (const c of ['apply-d1', 'apply-missing']) {
    const db = await copyDb()
    try {
      r = launch(envFile('w.env', { SUPABASE_database: db }), 'write', ['node', STAGING, c])
      check(`${c}: runs against a throw-away database copy, exit 0, validation proven`, r.status === 0 && /ok/.test(outputOf(r)), { s: r.status, o: outputOf(r).slice(-400) })
    } finally { await admin(`drop database if exists ${db} with (force)`) }
  }
  for (const c of ['users', 'baseline', 'seed', 'apply-d1', 'apply-missing']) {
    r = launch(envFile('p.env', { SUPABASE_URL: `https://${PROD_REF}.supabase.co`, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD_REF}.supabase.co` }), 'write', ['node', STAGING, c])
    check(`${c}: refused (exit 3) when the environment names PRODUCTION`, r.status === 3, { s: r.status })
  }
  const emptyCopy = path.join(tmp, 'staging-empty.cjs'); fs.writeFileSync(emptyCopy, '')
  r = launch(good, 'read', ['node', emptyCopy, 'check'])
  check('the exact NXP-026 failure: an EMPTY staging.cjs run through the launcher can never pass (exit 6)', r.status === 6, { s: r.status })

  // ── no credential in any file this tooling writes, and git hygiene ──
  const lib = require('../scripts/lib/conn-diagnostics.cjs')
  const msg = lib.sanitise(`failed postgresql://u:${SENTINEL_PW}@h:5432/db and key ${SENTINEL_KEY} and ${encodeURIComponent(SENTINEL_PW)}`, { SUPABASE_DB_PASSWORD: SENTINEL_PW, SUPABASE_SECRET_KEY: SENTINEL_KEY })
  check('sanitise(): removes connection strings, the password (also URL-encoded) and secret keys', !msg.includes(SENTINEL_PW) && !msg.includes('SentinelKey') && !/postgres(ql)?:\/\//.test(msg), msg)
  const tls = lib.tlsOptions({ NIVENXA_TARGET: 'staging' }, 'aws-1-ap-southeast-1.pooler.supabase.com')
  check('TLS default is STRICT (certificate verification on)', tls.ssl && tls.ssl.rejectUnauthorized === true, tls)
  check('TLS verification can only be disabled by an explicit STAGING-only override', lib.tlsOptions({ NIVENXA_ALLOW_INSECURE_TLS: '1', NIVENXA_TARGET: 'staging' }, 'h.example').ssl.rejectUnauthorized === false && lib.tlsOptions({ NIVENXA_ALLOW_INSECURE_TLS: '1' }, 'h.example').ssl.rejectUnauthorized === true)

  fs.rmSync(tmp, { recursive: true, force: true })
  console.log(`\nstaging-safety tests: ${pass} passed, ${fail} failed`)
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, results }, null, 2))
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('TEST HARNESS ERROR', e); process.exit(2) })

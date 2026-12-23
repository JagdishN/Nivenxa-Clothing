/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// The runner CLI's explicit session-pooler flags (production-shaped invocation): policy, parsing, and no credential in any output. NO database is contacted
// (every case is a refusal or a --dry-run). node tests/migrate-cli-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawnSync } = require('child_process')
const ROOT = path.resolve(__dirname, '..')
const CLI = path.join(ROOT, 'scripts', 'ops', 'migrate.cjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxcli-'))
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)) } }
const SECRET = 'Zq8vT4rLm2Xe9wQp' // secret-guard:allow synthetic test value
const PROD = 'pbntpdlvaikwmqagqnyi'
const STG = 'ynmqvpkkygbekowbodun'
const mig = path.join(tmp, 'm.sql'); fs.writeFileSync(mig, 'begin;\nselect 1;\ncommit;\n')
const sha = crypto.createHash('sha256').update(fs.readFileSync(mig)).digest('hex')
const envFile = path.join(tmp, '.env.x'); fs.writeFileSync(envFile, `FOO=1\nSUPABASE_DB_PASSWORD = "${SECRET}"\r\nOTHER=2\n`) // spaces around '=' and quotes, like the owner's real file
const ca = path.join(tmp, 'ca.crt')
const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(tmp, 'ca.key'), '-out', ca, '-days', '5', '-subj', '/CN=Test CA', '-addext', 'basicConstraints=critical,CA:TRUE'], { encoding: 'utf8' })
const base = (ref, extra = []) => ['--file', mig, '--sha256', sha, '--approval-ref', 'TEST-APPROVAL-0001', '--expect-ref', ref, '--pooler-host', 'aws-0-test-1.pooler.supabase.com', '--project-ref', ref, '--password-from-env-file', envFile, '--ca-file', ca, '--audit-dir', path.join(tmp, 'audit'), '--dry-run', ...extra]
const run = (args, env = {}) => { const r = spawnSync('node', [CLI, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NIVENXA_ALLOW_PRODUCTION_WRITE: '', NIVENXA_PRODUCTION_APPROVAL_REF: '', NIVENXA_TARGET: '', ...env } }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
const clean = (o) => !o.includes(SECRET) && !/postgres(ql)?:\/\//i.test(o)

if (gen.status !== 0) { console.log('SKIPPED: OpenSSL unavailable (not a pass)') } else {
  let r = run(base(PROD))
  check('production: blocked by default even with correct flags (exit 3)', r.code === 3 && /PRODUCTION is blocked by default/.test(r.out) && clean(r.out), r)
  r = run(base(PROD), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'OTHER-REF-123' })
  check('production: a DIFFERENT approval reference is refused (exit 3)', r.code === 3 && /blocked by default/.test(r.out), r)
  r = run(base(PROD), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('production: written approval + matching reference pass the target rules, then the package rule refuses a test file (CR-08); NO connection made, password (read from a file with spaces and quotes) never shown', r.code === 3 && /test-only file never runs on a hosted database/.test(r.out) && clean(r.out), r)
  r = run(base(PROD).map((a, i, arr) => (arr[i - 1] === '--expect-ref' ? STG : a)), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('a wrong --expect-ref (staging reference for a production connection) is refused', r.code === 3 && /expect-ref/.test(r.out) && clean(r.out), r)
  r = run(base(STG))
  check('staging reference without NIVENXA_TARGET=staging is refused (not declared)', r.code === 3 && /not declared as staging/.test(r.out), r)
  r = run(base(STG), { NIVENXA_TARGET: 'staging' })
  check('staging: with the staging declaration the package rule decides: a test file is refused (CR-08)', r.code === 3 && /test-only file never runs on a hosted database/.test(r.out) && clean(r.out), r)
  r = run(base(PROD).map((a, i, arr) => (arr[i - 1] === '--ca-file' ? path.join(tmp, 'missing.crt') : a)), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('a missing CA file stops the run (exit 2) with a clear message', r.code === 2 && /does not exist/.test(r.out) && clean(r.out), r)
  const noPw = path.join(tmp, '.env.nopw'); fs.writeFileSync(noPw, 'FOO=1\n')
  r = run(base(PROD).map((a, i, arr) => (arr[i - 1] === '--password-from-env-file' ? noPw : a)), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('a password file without SUPABASE_DB_PASSWORD stops the run (exit 2)', r.code === 2 && /not set in the given file/.test(r.out), r)
  r = run(base(PROD).filter((a, i, arr) => a !== '--ca-file' && arr[i - 1] !== '--ca-file'), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('omitting --ca-file means no run: strict TLS needs an explicit trust anchor (exit 2)', r.code === 2 && /required together/.test(r.out), r)
  r = run(base(PROD, ['--sha256', 'a'.repeat(64)]).filter((a, i, arr) => !(a === sha && arr[i - 1] === '--sha256')), { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: 'TEST-APPROVAL-0001' })
  check('a wrong migration SHA-256 is refused before anything else (exit 3)', r.code === 3 && /does not equal the approved value/.test(r.out) && clean(r.out), r)
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nmigrate-cli tests: ${pass} passed, ${fail} failed`)
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, results }, null, 2))
process.exit(fail ? 1 : 0)

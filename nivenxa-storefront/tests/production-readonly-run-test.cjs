/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// The production read-only runner's gates and the static read-only guard. NO database is contacted (every case is a refusal or a --dry-run).  node tests/production-readonly-run-test.cjs [results.json]
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const ROOT = path.resolve(__dirname, '..')
const CLI = path.join(ROOT, 'scripts', 'ops', 'production-readonly-run.cjs')
const { checkReadOnlyScript, sha256 } = require(path.join(ROOT, 'scripts', 'lib', 'readonly-sql-guard.cjs'))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxro-'))
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) pass++; else { fail++; console.log('FAIL', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)) } }
const SECRET = 'Zq8vT4rLm2Xe9wQp' // secret-guard:allow synthetic test value

// --- guard unit tests
const bad = {
  'insert': 'insert into t values (1)', 'update': 'update t set a=1', 'delete': 'delete from t', 'drop': 'drop table t', 'create': 'create table t(a int)', 'two statements': 'select 1; select 2',
  'write hidden after select': 'select 1; delete from t', 'cte writes': 'with x as (delete from t returning 1) select * from x', 'set': "set role postgres", 'begin': 'begin', 'do block': "do $$ begin end $$",
  'copy': 'copy t to stdout', 'lock': 'lock table t', 'nextval': "select nextval('s')", 'advisory lock': 'select pg_advisory_lock(1)', 'sleep': 'select pg_sleep(100)', 'set_config': "select set_config('a','b',false)",
  'dblink': "select * from dblink('x','select 1') as t(a int)", 'terminate': 'select pg_terminate_backend(1)', 'read file': "select pg_read_file('/etc/passwd')", 'not a select': 'explain select 1', 'empty': '',
}
for (const [k, v] of Object.entries(bad)) check(`guard refuses: ${k}`, !checkReadOnlyScript(v).ok, v)
check('guard accepts a plain SELECT', checkReadOnlyScript('select count(*) from living_flats').ok)
check('guard accepts a WITH ... SELECT with comments and a trailing semicolon', checkReadOnlyScript('-- delete everything\nwith a as (select 1 as x) /* update */ select x from a;').ok)
check("guard ignores forbidden words inside string literals ('delete me')", checkReadOnlyScript("select 'delete me; drop table x' as t").ok)
check('guard is not fooled by a keyword hidden after a comment on the same line', !checkReadOnlyScript('select 1 -- harmless\n; drop table t').ok)
check('guard sees a function call with a schema prefix', !checkReadOnlyScript("select pg_catalog.pg_sleep(1)").ok)
const prod = fs.readdirSync('D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/Production-ReadOnly-Scripts').filter((f) => /^P\d+.*\.sql$/.test(f))
for (const f of prod) check(`every assessment script passes the guard: ${f}`, checkReadOnlyScript(fs.readFileSync(path.join('D:/Nivenxa Clothing/Stage1-Reports/Living-Redesign-Assessment/Production-ReadOnly-Scripts', f), 'utf8')).ok)

// --- CLI gates (no connection)
const good = path.join(tmp, 'ok.sql'); fs.writeFileSync(good, 'select 1 as x;\n')
const goodSha = sha256(fs.readFileSync(good))
const badFile = path.join(tmp, 'bad.sql'); fs.writeFileSync(badFile, 'select 1; delete from t;\n')
const badSha = sha256(fs.readFileSync(badFile))
const env = path.join(tmp, '.env.x'); fs.writeFileSync(env, `FOO=1\nSUPABASE_DB_PASSWORD = "${SECRET}"\r\n`)
const ca = path.join(tmp, 'ca.crt')
const gen = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(tmp, 'ca.key'), '-out', ca, '-days', '5', '-subj', '/CN=Test CA', '-addext', 'basicConstraints=critical,CA:TRUE'], { encoding: 'utf8' })
const args = (o = {}) => { const m = { '--file': good, '--sha256': goodSha, '--approval-ref': 'TEST-READ-0001', '--pooler-host': 'aws-0-test-1.pooler.supabase.com', '--project-ref': 'pbntpdlvaikwmqagqnyi', '--password-from-env-file': env, '--ca-file': ca, ...o }; return Object.entries(m).flatMap(([k, v]) => (v === null ? [] : [k, v])) }
const run = (a, envx = {}) => { const r = spawnSync('node', [CLI, ...a], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NIVENXA_ALLOW_PRODUCTION_READ: '', NIVENXA_PRODUCTION_READ_APPROVAL_REF: '', ...envx } }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
const OK = { NIVENXA_ALLOW_PRODUCTION_READ: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_READ_APPROVAL_REF: 'TEST-READ-0001' }
const clean = (o) => !o.includes(SECRET) && !/postgres(ql)?:\/\//i.test(o)
if (gen.status !== 0) { console.log('SKIPPED CLI cases: OpenSSL unavailable (not a pass)') } else {
  let r = run(args({ '--dry-run': '' }).filter((x) => x !== ''))
  check('dry run without approval variables is accepted and makes NO connection (exit 0)', r.code === 0 && /dry_run_ok/.test(r.out) && clean(r.out), r)
  r = run(args())
  check('real run without the approval variables is refused (exit 3)', r.code === 3 && /needs NIVENXA_ALLOW_PRODUCTION_READ/.test(r.out), r)
  r = run(args(), { NIVENXA_ALLOW_PRODUCTION_READ: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_READ_APPROVAL_REF: 'OTHER-REF-999' })
  check('a DIFFERENT approval reference is refused (exit 3)', r.code === 3, r)
  r = run(args(), { NIVENXA_ALLOW_PRODUCTION_READ: '1' })
  check('the old "=1" switch is NOT enough (exit 3)', r.code === 3, r)
  r = run(args({ '--sha256': 'a'.repeat(64) }), OK)
  check('a wrong SHA-256 is refused before anything else (exit 3, nothing run)', r.code === 3 && /does not equal the approved value/.test(r.out), r)
  r = run(args({ '--file': badFile, '--sha256': badSha }), OK)
  check('a script containing a write is refused by the read-only gate even with the right checksum (exit 3)', r.code === 3 && /read-only gate/.test(r.out), r)
  r = run(args({ '--project-ref': 'ynmqvpkkygbekowbodun' }), OK)
  check('a project reference other than production is refused (exit 3)', r.code === 3 && /not the production project reference/.test(r.out), r)
  r = run(args({ '--pooler-host': 'db.pbntpdlvaikwmqagqnyi.supabase.co' }), OK)
  check('the direct database host (not the session pooler) is refused (exit 2)', r.code === 2 && /pooler host/.test(r.out), r)
  r = run(args({ '--ca-file': null }), OK)
  check('omitting --ca-file means no run (exit 2)', r.code === 2, r)
  r = run(args({ '--ca-file': path.join(tmp, 'missing.crt') }), OK)
  check('a missing CA file stops the run (exit 2)', r.code === 2 && /CA file problem/.test(r.out) && clean(r.out), r)
  r = run(args({ '--statement-timeout': '15; drop table x' }), OK)
  check('a malformed timeout value is refused (exit 2)', r.code === 2, r)
}
fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\nproduction-readonly-run tests: ${pass} passed, ${fail} failed`)
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), pass, fail, results }, null, 2))
process.exit(fail ? 1 : 0)

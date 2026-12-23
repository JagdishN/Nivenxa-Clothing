/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// ONE reproducible verification command for NIVENXA Living (code review CR-10, 18 Dec 2026). LOCAL ONLY: it never contacts a hosted Supabase project
// (staging or production). Every child process gets an environment with ALL Supabase settings removed, the build gets unreachable placeholder values, and
// database suites run only against a LOCAL PostgreSQL named in NIVENXA_TEST_DATABASE_URL (refused otherwise). Hosted verification and disaster-recovery
// execution are separate, owner-approved activities and are NOT part of this command.
//
//   node scripts/ops/verify-living.cjs [--stages checksums,secrets,env,lint,types,unit,pglite,db,build] [--out result.json] [--keep-going]
//   npm run verify:living
//
// Stages (default: all but pglite; "db" is skipped with a clear NOT RUN line when NIVENXA_TEST_DATABASE_URL is not set):
//   checksums  migration checksums (verify-migration-consistency)       secrets  current tracked files (secret-guard repo)
//   env        environment templates hold no values                    lint     ESLint on Living code, scripts and tests
//   types      TypeScript type check of the whole application         unit     unit tests (tests/unit)
//   pglite     in-memory database tests (tests/db)                     db       Living suites on real local PostgreSQL 17 (tests/db-real)
//   build      production build into .next-verify (tsconfig.json is restored byte for byte afterwards)
// The db stage needs the template database nivenxa_baseline_production on that server:
//   node scripts/staging/build-baseline-local.cjs --state production --out <any.json>
// The R52 tool safety test (tests/db-real/r52-restore-safety-test.cjs) needs a SECOND, dedicated throwaway local cluster with no nivenxa_* databases,
// because the R52 tool refuses any server that holds one (the baseline template is one). Name it in NIVENXA_R52_TEST_DATABASE_URL (its "postgres" database,
// a different server from NIVENXA_TEST_DATABASE_URL). Without it the test is reported NOT RUN, never passed silently.
const fs = require('fs'), path = require('path')
const { spawnSync } = require('child_process')
const ROOT = path.resolve(__dirname, '..', '..')
const args = process.argv.slice(2)
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null }
const ALL = ['checksums', 'secrets', 'env', 'lint', 'types', 'unit', 'pglite', 'db', 'build']
// pglite is not a default stage: tests/db/living-authz-test.cjs (NXP-018, in memory) can no longer apply the NXP-018 package, whose preconditions now demand
// the exact production policies; tests/db-real/living-nxp018-test.cjs covers it on real PostgreSQL. Run it explicitly with --stages pglite.
const DEFAULT = ALL.filter((s) => s !== 'pglite')
const stages = arg('--stages') ? arg('--stages').split(',').map((s) => s.trim()) : DEFAULT
const bad = stages.filter((s) => !ALL.includes(s)); if (bad.length) { console.error('unknown stage(s): ' + bad.join(', ')); process.exit(2) }
const keepGoing = args.includes('--keep-going')

// child environment: no hosted Supabase settings at all
const clean = () => { const e = {}; for (const [k, v] of Object.entries(process.env)) if (!/^(SUPABASE_|NEXT_PUBLIC_SUPABASE|STAGING_SUPABASE|NIVENXA_TARGET|NIVENXA_ALLOW_|ANTHROPIC_|R52_)/i.test(k)) e[k] = v; return e }
const DBURL = process.env.NIVENXA_TEST_DATABASE_URL
if (DBURL) {
  const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
  let kind = null; try { kind = assertTestDatabaseTarget(DBURL).kind } catch { kind = null }
  if (kind !== 'local') { console.error('NIVENXA_TEST_DATABASE_URL must name a LOCAL PostgreSQL: refused.'); process.exit(3) }
}
const R52URL = process.env.NIVENXA_R52_TEST_DATABASE_URL
if (R52URL) {
  const { assertTestDatabaseTarget } = require('../lib/target-guard.cjs')
  let kind = null; try { kind = assertTestDatabaseTarget(R52URL).kind } catch { kind = null }
  if (kind !== 'local') { console.error('NIVENXA_R52_TEST_DATABASE_URL must name a LOCAL PostgreSQL: refused.'); process.exit(3) }
  const a = new URL(R52URL), b = DBURL ? new URL(DBURL) : null
  if (b && a.hostname === b.hostname && (a.port || '5432') === (b.port || '5432')) { console.error('NIVENXA_R52_TEST_DATABASE_URL must be a DIFFERENT server from NIVENXA_TEST_DATABASE_URL (the R52 tool refuses a server holding nivenxa_* databases): refused.'); process.exit(3) }
  if (a.pathname !== '/postgres') { console.error('NIVENXA_R52_TEST_DATABASE_URL must name the "postgres" database of the dedicated cluster: refused.'); process.exit(3) }
}
const dbEnv = () => ({ ...clean(), NIVENXA_TEST_DATABASE_URL: DBURL, NIVENXA_TEST_PG_ADMIN_URL: DBURL, NIVENXA_TEMPLATE_DB: 'nivenxa_baseline_production', NIVENXA_DB_SSL: '0' })

const results = []
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
function run(stage, name, cmd, argv, env, timeoutMs = 900000) {
  const t0 = Date.now()
  const r = spawnSync(cmd, argv, { cwd: ROOT, env, encoding: 'utf8', timeout: timeoutMs, shell: cmd.endsWith('.cmd'), maxBuffer: 64 * 1024 * 1024 })
  const out = (r.stdout || '') + (r.stderr || '')
  const tap = out.match(/# pass (\d+)[\s\S]*?# fail (\d+)/)
  const passed = (out.match(/(\d+)\/(\d+) passed/) || (tap ? [`${tap[1]} passed, ${tap[2]} failed`] : []))
  const ok = r.status === 0
  const res = { stage, name, ok, exit: r.status, seconds: Math.round((Date.now() - t0) / 100) / 10, counts: passed[0] || null, tail: ok ? undefined : out.split('\n').filter((l) => /FAIL|ERR|error|Error/.test(l)).slice(0, 6).join('\n').slice(0, 1200) || out.slice(-800) }
  results.push(res)
  console.log(`${ok ? 'PASS' : 'FAIL'} [${stage}] ${name}${res.counts ? ' (' + res.counts + ')' : ''} ${res.seconds}s${ok ? '' : '\n' + res.tail.split('\n').map((l) => '      ' + l).join('\n')}`)
  return ok
}
const notRun = (stage, why) => { results.push({ stage, name: stage, ok: null, notRun: why }); console.log(`NOT RUN [${stage}] ${why}`) }

const DB_SUITES = () => {
  const d = path.join(ROOT, 'tests', 'db-real')
  const files = fs.readdirSync(d)
  const node = files.filter((f) => /^living-.*-test\.cjs$/.test(f)).sort()
  node.push('backup-roundtrip-test.cjs', 'restore-privileges-test.cjs', 'cumulative-verification-test.cjs', 'upgrade-equivalence-test.cjs', 'release-rehearsal.cjs', 'release-rehearsal-extensions.cjs', 'migration-history-test.cjs', 'migration-runner-test.cjs')
  const tsx = files.filter((f) => /\.test\.ts$/.test(f)).sort()
  return { node, tsx }
}

;(async () => {
  console.log(`== NIVENXA Living verification (local only) - stages: ${stages.join(', ')} ==`)
  const stop = () => !keepGoing && results.some((r) => r.ok === false)
  for (const stage of stages) {
    if (stop()) { notRun(stage, 'an earlier stage failed (use --keep-going to continue)'); continue }
    if (stage === 'checksums') run(stage, 'migration checksums', process.execPath, ['scripts/ops/verify-migration-consistency.cjs'], clean())
    else if (stage === 'secrets') run(stage, 'tracked files hold no secret values', process.execPath, ['scripts/ops/secret-guard.cjs', 'repo'], clean())
    else if (stage === 'env') run(stage, 'environment templates', process.execPath, ['scripts/ops/check-env-templates.cjs'], clean())
    else if (stage === 'lint') run(stage, 'ESLint: Living code, recovery scripts and tests', npx, ['eslint', 'src/app/living', 'src/lib/living', 'src/app/api/v1/living', 'scripts/ops', 'scripts/lib', 'tests/db-real', 'tests/unit'], clean())
    else if (stage === 'types') run(stage, 'TypeScript type check', npx, ['tsc', '--noEmit', '-p', 'tsconfig.json'], clean())
    else if (stage === 'unit') run(stage, 'unit tests', npx, ['tsx', '--test', ...fs.readdirSync(path.join(ROOT, 'tests', 'unit')).filter((f) => f.endsWith('.test.ts')).map((f) => 'tests/unit/' + f)], clean())
    else if (stage === 'pglite') { run(stage, 'tests/db/living-authz-test.cjs', process.execPath, ['tests/db/living-authz-test.cjs'], clean()) }
    else if (stage === 'db') {
      if (!DBURL) { notRun(stage, 'NIVENXA_TEST_DATABASE_URL (local PostgreSQL 17 with nivenxa_baseline_production) is not set'); continue }
      const { node, tsx } = DB_SUITES()
      for (const f of node) { run(stage, f, process.execPath, [path.join('tests', 'db-real', f)], dbEnv()); if (stop()) break }
      if (!stop()) {
        if (R52URL) run(stage, 'r52-restore-safety-test.cjs', process.execPath, [path.join('tests', 'db-real', 'r52-restore-safety-test.cjs')], { ...clean(), NIVENXA_TEST_DATABASE_URL: R52URL, NIVENXA_DB_SSL: '0', R52_TEST_DEDICATED_CLUSTER: '1' })
        else notRun(stage, 'r52-restore-safety-test.cjs: set NIVENXA_R52_TEST_DATABASE_URL to the "postgres" database of a second, dedicated throwaway local cluster')
      }
      if (!stop()) for (const f of tsx) { run(stage, f, npx, ['tsx', path.join('tests', 'db-real', f)], dbEnv()); if (stop()) break }
    } else if (stage === 'build') {
      const tsPath = path.join(ROOT, 'tsconfig.json'), tsBefore = fs.readFileSync(tsPath)
      const placeholders = { NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9', SUPABASE_URL: 'http://127.0.0.1:9', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'verify-placeholder', SUPABASE_PUBLISHABLE_KEY: 'verify-placeholder', NIVENXA_DIST_DIR: '.next-verify', NEXT_TELEMETRY_DISABLED: '1' }
      try { run(stage, 'production build (.next-verify, unreachable placeholder Supabase settings)', npx, ['next', 'build'], { ...clean(), ...placeholders }, 1800000) }
      finally { if (!fs.readFileSync(tsPath).equals(tsBefore)) { fs.writeFileSync(tsPath, tsBefore); console.log('       tsconfig.json restored byte for byte after the build') } }
    }
  }
  const failed = results.filter((r) => r.ok === false).length, passed = results.filter((r) => r.ok === true).length, nr = results.filter((r) => r.ok === null).length
  console.log(`\n${failed ? 'FAILED' : 'PASSED'}: ${passed} passed, ${failed} failed, ${nr} not run`)
  const out = arg('--out'); if (out) fs.writeFileSync(out, JSON.stringify({ tool: 'verify-living.cjs', at: new Date().toISOString(), stages, results }, null, 1))
  process.exit(failed ? 1 : 0)
})()

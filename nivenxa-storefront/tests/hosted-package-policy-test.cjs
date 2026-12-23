/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// CR-08: what the migration runner accepts for a HOSTED database (staging or production). NO database is contacted: every case is a refusal before connecting, or a dry run. A client that tries to connect fails the test.
//   node tests/hosted-package-policy-test.cjs [results.json]
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto')
const { runMigration, initHistory, sha256File, HISTORY_DDL } = require('../scripts/ops/migrate.cjs')
const { build, FILE } = require('../scripts/ops/build-hosted-register.cjs')
const manifest = require('../scripts/lib/migration-manifest.cjs')
const ROOT = path.resolve(__dirname, '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nxhost-'))
const results = []; let fails = 0, connected = 0
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(detail).slice(0, 400))) }
const STG = 'ynmqvpkkygbekowbodun', PROD = 'pbntpdlvaikwmqagqnyi', REF = 'TEST-APPROVAL-0008'
const conn = (ref) => ({ ssl: { rejectUnauthorized: true }, connectionString: `postgres://postgres.${ref}:x@aws-1-test-1.pooler.supabase.com:5432/postgres` })
const ENV = { [STG]: { NIVENXA_TARGET: 'staging' }, [PROD]: { NIVENXA_ALLOW_PRODUCTION_WRITE: 'I_HAVE_WRITTEN_APPROVAL', NIVENXA_PRODUCTION_APPROVAL_REF: REF } }
const reg = JSON.parse(fs.readFileSync(FILE, 'utf8'))
const fileOf = (k) => { const m = manifest.load().packages.find((p) => p.key === k); return m ? path.join(manifest.dir, m.file) : path.join(ROOT, 'supabase', reg.packages.find((p) => p.key === k).file) }
const go = (ref, o = {}) => runMigration({ approvalRef: REF, connection: conn(ref), expectRef: ref, auditDir: path.join(tmp, 'audit'), clientFactory: () => ({ on() {}, connect: async () => { connected++; throw new Error('no connection in this test') }, query: async () => { throw new Error('no') }, end: async () => {} }), sha256: o.file ? sha256File(o.file) : undefined, ...o }, ENV[ref])
const refused = (r, re) => r.outcome === 'refused' && r.exitCode === 3 && re.test(r.error)
const approval = (k, o = {}) => ({ package: k, sha256: sha256File(fileOf(k)), target: 'staging', projectRef: STG, approvalRef: REF, approvedOn: '2026-12-19', state: 'open', ...o })
const withApproval = (...a) => ({ ...reg, approvals: a })

;(async () => {
  check('the register lists every package outside the manifest, each recovery switch included, with the checksum of its file', JSON.stringify(reg.packages) === JSON.stringify(build()))
  check('no identifier means two things (manifest and register)', !reg.packages.some((p) => manifest.load().packages.some((m) => m.key === p.key)) && new Set(reg.packages.map((p) => p.key)).size === reg.packages.length)
  check('every approval in the register names a known package, its current checksum, a target, a project and a reference', reg.approvals.every((a) => a.package && /^[0-9a-f]{64}$/.test(a.sha256) && ['staging', 'production'].includes(a.target) && a.projectRef && String(a.approvalRef).length >= 8 && ['open', 'executed', 'withdrawn'].includes(a.state)))
  check('TODAY NOTHING IS APPROVED: the register holds no open approval (7m, 7n, 7o and CR-02 Part A stay local)', reg.approvals.filter((a) => a.state === 'open').length === 0, reg.approvals)
  const syn = path.join(tmp, 'syn_ok.sql'); fs.writeFileSync(syn, 'select 1;\n')
  for (const ref of [STG, PROD]) {
    const t = ref === STG ? 'staging' : 'production'
    check(`${t}: the tool's own test file (as on 4 December) is refused`, refused(await go(ref, { file: syn }), /test-only file never runs/))
    check(`${t}: the same test file is refused under a real package name too`, refused(await go(ref, { file: syn, packageKey: '7m' }), /test-only file never runs/))
    check(`${t}: a real package file WITHOUT --package is refused`, refused(await go(ref, { file: fileOf('7m') }), /needs --package/))
    check(`${t}: an unknown package name is refused`, refused(await go(ref, { file: fileOf('7m'), packageKey: '9z' }), /not a known package/))
    for (const k of ['7m', '7n', '7o', '7p', '7q', '7r', '7s', '7t', '7u', 'cr02a', 'recovery:' + 'earlier-record-protection']) check(`${t}: package ${k} is refused: no owner approval`, refused(await go(ref, { file: fileOf(k), packageKey: k }), /no open owner approval/))
    check(`${t}: a dry run is refused in the same way (it shows what the real run would say)`, refused(await go(ref, { file: fileOf('7m'), packageKey: '7m', dryRun: true }), /no open owner approval/))
    check(`${t}: the file of one package cannot run under the name of another`, refused(await go(ref, { file: fileOf('7n'), packageKey: '7m' }), /not the registered file/))
    check(`${t}: --no-history is refused`, refused(await go(ref, { file: fileOf('7m'), packageKey: '7m', noHistory: true }), /--no-history/))
    let e = null; try { await initHistory({ approvalRef: REF, connection: conn(ref), expectRef: ref, clientFactory: () => { connected++; throw new Error('no') } }, ENV[ref]) } catch (x) { e = x.message }
    check(`${t}: creating or changing the history table needs its own approval`, /history-bootstrap has no open owner approval/.test(e || ''), e)
  }
  // with an approval (given by the test, possible only for a dry run): exactly that package, project and reference
  const ok = await go(STG, { file: fileOf('7m'), packageKey: '7m', dryRun: true, register: withApproval(approval('7m')) })
  check('with the matching approval the package is accepted (dry run) and carries its name and dependencies', ok.outcome === 'dry_run_ok' && ok.packageKey === '7m' && Array.isArray(ok.requires) && ok.requires.length > 0, ok)
  const own = await go(STG, { file: fileOf('cr02a'), packageKey: 'cr02a', dryRun: true, register: withApproval(approval('cr02a')) })
  check('a package outside the manifest is accepted by its register name', own.outcome === 'dry_run_ok' && own.packageKey === 'cr02a', own)
  for (const [what, o] of [['another project', { projectRef: PROD }], ['another target', { target: 'production' }], ['another reference', { approvalRef: 'SOMETHING-ELSE' }], ['an older checksum', { sha256: 'a'.repeat(64) }], ['already executed', { state: 'executed' }], ['withdrawn', { state: 'withdrawn' }]])
    check(`an approval for ${what} does not count`, refused(await go(STG, { file: fileOf('7m'), packageKey: '7m', dryRun: true, register: withApproval(approval('7m', o)) }), /no open owner approval/))
  check('running the same file again needs an approval that says so', refused(await go(STG, { file: fileOf('7m'), packageKey: '7m', dryRun: true, allowRerun: true, register: withApproval(approval('7m')) }), /does not cover --allow-rerun/))
  check('A REAL RUN READS ONLY THE COMMITTED REGISTER: an approval handed in by the caller is ignored', refused(await go(STG, { file: fileOf('7m'), packageKey: '7m', register: withApproval(approval('7m')) }), /no open owner approval/))
  const copy = path.join(tmp, path.basename(fileOf('7m'))); fs.copyFileSync(fileOf('7m'), copy)
  check('a copy of the file outside the repository is refused, whatever its name', refused(await go(STG, { file: copy, packageKey: '7m', dryRun: true, register: withApproval(approval('7m')) }), /test-only file|not the registered file/))
  check('local databases are not affected: a dry run of any file works there as before', (await runMigration({ file: syn, sha256: sha256File(syn), approvalRef: REF, connection: { connectionString: 'postgres://postgres:x@localhost:1/postgres' }, dryRun: true }, {})).outcome === 'dry_run_ok')
  check('the checksum of the history table definition is the registered one', reg.packages.find((p) => p.key === 'history-bootstrap').sha256 === crypto.createHash('sha256').update(HISTORY_DDL).digest('hex'))
  check('NO CONNECTION WAS ATTEMPTED by any of these cases', connected === 0, connected)
  fs.rmSync(tmp, { recursive: true, force: true })
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), results }, null, 1))
  console.log(`\n${results.length - fails}/${results.length} passed`); process.exit(fails ? 1 : 0)
})().catch((e) => { console.error(e); process.exit(1) })

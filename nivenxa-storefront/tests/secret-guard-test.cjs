/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Tests of the secret guard with SYNTHETIC values only, built at run time (so this file itself contains no secret-shaped literal). Real commits are attempted in a throwaway Git repository in the OS temp folder.
//   node --test tests/secret-guard-test.cjs
const { test } = require('node:test'), assert = require('node:assert/strict')
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process')
const D = require('../scripts/lib/secret-detect.cjs')
const GUARD = path.join(__dirname, '..', 'scripts', 'ops', 'secret-guard.cjs'), HOOK = path.join(__dirname, '..', '..', '.githooks', 'pre-commit')
const A = (n, c = 'Q') => c.repeat(n)
const S = { // synthetic, built from parts
  secretKey: 'sb_' + 'secret_' + A(24, 'k') + '7', publishable: 'sb_' + 'publishable_' + A(24, 'p') + '3', jwt: 'ey' + 'J' + A(20, 'h') + '.' + A(20, 'p') + '.' + A(20, 's'),
  anthropic: 'sk-' + 'ant-' + A(30, 'a') + '1', dbUrl: 'post' + 'gres://admin:' + 'Zq8' + 'x7' + 'Lp2Rt@db.example.test:5432/postgres', aws: 'AK' + 'IA' + A(16, 'Z'), gh: 'gh' + 'p_' + A(36, 'g'),
  slack: 'xo' + 'xb-' + A(20, '1') + '-abc', pem: '-----BEGIN ' + 'PRIVATE KEY-----',
}
const names = (line) => D.scanLine(line).map((f) => f.pattern)

test('every secret type is detected, and the finding carries no value (only pattern, length, fingerprint)', () => {
  const cases = [[S.secretKey, 'supabase-secret-key'], [S.publishable, 'supabase-publishable-key'], [S.jwt, 'jwt'], [S.anthropic, 'anthropic-key'], [S.dbUrl, 'database-url-with-password'], [S.aws, 'aws-access-key-id'], [S.gh, 'github-token'], [S.slack, 'slack-token'], [S.pem, 'private-key-block']]
  for (const [v, p] of cases) { const f = D.scanLine('const x = "' + v + '"'); assert.ok(f.some((x) => x.pattern === p), p); assert.ok(!JSON.stringify(f).includes(v), 'value leaked: ' + p); assert.deepEqual(Object.keys(f[0]).sort(), ['fingerprint', 'length', 'pattern']) }
  assert.ok(names('DB_PASSWORD = "' + 'Hq4' + 'z9Tr3' + 'Wm1x"').includes('assigned-secret-env'))
})
test('placeholders, code references and the explicit allow marker are not findings', () => {
  for (const l of ['SUPABASE_SECRET_KEY=<set in .env.local>', 'password: process.env.DB_PASSWORD', 'password: opts.password', 'password: e.SUPABASE_DB_PASSWORD', 'token = "your-token-here"', 'const k = "' + S.secretKey + '" // secret-guard:allow synthetic test value', 'url = postgres://user:<password>@host/db'])
    assert.deepEqual(D.scanLine(l), [], l)
})
test('example files: placeholders only. A real-looking value, a sensitive setting with a non-placeholder value, and a real project address are all rejected', () => {
  assert.deepEqual(D.validateEnvExample('A_URL=http://localhost:3000\nSUPABASE_SECRET_KEY=<set in .env.local>\nSUPABASE_DB_PASSWORD=\nFLAG=true\n# comment\n'), [])
  const bad = D.validateEnvExample('SUPABASE_SECRET_KEY=' + S.secretKey + '\nADMIN_PASSWORD=hunter2hunter2\nNEXT_PUBLIC_SUPABASE_URL=https://' + A(20, 'a') + '.supabase.co\nSUPABASE_DB_PASSWORD=' + 'Hq4' + 'z9Tr3' + 'Wm1x\n')
  assert.equal(bad.length, 4); assert.ok(bad.every((p) => !JSON.stringify(p).includes(S.secretKey)))
  assert.equal(D.validateEnvExample('NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co\n').length, 0)
})
test('private files are recognised by name whatever .gitignore says; templates and public keys are not', () => {
  for (const f of ['.env', '.env.local', '.env.staging.local', 'nivenxa-storefront/.env.production', 'cert/server.pem', 'keys/backup.key', 'id_rsa', 'service-account-prod.json', 'credentials.json']) assert.ok(D.isPrivateFile(f), f)
  for (const f of ['.env.local.example', '.env.staging.example', '.env.sample', 'keys/backup.key.pub', 'id_rsa.pub', 'README.md', 'src/env.ts']) assert.equal(D.isPrivateFile(f), null, f)
})
test('known local secrets are recognised even where no pattern fits (cross-check with the private env files)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nxsg-')); fs.mkdirSync(path.join(root, 'nivenxa-storefront'))
  const odd = 'plain' + 'Words' + 'Only' + 'Here9'; fs.writeFileSync(path.join(root, 'nivenxa-storefront', '.env.staging.local'), 'SUPABASE_DB_PASSWORD=' + odd + '\nPUBLIC_NAME=short\n')
  const sec = D.loadLocalSecrets(root); assert.equal(sec.size, 1)
  const f = D.crossCheckLine('some text ' + odd + ' more', sec); assert.equal(f.length, 1); assert.equal(f[0].knownAs, '.env.staging.local:SUPABASE_DB_PASSWORD'); assert.ok(!JSON.stringify(f).includes(odd)); assert.deepEqual(D.crossCheckLine('nothing here', sec), [])
})

// ── real commits in a throwaway repository ──
function repo() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'nxsg-git-')), g = (...a) => spawnSync('git', a, { cwd: r, encoding: 'utf8' })
  g('init', '-q'); g('config', 'user.email', 'test@example.invalid'); g('config', 'user.name', 'test'); g('config', 'commit.gpgsign', 'false')
  fs.mkdirSync(path.join(r, '.githooks')); fs.mkdirSync(path.join(r, 'nivenxa-storefront', 'scripts', 'ops'), { recursive: true }); fs.mkdirSync(path.join(r, 'nivenxa-storefront', 'scripts', 'lib'), { recursive: true })
  fs.copyFileSync(GUARD, path.join(r, 'nivenxa-storefront', 'scripts', 'ops', 'secret-guard.cjs')); fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'secret-detect.cjs'), path.join(r, 'nivenxa-storefront', 'scripts', 'lib', 'secret-detect.cjs'))
  fs.writeFileSync(path.join(r, '.githooks', 'pre-commit'), fs.readFileSync(HOOK, 'utf8').replace(/\r\n/g, '\n')); fs.chmodSync(path.join(r, '.githooks', 'pre-commit'), 0o755)
  assert.equal(spawnSync(process.execPath, [path.join(r, 'nivenxa-storefront', 'scripts', 'ops', 'secret-guard.cjs'), 'install'], { cwd: r }).status, 0)
  return { r, g }
}
test('a real commit that adds a synthetic secret is BLOCKED by the hook, the output shows no value, and nothing is committed', () => {
  const { r, g } = repo(); fs.writeFileSync(path.join(r, 'a.ts'), 'export const key = "' + S.secretKey + '"\n'); g('add', 'a.ts'); const c = g('commit', '-m', 'x')
  assert.notEqual(c.status, 0); const out = c.stdout + c.stderr; assert.ok(/Commit blocked/.test(out) && /supabase-secret-key/.test(out)); assert.ok(!out.includes(S.secretKey)); assert.notEqual(g('log', '--oneline').status, 0, 'no commit exists')
})
test('a private environment file is blocked even if it holds nothing secret-shaped; a clean file and a placeholder example commit normally', () => {
  const { r, g } = repo(); fs.writeFileSync(path.join(r, '.env.local'), 'HARMLESS=1\n'); g('add', '-f', '.env.local'); const c = g('commit', '-m', 'x'); assert.notEqual(c.status, 0); assert.ok(/private-file-staged/.test(c.stdout + c.stderr))
  g('reset', '-q'); fs.writeFileSync(path.join(r, '.env.local.example'), 'SUPABASE_SECRET_KEY=<set in .env.local>\n'); fs.writeFileSync(path.join(r, 'ok.ts'), 'export const a = 1\n'); g('add', '.env.local.example', 'ok.ts'); assert.equal(g('commit', '-m', 'ok').status, 0)
})
test('an example file holding a real-looking value is blocked; a known local secret is blocked in ANY file', () => {
  const { r, g } = repo(); fs.writeFileSync(path.join(r, '.env.staging.example'), 'SUPABASE_SECRET_KEY=' + S.secretKey + '\n'); g('add', '.env.staging.example'); assert.notEqual(g('commit', '-m', 'x').status, 0)
  g('reset', '-q'); const odd = 'quiet' + 'Words' + 'Only' + 'Here7'; fs.writeFileSync(path.join(r, 'nivenxa-storefront', '.env.staging.local'), 'SUPABASE_DB_PASSWORD=' + odd + '\n'); fs.writeFileSync(path.join(r, 'notes.md'), 'remember ' + odd + '\n'); g('add', 'notes.md')
  const c = g('commit', '-m', 'x'); assert.notEqual(c.status, 0); assert.ok(/KNOWN-LOCAL-SECRET/.test(c.stdout + c.stderr)); assert.ok(!(c.stdout + c.stderr).includes(odd))
})
test('doctor reports whether the hook is installed in a clone', () => {
  const { r } = repo(); const d = (p) => spawnSync(process.execPath, [path.join(r, 'nivenxa-storefront', 'scripts', 'ops', 'secret-guard.cjs'), p], { cwd: r, encoding: 'utf8' })
  assert.equal(d('doctor').status, 0); spawnSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: r }); const x = d('doctor'); assert.equal(x.status, 1); assert.ok(/NOT INSTALLED/.test(x.stdout))
})
test('the repository-wide scan runs on the real repository, reports redacted results and the example files are placeholders only', () => {
  const out = path.join(os.tmpdir(), 'nxsg-report-' + process.pid + '.json'); const r = spawnSync(process.execPath, [GUARD, 'repo', '--out', out], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr + r.stdout.slice(-300)); const rep = JSON.parse(fs.readFileSync(out, 'utf8')); assert.equal(rep.findings, 0); assert.ok(rep.trackedFilesScanned > 300); fs.unlinkSync(out)
  assert.equal(spawnSync(process.execPath, [GUARD, 'examples'], { encoding: 'utf8' }).status, 0)
})

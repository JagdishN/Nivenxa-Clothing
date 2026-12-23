/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA secret guard. LOCAL, READ-ONLY (it only reads Git's index and files); no network; never prints a secret value.
//   node scripts/ops/secret-guard.cjs staged     what the pre-commit hook runs: blocks the commit if any STAGED change adds a private file, a secret, a real value in an example file, or a known local secret
//   node scripts/ops/secret-guard.cjs repo [--out report.json]   scans every TRACKED file the same way (repeatable repository-wide scan; the report is redacted)
//   node scripts/ops/secret-guard.cjs examples   validates the environment example files (placeholders only)
//   node scripts/ops/secret-guard.cjs doctor     checks that the hook is installed (core.hooksPath) in this clone
//   node scripts/ops/secret-guard.cjs install    sets core.hooksPath to .githooks for this clone (local Git setting only)
// Exit codes: 0 clean, 1 findings (commit blocked), 2 usage or setup problem. The history scan is scripts/ops/secret-scan.cjs.
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path')
const D = require('../lib/secret-detect.cjs')
const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts })
const root = (() => { try { return git(['rev-parse', '--show-toplevel']).trim() } catch { console.error('Not inside a Git repository.'); process.exit(2) } })()
const args = process.argv.slice(2), cmd = args[0], get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }

function scanContent(file, text, secrets, findings) {
  const lines = text.split(/\r?\n/)
  lines.forEach((line, i) => {
    if (line.length > 4000) return
    for (const f of D.scanLine(line)) findings.push({ file, line: i + 1, ...f })
    for (const f of D.crossCheckLine(line, secrets)) findings.push({ file, line: i + 1, ...f })
  })
  if (D.isExampleEnv(file)) for (const p of D.validateEnvExample(text)) findings.push({ file, line: p.line, pattern: 'example-file-not-placeholder', key: p.key, reason: p.reason })
}
function report(findings, title) {
  if (!findings.length) { console.log(title + ': no findings.'); return }
  console.error('\n' + title + ': ' + findings.length + ' finding(s). Values are NOT shown.')
  for (const f of findings.slice(0, 50)) console.error('  - ' + f.file + (f.line ? ':' + f.line : '') + '  ' + f.pattern + (f.key ? ' (' + f.key + ')' : '') + (f.knownAs ? ' [matches ' + f.knownAs + ']' : '') + (f.reason ? ' - ' + f.reason : '') + (f.fingerprint ? '  fp=' + f.fingerprint : ''))
  if (findings.length > 50) console.error('  ... and ' + (findings.length - 50) + ' more')
}

if (cmd === 'staged') {
  const files = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { cwd: root }).split('\0').filter(Boolean)
  const secrets = D.loadLocalSecrets(root), findings = []
  for (const f of files) {
    const why = D.isPrivateFile(f); if (why) { findings.push({ file: f, pattern: 'private-file-staged', reason: why + ' must never be committed' }); continue }
    if (D.SKIP_FILE.test(f)) continue
    let buf; try { buf = execFileSync('git', ['show', ':' + f], { cwd: root, maxBuffer: 1 << 28 }) } catch { continue }
    if (buf.length > 2_000_000 || buf.includes(0)) continue
    scanContent(f, buf.toString('utf8'), secrets, findings)
  }
  report(findings, 'Secret guard (staged changes)')
  if (findings.length) { console.error('\nCommit blocked. Remove the value (keep real secrets in your private .env*.local file), unstage the file, then commit again. Do NOT bypass this check with --no-verify.'); process.exit(1) }
  process.exit(0)
} else if (cmd === 'repo') {
  const files = git(['ls-files', '-z'], { cwd: root }).split('\0').filter(Boolean), secrets = D.loadLocalSecrets(root), findings = []; let scanned = 0
  for (const f of files) {
    const why = D.isPrivateFile(f); if (why) { findings.push({ file: f, pattern: 'private-file-tracked', reason: why + ' is tracked by Git' }); continue }
    if (D.SKIP_FILE.test(f)) continue
    let buf; try { buf = fs.readFileSync(path.join(root, f)) } catch { continue }
    if (buf.length > 2_000_000 || buf.includes(0)) continue
    scanned++; scanContent(f, buf.toString('utf8'), secrets, findings)
  }
  const summary = { generatedUtc: new Date().toISOString(), note: 'REDACTED: no secret value is stored; fp = first 8 hex characters of the value SHA-256.', trackedFilesScanned: scanned, findings: findings.length, byPattern: findings.reduce((a, f) => ({ ...a, [f.pattern]: (a[f.pattern] || 0) + 1 }), {}) }
  if (get('--out')) fs.writeFileSync(get('--out'), JSON.stringify({ ...summary, results: findings }, null, 1))
  report(findings, 'Secret guard (repository, ' + scanned + ' tracked files)'); console.log(JSON.stringify(summary)); process.exit(findings.length ? 1 : 0)
} else if (cmd === 'examples') {
  const files = git(['ls-files', '-z'], { cwd: root }).split('\0').filter((f) => f && D.isExampleEnv(f)), findings = []
  for (const f of files) for (const p of D.validateEnvExample(fs.readFileSync(path.join(root, f), 'utf8'))) findings.push({ file: f, line: p.line, pattern: 'example-file-not-placeholder', key: p.key, reason: p.reason })
  report(findings, 'Environment example files (' + files.length + ' checked)'); process.exit(findings.length ? 1 : 0)
} else if (cmd === 'install') {
  git(['config', 'core.hooksPath', '.githooks'], { cwd: root }); console.log('core.hooksPath set to .githooks for this clone. The pre-commit secret guard is now active.')
} else if (cmd === 'doctor') {
  let hp = ''; try { hp = git(['config', '--get', 'core.hooksPath'], { cwd: root }).trim() } catch { /* unset */ }
  const hook = path.join(root, '.githooks', 'pre-commit'), ok = hp === '.githooks' && fs.existsSync(hook)
  console.log(ok ? 'OK: the pre-commit secret guard is installed in this clone.' : 'NOT INSTALLED: run  node nivenxa-storefront/scripts/ops/secret-guard.cjs install'); process.exit(ok ? 0 : 1)
} else { console.log('usage: secret-guard.cjs staged | repo [--out file] | examples | doctor | install'); process.exit(2) }

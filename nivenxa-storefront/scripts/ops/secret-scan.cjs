/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA secret scan of Git HISTORY (every commit reachable from any ref; added AND removed lines) plus the tracked files. LOCAL, READ-ONLY. Uses the same rules as the pre-commit guard (scripts/lib/secret-detect.cjs).
// The report is REDACTED: pattern name, location (file, commit, line) and a one-way fingerprint only; never a value. The repository-wide scan of the CURRENT files is `secret-guard.cjs repo`.
//   node scripts/ops/secret-scan.cjs --out <report.json> [--no-history]
const { spawn, execFileSync } = require('child_process'), fs = require('fs')
const D = require('../lib/secret-detect.cjs')
const args = process.argv.slice(2), get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const OUT = get('--out'), HISTORY = !args.includes('--no-history')
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const secrets = D.loadLocalSecrets(root), findings = [], seen = new Set()
function add(line, where) {
  for (const f of [...D.scanLine(line), ...D.crossCheckLine(line, secrets)]) { const k = f.pattern + f.fingerprint + where.file; if (seen.has(k)) continue; seen.add(k); findings.push({ ...f, ...where }) }
}
function finish(commits) {
  const byPattern = findings.reduce((a, f) => ({ ...a, [f.pattern]: (a[f.pattern] || 0) + 1 }), {})
  const report = { generatedUtc: new Date().toISOString(), note: 'REDACTED: no secret value is stored; fp = first 8 hex characters of the value SHA-256.', historyCommitsScanned: commits, findings: findings.length, byPattern, results: findings.slice(0, 2000) }
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1))
  console.log(JSON.stringify({ historyCommitsScanned: commits, findings: findings.length, byPattern })); process.exit(findings.length ? 1 : 0)
}
if (!HISTORY) finish(0)
else {
  // -p over every ref; both '+' and '-' lines (a removed secret is still in the history that removed it)
  const p = spawn('git', ['log', '--all', '-p', '-U0', '--no-color', '--pretty=format:@@@%H'], { cwd: root })
  let commit = '', file = '', commits = 0, rest = ''
  const handle = (line) => {
    if (line.startsWith('@@@')) { commit = line.slice(3, 15); commits++; return }
    if (line.startsWith('+++ b/')) { file = line.slice(6); return }
    if (line.startsWith('--- a/')) { file = line.slice(6); return }
    if ((line.startsWith('+') || line.startsWith('-')) && !line.startsWith('+++') && !line.startsWith('---') && !D.SKIP_FILE.test(file) && line.length < 4000) add(line.slice(1), { scope: 'history', file, commit })
  }
  p.stdout.on('data', (d) => { const parts = (rest + d.toString('utf8')).split('\n'); rest = parts.pop(); for (const l of parts) handle(l) })
  p.on('close', () => { if (rest) handle(rest); finish(commits) })
}

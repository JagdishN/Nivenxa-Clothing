/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// NIVENXA secret scan of TRACKED source and Git HISTORY. LOCAL, READ-ONLY (runs `git ls-files`, `git show`, `git log`). The report is REDACTED: it never contains a secret value, only the pattern name, the location
// (file, commit, line) and a short one-way fingerprint (first 8 hex characters of the value's SHA-256) so two findings of the same value can be recognised without exposing it.
//   node scripts/ops/secret-scan.cjs --out <report.json> [--no-history]
const { spawn, execFileSync } = require('child_process'), crypto = require('crypto'), fs = require('fs'), path = require('path')
const args = process.argv.slice(2), get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const OUT = get('--out'), HISTORY = !args.includes('--no-history')
const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
const PATTERNS = [
  ['jwt', /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['supabase-secret-key', /\bsb_secret_[A-Za-z0-9_-]{16,}\b/g],
  ['supabase-publishable-key', /\bsb_publishable_[A-Za-z0-9_-]{16,}\b/g],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['openai-style-key', /\bsk-[A-Za-z0-9]{32,}\b/g],
  ['private-key-block', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  ['database-url-with-password', /\bpostgres(?:ql)?:\/\/[^\s:@/]+:([^\s@/]{4,})@[^\s/]+/g],
  ['aws-access-key-id', /\bAKIA[0-9A-Z]{16}\b/g],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ['assigned-secret', /\b(?:password|passwd|secret|api[_-]?key|service[_-]?role[_-]?key|token)\b["']?\s*[:=]\s*["']?([A-Za-z0-9/+_.@!#$%^&*-]{10,})["']?/gi],
]
const PLACEHOLDER = /^(?:your|example|changeme|change-me|xxx|\*{3}|<|placeholder|dummy|test|synthetic|fake|process\.env|undefined|null|true|false|redacted|sentinel|secret-?value|password123|abcdef)/i
const SKIP_FILE = /(?:package-lock\.json|\.lock|\.png|\.jpg|\.jpeg|\.gif|\.webp|\.ico|\.woff2?|\.ttf|\.otf|\.pdf|\.zip|\.mp3|\.mp4|\.svg|\.tsbuildinfo)$/i
const fp = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 8)
const findings = []
function scanLine(line, where) {
  for (const [name, re] of PATTERNS) {
    re.lastIndex = 0; let m
    while ((m = re.exec(line))) {
      const value = m[1] || m[0]
      if (name === 'assigned-secret' && (PLACEHOLDER.test(value) || /^[A-Z_]+$/.test(value) || /\$\{|process\.env|\(/.test(value) || /^[a-z]+[A-Z][A-Za-z]+$/.test(value) && !/\d/.test(value))) continue
      if (name === 'database-url-with-password' && (PLACEHOLDER.test(value) || /^(?:password|pass|\$|\{|<|\[)/i.test(value))) continue
      findings.push({ pattern: name, ...where, length: value.length, fingerprint: fp(value) })
      if (m.index === re.lastIndex) re.lastIndex++
    }
  }
}
// CROSS-CHECK with the values in the local private env files (.env*.local, .env): any such value found in a tracked file or in history is a confirmed exposure. The values are held in memory only; the report names
// the KEY NAME and the location, never the value.
const localSecrets = new Map()
for (const f of ['.env.local', '.env.staging.local', '.env', '.env.production.local']) {
  const fp0 = path.join(root, 'nivenxa-storefront', f); if (!fs.existsSync(fp0)) continue
  for (const l of fs.readFileSync(fp0, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (!m) continue; const v = m[2].replace(/^["']|["']$/g, ''); if (v.length >= 8 && /(PASSWORD|SECRET|KEY|TOKEN)/.test(m[1]) && !/^(true|false|https?:)/i.test(v) && !localSecrets.has(v)) localSecrets.set(v, f + ':' + m[1]) }
}
function crossCheck(line, where) { for (const [v, name] of localSecrets) if (line.includes(v)) { findings.push({ pattern: 'KNOWN-LOCAL-SECRET', knownAs: name, ...where, length: v.length, fingerprint: fp(v) }) } }
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean)
let scanned = 0
for (const f of files) {
  if (SKIP_FILE.test(f)) continue
  let buf; try { buf = fs.readFileSync(path.join(root, f)) } catch { continue }
  if (buf.length > 2_000_000 || buf.includes(0)) continue
  scanned++; buf.toString('utf8').split(/\r?\n/).forEach((line, i) => { if (line.length < 4000) { scanLine(line, { scope: 'tracked', file: f, line: i + 1 }); crossCheck(line, { scope: 'tracked', file: f, line: i + 1 }) } })
}
const tracked = findings.length
function finish(histInfo) {
  const byPattern = {}; for (const f of findings) byPattern[f.pattern + ' (' + f.scope + ')'] = (byPattern[f.pattern + ' (' + f.scope + ')'] || 0) + 1
  const distinct = [...new Set(findings.map((f) => f.pattern + ':' + f.fingerprint))].length
  const report = { generatedUtc: new Date().toISOString(), note: 'REDACTED: no secret value is stored; the fingerprint is the first 8 hex characters of the value SHA-256.', trackedFilesScanned: scanned, history: histInfo, findingsInTrackedFiles: tracked, findingsInHistory: findings.length - tracked, distinctValues: distinct, byPattern, findings: findings.slice(0, 2000) }
  if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1))
  console.log(JSON.stringify({ trackedFilesScanned: scanned, history: histInfo, findingsInTrackedFiles: tracked, findingsInHistory: findings.length - tracked, distinctValues: distinct, byPattern }, null, 1))
}
if (!HISTORY) finish({ scanned: false })
else {
  const p = spawn('git', ['log', '--all', '-p', '-U0', '--no-color', '--diff-filter=AM', '--pretty=format:@@@%H'], { cwd: root })
  let commit = '', file = '', commits = 0, rest = ''
  const seen = new Set()
  const handle = (line) => {
    if (line.startsWith('@@@')) { commit = line.slice(3, 15); commits++; return }
    if (line.startsWith('+++ b/')) { file = line.slice(6); return }
    if (line.startsWith('+') && !line.startsWith('+++') && !SKIP_FILE.test(file) && line.length < 4000) { const before = findings.length; scanLine(line.slice(1), { scope: 'history', file, commit }); crossCheck(line.slice(1), { scope: 'history', file, commit }); if (findings.length > before) for (let i = before; i < findings.length; i++) { const k = findings[i].pattern + findings[i].fingerprint + findings[i].file; if (seen.has(k)) { findings.splice(i, 1); i-- } else seen.add(k) } }
  }
  p.stdout.on('data', (d) => { const parts = (rest + d.toString('utf8')).split('\n'); rest = parts.pop(); for (const l of parts) handle(l) })
  p.on('close', () => { if (rest) handle(rest); finish({ scanned: true, commits }) })
}

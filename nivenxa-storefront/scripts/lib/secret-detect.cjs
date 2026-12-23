/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file */
// Shared secret-detection rules for the NIVENXA repository guard (pre-commit hook, repository scan, history scan). Pure functions: no network, no Git calls, no printing.
// A finding NEVER carries the secret value: only the pattern name, the length and a one-way fingerprint (first 8 hex characters of SHA-256).
const crypto = require('crypto'), fs = require('fs'), path = require('path')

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
  ['assigned-secret-env', /\b[A-Z][A-Z0-9]*_(?:PASSWORD|SECRET|API_?KEY|SERVICE_ROLE_KEY|TOKEN)\b["']?\s*[:=]\s*["']?([A-Za-z0-9/+_.@!#$%^&*-]{10,})["']?/g],
  ['assigned-secret', /\b(?:password|passwd|secret|api[_-]?key|service[_-]?role[_-]?key|token)\b["']?\s*[:=]\s*["']?([A-Za-z0-9/+_.@!#$%^&*-]{10,})["']?/gi],
]
const PLACEHOLDER = /^(?:your|example|changeme|change-me|xxx|\*{3}|<|placeholder|dummy|test|synthetic|fake|process\.env|undefined|null|true|false|redacted|sentinel|secret-?value|password123|abcdef)/i
const SKIP_FILE = /(?:package-lock\.json|\.lock|\.png|\.jpg|\.jpeg|\.gif|\.webp|\.ico|\.woff2?|\.ttf|\.otf|\.pdf|\.zip|\.mp3|\.mp4|\.svg|\.tsbuildinfo)$/i
const fingerprint = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 8)

/** Findings in one line of text (no values). */
function scanLine(line) {
  const out = []
  if (/secret-guard:allow/.test(line)) return out   // an explicit, greppable, reviewed exception (synthetic test values only)
  for (const [name, re0] of PATTERNS) {
    const re = new RegExp(re0.source, re0.flags); let m
    while ((m = re.exec(line))) {
      const value = m[1] || m[0]
      if (name.startsWith('assigned-secret') && (PLACEHOLDER.test(value) || /^[A-Z_]+$/.test(value) || /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/.test(value) || /^[A-Za-z_][A-Za-z0-9_.]*$/.test(value) && /[A-Z_]{4,}/.test(value) && !/\d/.test(value) || /\$\{|process\.env|\(/.test(value) || (/^[a-z]+[A-Z][A-Za-z]+$/.test(value) && !/\d/.test(value)))) { if (m.index === re.lastIndex) re.lastIndex++; continue }
      if (name === 'database-url-with-password' && (PLACEHOLDER.test(value) || /^(?:password|pass|\$|\{|<|\[)/i.test(value))) { if (m.index === re.lastIndex) re.lastIndex++; continue }
      out.push({ pattern: name, length: value.length, fingerprint: fingerprint(value) })
      if (m.index === re.lastIndex) re.lastIndex++
    }
  }
  return out
}

/** Values of the private local env files (kept in memory only): used to recognise a REAL secret even when no pattern fits. */
function loadLocalSecrets(root) {
  const map = new Map()
  for (const dir of [root, path.join(root, 'nivenxa-storefront')]) {
    let names = []; try { names = fs.readdirSync(dir).filter((n) => /^\.env(\..+)?$/.test(n) && !/\.example$/.test(n)) } catch { continue }
    for (const f of names) {
      for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
        const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (!m) continue
        const v = m[2].replace(/^["']|["']$/g, '')
        if (v.length >= 8 && /(PASSWORD|SECRET|KEY|TOKEN)/.test(m[1]) && !/^(true|false|https?:)/i.test(v) && !PLACEHOLDER.test(v) && !map.has(v)) map.set(v, f + ':' + m[1])
      }
    }
  }
  return map
}
function crossCheckLine(line, secrets) {
  const out = []
  for (const [v, name] of secrets) if (line.includes(v)) out.push({ pattern: 'KNOWN-LOCAL-SECRET', knownAs: name, length: v.length, fingerprint: fingerprint(v) })
  return out
}

/** Private files must never be committed, whatever .gitignore says. Example/template files are allowed. */
function isPrivateFile(file) {
  const base = file.split('/').pop()
  if (/^\.env(\..+)?$/.test(base) && !/\.(example|sample|template)$/.test(base)) return 'private environment file'
  if (/\.(pem|p12|pfx|key|keystore|jks)$/i.test(base) && !/\.(pub|example)$/.test(base)) return 'key or certificate file'
  if (/^(id_rsa|id_ed25519|id_ecdsa)(\.|$)/.test(base) && !/\.pub$/.test(base)) return 'private SSH key'
  if (/^(credentials|service-account.*)\.json$/i.test(base)) return 'credentials file'
  return null
}
const isExampleEnv = (file) => /(^|\/)\.env(\..+)?\.(example|sample|template)$/.test(file)

/** Environment example files must hold placeholders ONLY. Returns problems (no values). */
function validateEnvExample(text) {
  const problems = []
  text.split(/\r?\n/).forEach((line, i) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/); if (!m) return
    const key = m[1], value = m[2].replace(/^["']|["']$/g, '')
    if (value === '') return
    const hits = scanLine(line).filter((f) => !f.pattern.startsWith('assigned-secret'))
    if (hits.length) { problems.push({ line: i + 1, key, reason: 'the value looks like a real ' + hits[0].pattern }); return }
    const sensitive = /(PASSWORD|SECRET|KEY|TOKEN|DSN|PRIVATE|CREDENTIAL)/i.test(key)
    const placeholder = /^(<.*>|\.{3}|your[-_ ].*|change-?me.*|example.*|placeholder.*|x{3,}.*|none|false|true|0|1)$/i.test(value)
    if (sensitive && !placeholder) problems.push({ line: i + 1, key, reason: 'a sensitive setting must be empty or a clear placeholder such as <set in your private env file>' })
    if (/^https?:\/\/[a-z0-9]{20}\.supabase\.co/i.test(value)) problems.push({ line: i + 1, key, reason: 'a real-looking project address; use https://<project-ref>.supabase.co' })
  })
  return problems
}

module.exports = { PATTERNS, PLACEHOLDER, SKIP_FILE, fingerprint, scanLine, loadLocalSecrets, crossCheckLine, isPrivateFile, isExampleEnv, validateEnvExample }

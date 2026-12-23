/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// Runs a command with the environment of a given env file, REPLACING anything from .env.local, then refuses if the result could touch
// production. Used by `npm run dev:staging`, `npm run test:e2e:staging`, `npm run staging:*`.
//   node scripts/ops/with-env.cjs .env.staging.local [--purpose read|write|destructive] -- <command> [args...]
// Why it blanks variables: Next.js fills in any variable that is NOT already set from .env.local (which holds production values).
// Setting an unlisted secret to an empty string here stops a production key or password from leaking into a staging run.
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process')
const { readMarker } = require('../lib/validation-marker.cjs')
const { evaluateTarget } = require('../lib/target-guard.cjs')
const argv = process.argv.slice(2)
const sep = argv.indexOf('--')
const head = sep === -1 ? argv : argv.slice(0, sep), cmd = sep === -1 ? [] : argv.slice(sep + 1)
const file = head[0]
const purpose = head.includes('--purpose') ? head[head.indexOf('--purpose') + 1] : 'destructive'
if (!file || cmd.length === 0) { console.error('usage: node scripts/ops/with-env.cjs <env file> [--purpose read|write|destructive] -- <command...>'); process.exit(2) }
if (!fs.existsSync(file)) { console.error(`\nMissing ${file}.\nCreate it by copying .env.staging.example and filling the values in your editor (see docs/staging-setup.md). Nothing was run.\n`); process.exit(2) }

const env = { ...process.env }
// 1. blank every variable that could carry production access, then 2. overlay the file
const BLANK = ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY', 'SUPABASE_JWKS_URL', 'SUPABASE_host', 'SUPABASE_port', 'SUPABASE_database', 'SUPABASE_user', 'SUPABASE_DB_PASSWORD', 'ANTHROPIC_API_KEY', 'ADMIN_TOURNAMENTS_PASSWORD', 'ADMIN_FEEDBACK_PASSWORD', 'NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN', 'NEXT_PUBLIC_SHOPIFY_STOREFRONT_ACCESS_TOKEN', 'NEXT_PUBLIC_META_PIXEL_ID', 'NEXT_PUBLIC_GA_MEASUREMENT_ID', 'NIVENXA_ALLOW_PRODUCTION_READ', 'NIVENXA_ALLOW_PRODUCTION_WRITE', 'NIVENXA_PRODUCTION_APPROVAL_REF', 'NIVENXA_ALLOW_PRODUCTION_IN_DEV']
for (const k of BLANK) env[k] = ''
for (const l of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  if (/^\s*#/.test(l)) continue
  const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
// A committable TEMPLATE must hold names only. If a sibling .env.staging.example carries values, say so (names only): settings placed there are NOT loaded by this launcher.
try {
  const tpl = path.join(path.dirname(path.resolve(file)), '.env.staging.example')
  if (path.basename(file) !== '.env.staging.example' && fs.existsSync(tpl)) {
    const named = []
    for (const raw of fs.readFileSync(tpl, 'utf8').split('\n')) {
      const l = raw.replace('\uFEFF', '').replace('\r', '').trim()
      if (!l || l.startsWith('#') || !l.includes('=')) continue
      const m = [l, l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]
      const v = m[2].replace(/^["']|["']$/g, '')
      if (v !== '' && !/^<[^>]*>$/.test(v) && !['NIVENXA_TARGET', 'SUPABASE_port', 'SUPABASE_database', 'BASE_URL'].includes(m[1])) named.push(m[1])
    }
    if (named.length) console.error('WARNING: .env.staging.example (a template meant for git) contains values for: ' + named.join(', ') + '. This launcher reads ONLY ' + path.basename(file) + ', so those settings are NOT in effect, and real values must never sit in a committable file. Move them to ' + path.basename(file) + ' and blank the template (npm run check:env-templates).')
  }
} catch { /* the warning is advisory only */ }
env.NIVENXA_TARGET = 'staging'
// aliases used by older scripts
env.STAGING_SUPABASE_URL = env.STAGING_SUPABASE_URL || env.SUPABASE_URL
env.STAGING_SUPABASE_PUBLISHABLE_KEY = env.STAGING_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY
env.STAGING_SUPABASE_SECRET_KEY = env.STAGING_SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY

const res = evaluateTarget(env, purpose, { testOrDev: true })
if (!res.ok || res.kind !== 'staging') {
  console.error(`\nREFUSED by the target guard: ${res.ok ? 'the environment is not a declared staging project (' + res.kind + ')' : res.reason}\nReferences seen: ${JSON.stringify(res.refs)}\nNothing was run.\n`)
  process.exit(3)
}
if (!env.SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_URL) { console.error(`\n${file} must define SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL for the staging project. Nothing was run.\n`); process.exit(2) }
// Fail closed (NXP-026): a `node <script>` command whose script is missing or EMPTY must never run (node exits 0 on an empty file).
if (cmd[0] === 'node' && cmd[1] && !cmd[1].startsWith('-')) {
  let size = -1
  try { size = fs.statSync(cmd[1]).size } catch { /* missing */ }
  if (size <= 0) { console.error(`
REFUSED: the script ${cmd[1]} is ${size < 0 ? 'missing' : 'EMPTY (0 bytes)'}. A safety check that does not exist cannot pass. Nothing was run.
`); process.exit(6) }
}
const requireValidation = head.includes('--require-validation')
let markerPath = null
if (requireValidation) {
  markerPath = path.join(os.tmpdir(), `nivenxa-validation-${process.pid}-${Date.now()}.json`)
  try { fs.unlinkSync(markerPath) } catch { /* none yet */ }
  env.NIVENXA_VALIDATION_MARKER = markerPath
}
console.log(`[staging launcher] target ok: staging project ${Object.values(res.refs)[0]}; production variables blanked; running: ${cmd.join(' ')}`)
// Arguments with spaces (for example a path under "D:\Nivenxa Clothing") must stay ONE argument: quote them for the shell.
const quoted = cmd.map((a) => (/\s/.test(a) && !/^".*"$/.test(a) ? '"' + a + '"' : a)).join(' ')
const child = spawn(quoted, { stdio: 'inherit', shell: true, env })
child.on('exit', (code) => {
  if (requireValidation) {
    const m = readMarker(markerPath)
    try { fs.unlinkSync(markerPath) } catch { /* already gone */ }
    if (code === 0 && !m.ok) { console.error(`
FAILED CLOSED: the command exited with code 0 but ${m.reason}. A safety command that does not prove it ran is treated as a failure.
`); process.exit(5) }
  }
  process.exit(code ?? 1)
})

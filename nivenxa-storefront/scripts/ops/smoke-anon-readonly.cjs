/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// D1.1A Step 7 (owner-run, for owner review before use): GET-ONLY anonymous probes of the public API. It sends only HTTP GET requests, never POST,
// PATCH, DELETE or RPC, so it cannot change anything. It prints status codes and error codes only: no row content, no key, no URL with a key.
//   $env:NIVENXA_ALLOW_PRODUCTION_READ = "1"; node scripts/ops/smoke-anon-readonly.cjs; Remove-Item Env:NIVENXA_ALLOW_PRODUCTION_READ
// Expected after D1.1A: puzzles readable (200, one row); chess_profiles and chess_ai_rate_limits refused (401/403, code 42501).
// NOT covered (they need a write-class request, so they are excluded): calling chess_ai_rate_limit_increment, and writes to puzzles/profiles.
// Those are verified from the catalogue by the verification script instead.
const fs = require('fs')
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
const { sanitise } = require('../lib/conn-diagnostics.cjs')
if (fs.existsSync('.env.local')) for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
assertSafeScriptTarget({ purpose: 'read', script: 'smoke-anon-readonly' })
const base = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
if (!base || !key) { console.error('NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are not set. Nothing was run.'); process.exit(2) }
const get = async (p) => { const r = await fetch(base + '/rest/v1/' + p, { method: 'GET', headers: { apikey: key, Authorization: 'Bearer ' + key } }); let body = null; try { body = await r.json() } catch { /* empty */ } return { status: r.status, body } }
let fail = 0
const line = (name, ok, detail) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' (' + detail + ')' : '')); if (!ok) fail++ }
;(async () => {
  const pz = await get('puzzles?select=lichess_puzzle_id&limit=1')
  line('anonymous GET puzzles: readable (200, one row)', pz.status === 200 && Array.isArray(pz.body) && pz.body.length === 1, 'status ' + pz.status)
  for (const t of ['chess_profiles', 'chess_ai_rate_limits']) {
    const r = await get(t + '?select=user_id&limit=1')
    const code = r.body && r.body.code
    line(`anonymous GET ${t}: refused, no rows`, [401, 403].includes(r.status) && !(Array.isArray(r.body) && r.body.length), `status ${r.status}${code ? ', code ' + code : ''}`)
  }
  console.log(fail ? `\n${fail} check(s) FAILED` : '\nall GET-only anonymous checks passed')
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('ERR', sanitise(e && e.message)); process.exit(2) })

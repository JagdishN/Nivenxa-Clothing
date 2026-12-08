/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// D1.1A smoke test, run by the ACCOUNT OWNER on their own machine: signed-in own-profile reading and cross-account denial. READ-ONLY.
//   $env:NIVENXA_ALLOW_PRODUCTION_READ = "1"      (PowerShell)   then:   node scripts/ops/smoke-own-profile.cjs
// It asks for the e-mail address of YOUR existing Chess account, sends the normal sign-in code to that address (it never creates an account),
// asks you to type the code, then performs three SELECTs with your own signed-in session. It never writes, never prints your e-mail, your
// token or any row content, and signs out at the end. Expected output: own rows = 1 (or 0 if that account has no chess profile yet),
// other accounts' rows = 0, and the full-table read returns only your own row.
const fs = require('fs'), readline = require('readline')
for (const f of ['.env.local']) if (fs.existsSync(f)) for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
assertSafeScriptTarget({ purpose: 'read', script: 'smoke-own-profile' })
const { createClient } = require('@supabase/supabase-js')
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_PUBLISHABLE_KEY
const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); const ask = (q) => new Promise((r) => rl.question(q, r))
let bad = 0; const check = (n, ok, d) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '   [' + d + ']' : '')) }
;(async () => {
  const sb = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
  const email = (await ask('E-mail of YOUR existing Chess account: ')).trim()
  const { error: e1 } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })
  if (e1) { console.log('Could not send the code (' + e1.status + '). Nothing was changed.'); process.exit(2) }
  const token = (await ask('Type the code from the e-mail: ')).trim()
  const { data, error: e2 } = await sb.auth.verifyOtp({ email, token, type: 'email' })
  if (e2 || !data.session) { console.log('Sign-in failed (' + (e2 && e2.status) + '). Nothing was changed.'); process.exit(2) }
  const me = data.user.id
  const own = await sb.from('chess_profiles').select('user_id').eq('user_id', me)
  check('signed-in user can read their OWN chess profile row (RLS select_own)', !own.error && own.data.length <= 1, own.error ? own.error.code : `rows=${own.data.length}${own.data.length === 0 ? ' (this account has no chess profile)' : ''}`)
  const other = await sb.from('chess_profiles').select('user_id').neq('user_id', me)
  check('cross-account read denied: other accounts\' profile rows = 0', !other.error && other.data.length === 0, other.error ? other.error.code : `rows=${other.data.length}`)
  const all = await sb.from('chess_profiles').select('user_id')
  check('an unfiltered read returns only the signed-in user\'s own row', !all.error && all.data.every((r) => r.user_id === me) && all.data.length <= 1, all.error ? all.error.code : `rows=${all.data.length}`)
  const lim = await sb.from('chess_ai_rate_limits').select('user_id')
  check('signed-in user cannot read the rate-limit table (denied or empty)', !!lim.error || lim.data.length === 0, lim.error ? lim.error.code : `rows=${lim.data.length}`)
  const pz = await sb.from('puzzles').select('lichess_puzzle_id').limit(1)
  check('signed-in user can still read puzzles', !pz.error && pz.data.length === 1)
  await sb.auth.signOut(); rl.close()
  console.log(bad ? `\n${bad} CHECK(S) FAILED` : '\nall checks passed (read-only; nothing was written)'); process.exit(bad ? 1 : 0)
})().catch((e) => { console.error('ERR', require('../lib/conn-diagnostics.cjs').sanitise(String(e.message)).slice(0, 200)); process.exit(2) })

/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// NXP-018 probes: what an ANONYMOUS visitor with the public key can do with the two Living functions. SAFE BY CONSTRUCTION: every call targets the
// nil UUID (00000000-0000-0000-0000-000000000000), which matches no reading, so even the vulnerable function raises "not authorized" without
// writing anything. Prints status codes only, never content.   Production: $env:NIVENXA_ALLOW_PRODUCTION_READ = "1"; node scripts/staging/nxp018-probes.cjs
//   BEFORE the correction: expect FAIL lines ("callable by anon": the function answers 400 'not authorized' instead of refusing at the door).
//   AFTER  the correction: expect all PASS (401/403/404 permission denied) and the RLS helper still callable.
// LIFECYCLE-AWARE since 17 Dec 2026 (R51A): the third probe depends on whether R51A is installed on the target, which this anonymous probe cannot see.
// The operator states it, from the R51A post-deploy verification (7/7 PASS = installed):  --r51a before   (default; the state the probe was written for)
//                                                                                          --r51a installed
//   before R51A:     living_my_role is callable by anon (200, null), because the PUBLIC storage policies call it for every caller.
//   R51A installed:  living_my_role is refused to anon at the door (401/403/404), because no policy that calls it is granted to anon any more.
const fs = require('fs')
if (!process.env.NEXT_PUBLIC_SUPABASE_URL && fs.existsSync('.env.local')) for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') }
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
assertSafeScriptTarget({ purpose: 'read', script: 'nxp018-probes' })
const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const NIL = '00000000-0000-0000-0000-000000000000'
const R51A = (() => { const i = process.argv.indexOf('--r51a'); const v = i > -1 ? process.argv[i + 1] : 'before'; if (!['before', 'installed'].includes(v)) { console.error('--r51a must be before or installed'); process.exit(2) } return v })()
const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
let bad = 0; const check = (n, ok, d) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '   [' + d + ']' : '')) }
const rpc = async (fn, body) => { const r = await fetch(`${base}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(body) }); const t = (await r.text()).slice(0, 80).replace(/\s+/g, ' '); return { status: r.status, text: t } }
;(async () => {
  let r = await rpc('living_set_reading_note', { p_reading_id: NIL, p_note: 'probe' }); check('anon cannot execute living_set_reading_note (refused before the function runs)', [401, 403, 404].includes(r.status), `${r.status} ${r.text}`)
  r = await rpc('living_raise_dispute', { p_reading_id: NIL, p_reason: 'probe' }); check('anon cannot execute living_raise_dispute (refused before the function runs)', [401, 403, 404].includes(r.status), `${r.status} ${r.text}`)
  r = await rpc('living_my_role', {})
  if (R51A === 'before') check('before R51A: the RLS helper living_my_role is still callable by anon (returns null)', r.status === 200, String(r.status))
  else check('R51A installed: the RLS helper living_my_role is refused to anon (refused before the function runs)', [401, 403, 404].includes(r.status), `${r.status} ${r.text}`)
  console.log(bad ? `\n${bad} CHECK(S) FAILED` : '\nall checks passed'); process.exit(bad ? 1 : 0)
})()

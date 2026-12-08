/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// D1 POST-DEPLOYMENT PROBES — what an anonymous visitor with the public key can and cannot do.
// Usage (from the storefront folder, so .env.local is found):  node post-deploy-probes.cjs [https://nivenxa.com]
// SAFETY: reads only, plus write attempts aimed at the nil UUID (00000000-0000-0000-0000-000000000000) or a non-existent puzzle id,
// which match no real record: an UPDATE/DELETE affects 0 rows, and an INSERT or function call for the nil user fails on the foreign
// key, so these probes cannot change real data even if the fix has NOT been applied. It prints only status codes and a short
// error text, never row content.
const fs = require('fs')
// Through the staging launcher (npm run staging:probes) the environment is already set to staging. Otherwise .env.local (production) is read.
if (!process.env.NEXT_PUBLIC_SUPABASE_URL && fs.existsSync('.env.local')) {
  for (const l of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}
// Target guard: the probes only read or make writes that match nothing, but they must still be aimed on purpose.
const { assertSafeScriptTarget } = require('../lib/target-guard.cjs')
// Production needs NIVENXA_ALLOW_PRODUCTION_READ=1 (PowerShell: $env:NIVENXA_ALLOW_PRODUCTION_READ = "1").
assertSafeScriptTarget({ purpose: 'read', script: 'post-deploy-probes' })
const base = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
const site = process.argv[2] || null
const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
const NIL = '00000000-0000-0000-0000-000000000000'
let bad = 0
const check = (name, ok, detail) => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '   [' + detail + ']' : '')) }
const blocked = (r) => r.status === 401 || r.status === 403 || r.status === 404
const body = async (r) => (await r.text()).slice(0, 90).replace(/\s+/g, ' ')
async function rest(method, path, payload) { const r = await fetch(`${base}/rest/v1/${path}`, { method, headers: { ...H, Prefer: 'count=exact' }, body: payload ? JSON.stringify(payload) : undefined }); const text = await body(r); return { status: r.status, text: r.status >= 400 ? text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>') : '(body not printed)', range: r.headers.get('content-range') } }
;(async () => {
  for (const t of ['chess_profiles', 'chess_ai_rate_limits', 'chess_ai_requests']) {
    const r = await rest('GET', `${t}?select=*&limit=1`)
    check(`anon cannot read ${t}`, blocked(r) || (r.status === 200 && r.range === '*/0'), `${r.status} ${r.range || ''} ${r.text}`)
  }
  let r = await rest('PATCH', `chess_profiles?user_id=eq.${NIL}`, { account_type: 'adult' }); check('anon cannot UPDATE chess_profiles', blocked(r), `${r.status} ${r.text}`)
  r = await rest('DELETE', `chess_profiles?user_id=eq.${NIL}`); check('anon cannot DELETE chess_profiles', blocked(r), `${r.status} ${r.text}`)
  r = await rest('POST', 'chess_profiles', { user_id: NIL, account_type: 'adult', consent_policy_version: 'probe' }); check('anon cannot INSERT chess_profiles', blocked(r), `${r.status} ${r.text}`)
  r = await rest('PATCH', `chess_ai_rate_limits?user_id=eq.${NIL}`, { request_count: 0 }); check('anon cannot UPDATE chess_ai_rate_limits', blocked(r), `${r.status} ${r.text}`)
  r = await rest('DELETE', `chess_ai_rate_limits?user_id=eq.${NIL}`); check('anon cannot DELETE chess_ai_rate_limits', blocked(r), `${r.status} ${r.text}`)
  for (const fn of [['chess_ai_rate_limit_increment', { p_user_id: NIL, p_limit: 1, p_window_seconds: 1 }], ['chess_ai_begin', { p_user_id: NIL, p_route: 'game-lessons', p_input_hash: 'a'.repeat(64), p_input_bytes: 1, p_minute_limit: 1, p_hour_limit: 1, p_day_limit: 1, p_max_concurrent: 1, p_lease_seconds: 1, p_dup_seconds: 1 }], ['chess_ai_finish', { p_request_id: NIL, p_status: 'ok', p_input_tokens: 1, p_output_tokens: 1 }]]) {
    r = await rest('POST', `rpc/${fn[0]}`, fn[1]); check(`anon cannot execute ${fn[0]}`, blocked(r), `${r.status} ${r.text}`)
  }
  r = await rest('GET', 'puzzles?select=lichess_puzzle_id&limit=1'); check('guests CAN still read puzzles', r.status === 200 || r.status === 206, `${r.status} ${r.range}`)
  r = await rest('PATCH', `puzzles?lichess_puzzle_id=eq.__probe_nonexistent__`, { rating: 1 }); check('anon cannot UPDATE puzzles', blocked(r), `${r.status} ${r.text}`)
  r = await rest('DELETE', `puzzles?lichess_puzzle_id=eq.__probe_nonexistent__`); check('anon cannot DELETE puzzles', blocked(r), `${r.status} ${r.text}`)
  // No INSERT probe for puzzles: before the fix it would create a real row. Puzzle INSERT denial is proven by the privilege query in post-deploy-verification.sql (anon_any_write_or_ddl = false).
  if (site) {
    const g = await fetch(`${site}/api/chess/game-lessons`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moves: [{ ply: 0, san: 'e4', classification: 'best', cpLoss: 0 }], forColor: 'w', tone: 'simple' }) })
    check('site: game-lessons rejects a signed-out request (401)', g.status === 401, String(g.status))
    const fd = new FormData(); fd.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 's.jpg', { type: 'image/jpeg' }))
    const s = await fetch(`${site}/api/chess/extract-scoresheet`, { method: 'POST', body: fd })
    check('site: extract-scoresheet rejects a signed-out request (401)', s.status === 401, String(s.status))
    const pz = await fetch(`${site}/chess/puzzles`); check('site: puzzles page loads for guests', pz.status === 200, String(pz.status))
    const pl = await fetch(`${site}/chess/play`); check('site: play page loads for guests', pl.status === 200, String(pl.status))
  } else console.log('(site checks skipped: pass the site URL as the first argument)')
  console.log(bad ? `\n${bad} CHECK(S) FAILED` : '\nall checks passed')
  process.exit(bad ? 1 : 0)
})()

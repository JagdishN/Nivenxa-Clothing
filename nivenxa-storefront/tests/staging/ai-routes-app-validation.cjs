/* eslint-disable @typescript-eslint/no-require-imports -- standalone Node CommonJS file: CommonJS cannot use import syntax */
// APPLICATION-LEVEL validation of the Chess AI routes with a MOCK AI provider, running the real Next.js app against the ACTUAL STAGING project (synthetic accounts).
// No real AI call is possible: the app is started with a fake key and ANTHROPIC_BASE_URL pointing at the local mock this script runs.
//   1) node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/start-app-mock-ai.cjs --port 3101      (leave running)
//   2) node scripts/ops/with-env.cjs .env.staging.local --purpose destructive -- node tests/staging/ai-routes-app-validation.cjs [results.json] [--port 3101] [--fail-closed-only]
//   (--fail-closed-only is run against a second app started with --bad-secret, to prove that an unreachable usage store means NO provider call.)
// State is verified in the DATABASE (chess_ai_requests) and in the mock provider's own call log, never from HTTP codes alone. Synthetic rows are removed at the end.
const fs = require('fs')
const http = require('http')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { createServerClient } = require(path.join(REPO, 'node_modules', '@supabase', 'ssr'))
const { createClient } = require(path.join(REPO, 'node_modules', '@supabase', 'supabase-js'))
const { Client } = require(path.join(REPO, 'node_modules', 'pg'))
const { tlsOptions, sanitise } = require(path.join(REPO, 'scripts', 'lib', 'conn-diagnostics.cjs'))
const e = process.env
const REF = 'ynmqvpkkygbekowbodun'
if (e.NIVENXA_TARGET !== 'staging' || !String(e.SUPABASE_URL || '').includes(REF)) { console.error('REFUSED: staging only, through the launcher'); process.exit(3) }
const pi = process.argv.indexOf('--port')
const PORT = pi >= 0 ? process.argv[pi + 1] : '3101'
const APP = `http://localhost:${PORT}`
const FAIL_CLOSED_ONLY = process.argv.includes('--fail-closed-only')
const base = e.SUPABASE_URL
const pub = e.SUPABASE_PUBLISHABLE_KEY
const results = []
let pass = 0
let fail = 0
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail: ok ? undefined : detail }); if (ok) { pass++; console.log('PASS ' + name) } else { fail++; console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail).slice(0, 300))) } }
const note = (s) => console.log('   ' + s)
const sql = async (text, params) => { const c = new Client({ host: e.SUPABASE_host, port: Number(e.SUPABASE_port), database: e.SUPABASE_database, user: e.SUPABASE_user, password: e.SUPABASE_DB_PASSWORD, ssl: tlsOptions(e, e.SUPABASE_host).ssl }); await c.connect(); try { return await c.query(text, params) } finally { await c.end().catch(() => {}) } }

// ---------------- the mock AI provider ----------------
const mock = { calls: [], mode: 'ok', delayMs: 0 }
const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', (d) => { body += d })
  req.on('end', () => {
    if (req.url === '/__stats') { res.end(JSON.stringify({ n: mock.calls.length })); return }
    let j = {}
    try { j = JSON.parse(body) } catch { /* not json */ }
    const content = Array.isArray(j.messages && j.messages[0] && j.messages[0].content) ? j.messages[0].content : [{ type: 'text', text: String((j.messages && j.messages[0] && j.messages[0].content) || '') }]
    const types = content.map((c) => c.type)
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
    const call = { url: req.url, model: j.model, max_tokens: j.max_tokens, types, textBytes: Buffer.byteLength(text), totalBytes: Buffer.byteLength(body) }
    mock.calls.push(call)
    const send = () => {
      if (mock.mode === 'status500') { res.statusCode = 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'SECRET-PROVIDER-DETAIL mock failure' } })); return }
      if (mock.mode === 'status429') { res.statusCode = 429; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'SECRET-PROVIDER-DETAIL slow down' } })); return }
      let out
      const ply = Number((text.match(/ply (\d+):/) || [])[1] || 0)
      if (types.includes('image') || types.includes('document')) out = mock.mode === 'malformed' ? 'this is not json' : JSON.stringify({ moves: [{ ply: 0, san_guess: 'e4', confidence: 'high' }], white: 'W', black: 'B', event: null, played_on: null, result: null })
      else if (text.includes('"lessons"')) out = mock.mode === 'malformed' ? 'this is not json' : JSON.stringify({ lessons: [1, 2, 3].map((i) => ({ ply, headline: mock.mode === 'huge' ? 'H'.repeat(5000) : 'Lesson ' + i, body: mock.mode === 'huge' ? 'B'.repeat(20000) : 'Body ' + i })) })
      else out = 'A calm mock explanation of the move.'
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ id: 'msg_mock', type: 'message', role: 'assistant', model: j.model || 'mock', content: [{ type: 'text', text: out }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 111, output_tokens: 22 } }))
    }
    if (mock.delayMs) setTimeout(send, mock.delayMs); else send()
  })
})

// ---------------- sessions ----------------
const adminSb = createClient(base, e.SUPABASE_SECRET_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
async function cookieHeader(handle, cookieName) {
  const { data, error } = await adminSb.auth.admin.generateLink({ type: 'magiclink', email: handle + '@nivenxa-staging.test' })
  if (error) throw new Error('generateLink failed: ' + sanitise(error.message))
  let jar = []
  const opts = cookieName ? { cookieOptions: { name: cookieName } } : {}
  const ssr = createServerClient(base, pub, { ...opts, cookies: { getAll: () => jar.map(({ name, value }) => ({ name, value })), setAll: (list) => { jar = list } } })
  const { data: s, error: e2 } = await ssr.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' })
  if (e2) throw new Error('verifyOtp failed: ' + sanitise(e2.message))
  return { cookie: jar.map((c) => `${c.name}=${c.value}`).join('; '), id: s.user.id }
}
const post = async (route, { cookie, json, body, headers, form } = {}) => {
  const r = await fetch(APP + route, { method: 'POST', headers: { ...(cookie ? { cookie } : {}), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: form || (json !== undefined ? JSON.stringify(json) : body) })
  let j = null; try { j = await r.json() } catch { /* not json */ }
  return { status: r.status, body: j, retryAfter: r.headers.get('retry-after') }
}
const gameBody = (i, plies = 3) => ({ moves: Array.from({ length: plies }, (_, k) => ({ ply: k, san: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'][k % 5], classification: 'good', cpLoss: i + k })), forColor: 'w', tone: 'simple' })
const PNG = (n) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex'), Buffer.from(String(n))])
const upload = (bytes, type, name = 'sheet') => { const f = new FormData(); f.append('file', new Blob([bytes], { type }), name); return f }
const rows = async (uid) => (await sql('select route, status, input_tokens, output_tokens from public.chess_ai_requests where user_id = $1 order by started_at', [uid])).rows
const reset = () => { mock.calls = []; mock.mode = 'ok'; mock.delayMs = 0 }
const clean = async (ids) => { await sql('delete from public.chess_ai_requests where user_id = any($1::uuid[])', [ids]); await sql('delete from public.chess_ai_rate_limits where user_id = any($1::uuid[])', [ids]).catch(() => {}) }

;(async () => {
  await new Promise((r) => server.listen(4010, '127.0.0.1', r))
  console.log(`== Chess AI routes, app-level, MOCK provider, app ${APP} -> actual staging ${REF} ==`)
  const U = {}
  U.adult = await cookieHeader('chess.adult', 'sb-chess-auth')
  U.fresh = await cookieHeader('chess.fresh', 'sb-chess-auth')
  U.livingOnChess = await cookieHeader('living.owner.a1') // a LIVING session cookie (default name), presented to Chess routes
  const ids = [U.adult.id, U.fresh.id, U.livingOnChess.id]
  await clean(ids)
  try {
    console.log('(warming the dev server: the first request compiles the route)')
    reset(); await post('/api/chess/game-lessons', { cookie: U.fresh.cookie, json: gameBody(9999) }).catch(() => {}); await clean(ids); reset()

    if (FAIL_CLOSED_ONLY) {
      const r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(1) })
      check('FAIL-CLOSED: with the usage store unreachable (invalid service key) a signed-in request gets 503 and the mock provider is NEVER called', r.status === 503 && mock.calls.length === 0, { status: r.status, calls: mock.calls.length })
      const s = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(PNG(1), 'image/png') })
      check('FAIL-CLOSED: same for the score sheet route (503, no provider call)', s.status === 503 && mock.calls.length === 0, { status: s.status, calls: mock.calls.length })
      check('FAIL-CLOSED: no usage row was written', (await rows(U.adult.id)).length === 0)
    } else {
      // ---- sign-in and isolation
      let r = await post('/api/chess/game-lessons', { json: gameBody(1) })
      check('no session: game-lessons answers 401 and the provider is not called', r.status === 401 && mock.calls.length === 0, { status: r.status })
      r = await post('/api/chess/extract-scoresheet', { form: upload(PNG(1), 'image/png') })
      check('no session: extract-scoresheet answers 401 and the provider is not called', r.status === 401 && mock.calls.length === 0, { status: r.status })
      r = await post('/api/chess/game-lessons', { cookie: U.livingOnChess.cookie, json: gameBody(2) })
      check('CROSS-APPLICATION: a signed-in LIVING session cookie is not a Chess session (401, no provider call, no usage row)', r.status === 401 && mock.calls.length === 0 && (await rows(U.livingOnChess.id)).length === 0, { status: r.status, calls: mock.calls.length })

      // ---- happy path, output token limit, token accounting
      reset()
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(10) })
      check('signed-in game-lessons: 200 with lessons', r.status === 200 && r.body && Array.isArray(r.body.lessons) && r.body.lessons.length === 3, r)
      check('OUTPUT TOKEN LIMIT: the provider was asked for max_tokens 700 (game-lessons) and exactly one call was made', mock.calls.length === 1 && mock.calls[0].max_tokens === 700, mock.calls)
      let rr = await rows(U.adult.id)
      check('database: one usage row, status ok, tokens recorded from the provider response (111 / 22)', rr.length === 1 && rr[0].status === 'ok' && rr[0].input_tokens === 111 && rr[0].output_tokens === 22, rr)

      // ---- duplicate protection
      const before = mock.calls.length
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(10) })
      check('DUPLICATE: the identical request within 20 s is refused (409 duplicate) and the provider is not called again', r.status === 409 && r.body.code === 'duplicate' && mock.calls.length === before, { status: r.status, body: r.body })

      // ---- size and content limits (all before the provider)
      reset()
      const big = JSON.stringify({ ...gameBody(11), pad: 'x'.repeat(70 * 1024) })
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, body: big, headers: { 'content-type': 'application/json' } })
      check('SIZE: a body over 64 KB is refused with 413 and the provider is not called', r.status === 413 && mock.calls.length === 0, { status: r.status })
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(12, 301) })
      check('SIZE: more than 300 plies is refused with 413 (not truncated) and the provider is not called', r.status === 413 && mock.calls.length === 0, { status: r.status })
      const badSan = gameBody(13); badSan.moves[0].san = 'e4;drop'
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: badSan })
      check('CONTENT: a malformed move is refused with 400 and the provider is not called', r.status === 400 && mock.calls.length === 0, { status: r.status })
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, body: 'not json', headers: { 'content-type': 'application/json' } })
      check('CONTENT: invalid JSON is refused with 400 and the provider is not called', r.status === 400 && mock.calls.length === 0, { status: r.status })

      // ---- score sheet files
      reset()
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(PNG(100), 'image/png') })
      check('signed-in extract-scoresheet with a small PNG: 200; output limit max_tokens 8000; the image is forwarded', r.status === 200 && mock.calls.length === 1 && mock.calls[0].max_tokens === 8000 && mock.calls[0].types.includes('image'), { status: r.status, calls: mock.calls })
      const n1 = mock.calls.length
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(Buffer.concat([PNG(101), Buffer.alloc(5 * 1024 * 1024 + 10)]), 'image/png') })
      check('FILE SIZE: an image over 5 MB is refused (413) and the provider is not called', r.status === 413 && mock.calls.length === n1, { status: r.status })
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(PNG(102), 'image/jpeg') })
      check('FILE TYPE: a PNG declared as JPEG is refused (415)', r.status === 415 && mock.calls.length === n1, { status: r.status })
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(Buffer.from('hello, not an image'), 'image/png') })
      check('FILE TYPE: bytes that are not an image or PDF are refused (415)', r.status === 415 && mock.calls.length === n1, { status: r.status })
      const pdf = (pages) => Buffer.from('%PDF-1.4\n' + Array.from({ length: pages }, (_, i) => `${i} 0 obj << /Type /Page >> endobj\n`).join('') + '%%EOF')
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(pdf(11), 'application/pdf') })
      check('FILE SIZE: a PDF with 11 pages is refused (413)', r.status === 413 && mock.calls.length === n1, { status: r.status })
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, form: upload(pdf(2), 'application/pdf') })
      check('a 2-page PDF is accepted and forwarded as a document', r.status === 200 && mock.calls[mock.calls.length - 1].types.includes('document'), { status: r.status })
      r = await post('/api/chess/extract-scoresheet', { cookie: U.adult.cookie, body: '', headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(80 * 1024 * 1024) } }).catch((err) => ({ status: -1, err: String(err.message).slice(0, 80) }))
      note('declared 80 MB Content-Length -> ' + JSON.stringify({ status: r.status, err: r.err }))

      // ---- provider failures: calm messages, no leak, no retry, usage row status
      for (const [mode, expect] of [['status500', 502], ['status429', 429], ['malformed', 422]]) {
        await clean([U.adult.id]); reset(); mock.mode = mode
        r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(20) })
        const leaked = JSON.stringify(r.body || {}).includes('SECRET-PROVIDER-DETAIL')
        rr = await rows(U.adult.id)
        check(`PROVIDER ${mode}: calm ${expect}, provider detail never reaches the browser, exactly ONE provider call (no retry), usage row recorded`, r.status === expect && !leaked && mock.calls.length === 1 && rr.length === 1 && (mode === 'malformed' ? rr[0].status === 'ok' || rr[0].status === 'error' : rr[0].status === 'error'), { status: r.status, leaked, calls: mock.calls.length, rr })
      }
      await clean([U.adult.id]); reset(); mock.mode = 'huge'
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(21) })
      const L = r.body && r.body.lessons
      check('MODEL OUTPUT IS UNTRUSTED: oversized lesson text from the provider is cut to 120 / 600 characters', r.status === 200 && L && L.every((x) => x.headline.length <= 120 && x.body.length <= 600), { status: r.status, lens: L && L.map((x) => [x.headline.length, x.body.length]) })

      // ---- per-user limits (database gate): minute, hourly, daily
      await clean([U.adult.id]); reset()
      const codes = []
      for (let i = 0; i < 7; i++) { const x = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(100 + i) }); codes.push(x.status + (x.body && x.body.code ? ':' + x.body.code : '')) }
      check('PER-USER (minute): of 7 distinct requests in a minute exactly 5 are served and the rest are refused 429 minute_limit; provider calls = 5', codes.filter((c) => c === '200').length === 5 && codes.filter((c) => c === '429:minute_limit').length === 2 && mock.calls.length === 5, { codes, calls: mock.calls.length })
      await clean([U.adult.id]); reset()
      await sql(`insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, status, started_at, finished_at) select $1, 'game-lessons', md5(g::text) || md5(g::text), 10, 'ok', now() - interval '10 minutes' - (g || ' seconds')::interval, now() - interval '10 minutes' from generate_series(1, 20) g`, [U.adult.id])
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(200) })
      check('PER-USER (hour): with 20 requests already in the last hour the 21st is refused 429 hourly_limit, provider not called', r.status === 429 && r.body.code === 'hourly_limit' && mock.calls.length === 0, { status: r.status, body: r.body })
      await clean([U.adult.id])
      await sql(`insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, status, started_at, finished_at) select $1, 'game-lessons', md5(g::text) || md5(g::text), 10, 'ok', now() - interval '3 hours' - (g || ' seconds')::interval, now() - interval '3 hours' from generate_series(1, 60) g`, [U.adult.id])
      r = await post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(201) })
      check('PER-USER (day): with 60 requests in the last 24 h the next is refused 429 daily_limit, provider not called', r.status === 429 && r.body.code === 'daily_limit' && mock.calls.length === 0, { status: r.status, body: r.body })

      // ---- accounts are isolated from each other
      await clean(ids); reset()
      await sql(`insert into public.chess_ai_requests (user_id, route, input_hash, input_bytes, status, started_at, finished_at) select $1, 'game-lessons', md5(g::text) || md5(g::text), 10, 'ok', now() - interval '3 hours' - (g || ' seconds')::interval, now() - interval '3 hours' from generate_series(1, 60) g`, [U.adult.id])
      r = await post('/api/chess/game-lessons', { cookie: U.fresh.cookie, json: gameBody(300) })
      check('ACCOUNT ISOLATION: one account at its daily limit does not block a different account (200)', r.status === 200 && mock.calls.length === 1, { status: r.status })

      // ---- concurrency: at most 2 in flight per account
      await clean(ids); reset(); mock.delayMs = 1500
      const burst = await Promise.all([1, 2, 3, 4].map((i) => post('/api/chess/game-lessons', { cookie: U.adult.cookie, json: gameBody(400 + i) })))
      const okN = burst.filter((x) => x.status === 200).length
      const conN = burst.filter((x) => x.status === 429 && x.body.code === 'concurrent').length
      check('CONCURRENCY: 4 simultaneous distinct requests: exactly 2 served, 2 refused 429 concurrent; provider calls = 2', okN === 2 && conN === 2 && mock.calls.length === 2, { statuses: burst.map((x) => x.status + ':' + (x.body && x.body.code)), calls: mock.calls.length })
      reset()

      // ---- explain-move (guest and signed-in): CURRENT behaviour, NXP-019
      await clean(ids)
      const exp = (i, extra = {}) => ({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', move: 'e4', classification: 'good', evalBefore: 0, evalAfter: 10 + i, depth: 'plain', ...extra })
      reset()
      const guest = []
      for (let i = 0; i < 4; i++) guest.push(...(await Promise.all(Array.from({ length: 16 }, (_, k) => post('/api/chess/explain-move', { json: exp(i * 16 + k) })))))
      const guestOk = guest.filter((x) => x.status === 200).length
      check('NXP-019 REPRODUCED (current behaviour, not a pass): 64 GUEST explain-move requests were ALL served and ALL reached the provider (no guest limit exists in the app)', guestOk === 64 && mock.calls.length === 64, { guestOk, calls: mock.calls.length })
      reset()
      const huge = await post('/api/chess/explain-move', { json: exp(1, { fen: 'x'.repeat(200 * 1024) }) })
      check('NXP-019 REPRODUCED (current behaviour, not a pass): a guest request with a 200 KB "fen" is forwarded to the provider (no input cap on the free-text path)', huge.status === 200 && mock.calls.length === 1 && mock.calls[0].textBytes > 150 * 1024, { status: huge.status, calls: mock.calls.map((c) => c.textBytes) })
      reset()
      await sql('delete from public.chess_ai_rate_limits where user_id = $1', [U.adult.id]).catch(() => {})
      const signed = []
      for (let i = 0; i < 4; i++) signed.push(...(await Promise.all(Array.from({ length: 16 }, (_, k) => post('/api/chess/explain-move', { cookie: U.adult.cookie, json: exp(1000 + i * 16 + k) })))))
      const s200 = signed.filter((x) => x.status === 200).length
      const s429 = signed.filter((x) => x.status === 429).length
      check('SIGNED-IN explain-move: the existing limiter allows 60 per hour per account and refuses the rest (64 sent: 60 served, 4 refused 429); provider calls = 60', s200 === 60 && s429 === 4 && mock.calls.length === 60, { s200, s429, calls: mock.calls.length })
      note('Not testable here (not implemented): guest per-device/network/global limits (NXP-019 is a DESIGN only), a global spend ceiling for signed-in routes (D1.2 limits are per account).')
    }
  } finally {
    await clean([U.adult.id, U.fresh.id, U.livingOnChess.id]).catch(() => {})
    server.close()
  }
  console.log(`\nChess AI routes (app-level, mock provider, staging): ${pass} passed, ${fail} failed`)
  if (process.argv[2] && !process.argv[2].startsWith('--')) fs.writeFileSync(process.argv[2], JSON.stringify({ at: new Date().toISOString(), target: `real Next.js app (dev mode) on ${APP} against actual staging ${REF}; MOCK AI provider; synthetic accounts`, pass, fail, results }, null, 2))
  process.exit(fail ? 1 : 0)
})().catch((err) => { console.error('ERROR: ' + sanitise(String(err && err.stack ? err.stack : err)).slice(0, 600)); server.close(); process.exit(1) })

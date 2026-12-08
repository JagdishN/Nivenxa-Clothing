import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleExtractScoresheet, handleGameLessons, parseLessons, parseScoresheet, type AiDeps } from '../../src/lib/chess/aiRoutes'
import { AI_LIMITS, GAME_LESSONS_MAX_MOVES, SCORESHEET_MAX_IMAGE_BYTES, SCORESHEET_MAX_PDF_PAGES, countPdfPages, sniffFileKind, validateGameLessonsBody } from '../../src/lib/chess/aiRequestRules'
import { ModelError, type BeginResult, type FinishStatus, type ModelCall } from '../../src/lib/chess/aiUsage'
import { decideConsentWrite } from '../../src/lib/chess/consentRules'

// These tests use FAKE collaborators (no network, no database, no AI provider). They prove the ORDER and the outcome of the checks in
// the route handlers: every rejection must happen before the fake provider is ever called. They do not prove database atomicity
// (see the PGlite tests) and they are not a test against the real provider or a real account.

interface Calls {
  session: number
  begin: { route: string; hash: string; bytes: number }[]
  finish: { id: string; status: FinishStatus }[]
  model: ModelCall[]
}

function makeDeps(opts: { signedIn?: boolean; configured?: boolean; begin?: BeginResult; model?: (c: ModelCall) => Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }> } = {}): { deps: AiDeps; calls: Calls } {
  const calls: Calls = { session: 0, begin: [], finish: [], model: [] }
  const deps: AiDeps = {
    getSession: async () => {
      calls.session++
      return opts.signedIn === false ? null : { userId: '00000000-0000-0000-0000-0000000000aa' }
    },
    configured: () => opts.configured !== false,
    begin: async (_u, route, hash, bytes) => {
      calls.begin.push({ route, hash, bytes })
      return opts.begin ?? { ok: true, requestId: 'req-1' }
    },
    finish: async (id, status) => {
      calls.finish.push({ id, status })
    },
    callModel: async (c) => {
      calls.model.push(c)
      return opts.model ? opts.model(c) : { text: '{"lessons":[{"ply":0,"headline":"h","body":"b"}]}', inputTokens: 10, outputTokens: 5 }
    },
  }
  return { deps, calls }
}

const goodMoves = [
  { ply: 0, san: 'e4', classification: 'best', cpLoss: 0 },
  { ply: 1, san: 'e5', classification: 'good', cpLoss: 3 },
  { ply: 2, san: 'Nf3', classification: 'mistake', cpLoss: 180 },
]
const lessonsReq = (body: unknown, headers: Record<string, string> = {}) => new Request('http://x/api', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const goodLessons = { moves: goodMoves, forColor: 'w', tone: 'simple' }

// ── game-lessons ────────────────────────────────────────────────────────────
test('game-lessons: unauthenticated request is rejected and nothing downstream runs', async () => {
  const { deps, calls } = makeDeps({ signedIn: false })
  const res = await handleGameLessons(lessonsReq(goodLessons), deps)
  assert.equal(res.status, 401)
  assert.equal(calls.begin.length, 0)
  assert.equal(calls.model.length, 0)
})

test('game-lessons: not configured -> 503 before counting or calling the provider', async () => {
  const { deps, calls } = makeDeps({ configured: false })
  const res = await handleGameLessons(lessonsReq(goodLessons), deps)
  assert.equal(res.status, 503)
  assert.equal(calls.begin.length + calls.model.length, 0)
})

test('game-lessons: oversized declared body and oversized real body are rejected before the provider', async () => {
  const a = makeDeps()
  assert.equal((await handleGameLessons(lessonsReq(goodLessons, { 'content-length': String(10 * 1024 * 1024) }), a.deps)).status, 413)
  assert.equal(a.calls.model.length + a.calls.begin.length, 0)
  const b = makeDeps()
  const big = JSON.stringify({ ...goodLessons, pad: 'x'.repeat(70 * 1024) })
  assert.equal((await handleGameLessons(lessonsReq(big), b.deps)).status, 413)
  assert.equal(b.calls.model.length + b.calls.begin.length, 0)
})

test('game-lessons: invalid content is rejected before counting or calling the provider', async () => {
  const cases: unknown[] = [
    'not json',
    [],
    { ...goodLessons, forColor: 'x' },
    { ...goodLessons, tone: 'rude' },
    { ...goodLessons, moves: [] },
    { ...goodLessons, moves: [{ ply: 0, san: 'e4', classification: 'amazing', cpLoss: 0 }] },
    { ...goodLessons, moves: [{ ply: 0, san: 'e4<script>', classification: 'best', cpLoss: 0 }] },
    { ...goodLessons, moves: [{ ply: -1, san: 'e4', classification: 'best', cpLoss: 0 }] },
    { ...goodLessons, moves: [{ ply: 0, san: 'e4', classification: 'best', cpLoss: Infinity }] },
    { ...goodLessons, moves: [{ ply: 0, san: 'e4', classification: 'best', cpLoss: -5 }] },
    { ...goodLessons, moves: [null] },
    { ...goodLessons, moves: Array.from({ length: GAME_LESSONS_MAX_MOVES + 1 }, (_, i) => ({ ply: i, san: 'e4', classification: 'best', cpLoss: 0 })) },
  ]
  for (const c of cases) {
    const { deps, calls } = makeDeps()
    const res = await handleGameLessons(lessonsReq(c as string | object), deps)
    assert.ok(res.status >= 400 && res.status < 500, `case ${JSON.stringify(c).slice(0, 60)} gave ${res.status}`)
    assert.equal(calls.begin.length + calls.model.length, 0)
  }
})

test('game-lessons: a valid request counts once, calls the provider once with the bounded output, and records the outcome', async () => {
  const { deps, calls } = makeDeps()
  const res = await handleGameLessons(lessonsReq(goodLessons), deps)
  assert.equal(res.status, 200)
  assert.deepEqual((await res.json()).lessons.length, 1)
  assert.equal(calls.begin.length, 1)
  assert.equal(calls.begin[0].route, 'game-lessons')
  assert.equal(calls.model.length, 1)
  assert.equal(calls.model[0].maxTokens, AI_LIMITS['game-lessons'].maxOutputTokens)
  assert.equal(calls.model[0].timeoutMs, AI_LIMITS['game-lessons'].timeoutMs)
  assert.deepEqual(calls.finish, [{ id: 'req-1', status: 'ok' }])
})

test('game-lessons: a denied begin (limit / concurrent / duplicate) never reaches the provider and says when to retry', async () => {
  for (const [reason, status] of [['hourly_limit', 429], ['daily_limit', 429], ['concurrent', 429], ['duplicate', 409]] as const) {
    const { deps, calls } = makeDeps({ begin: { ok: false, reason, retryAfterSeconds: 42 } })
    const res = await handleGameLessons(lessonsReq(goodLessons), deps)
    assert.equal(res.status, status)
    assert.equal(res.headers.get('retry-after'), '42')
    assert.equal(calls.model.length, 0)
    assert.equal(calls.finish.length, 0)
  }
})

test('game-lessons: if the usage store is unavailable the request FAILS CLOSED (no provider call)', async () => {
  const { deps, calls } = makeDeps({ begin: { ok: false, reason: 'unavailable', retryAfterSeconds: 30 } })
  const res = await handleGameLessons(lessonsReq(goodLessons), deps)
  assert.equal(res.status, 503)
  assert.equal(calls.model.length, 0)
})

test('game-lessons: provider failures give a fixed message (no provider text) and are recorded', async () => {
  for (const [kind, status, fin] of [['timeout', 504, 'timeout'], ['rate_limit', 429, 'error'], ['auth', 503, 'error'], ['api', 502, 'error'], ['other', 502, 'error']] as const) {
    const { deps, calls } = makeDeps({
      model: async () => {
        throw new ModelError(kind)
      },
    })
    const res = await handleGameLessons(lessonsReq(goodLessons), deps)
    assert.equal(res.status, status)
    const body = await res.json()
    assert.ok(!JSON.stringify(body).toLowerCase().includes('anthropic'))
    assert.deepEqual(calls.finish, [{ id: 'req-1', status: fin }])
  }
})

test('game-lessons: unreadable model output -> 422 and the request is still recorded', async () => {
  const { deps, calls } = makeDeps({ model: async () => ({ text: 'sorry, cannot', inputTokens: 1, outputTokens: 1 }) })
  const res = await handleGameLessons(lessonsReq(goodLessons), deps)
  assert.equal(res.status, 422)
  assert.equal(calls.finish.length, 1)
})

test('game-lessons: model output is bounded and limited to plies that were in the request', () => {
  const long = 'x'.repeat(5000)
  const lessons = parseLessons(JSON.stringify({ lessons: [{ ply: 0, headline: long, body: long }, { ply: 99, headline: 'a', body: 'b' }, { ply: 1, headline: 'c', body: 'd' }] }), new Set([0, 1]))
  assert.equal(lessons.length, 2)
  assert.ok(lessons[0].headline.length <= 120 && lessons[0].body.length <= 600)
})

// ── extract-scoresheet ──────────────────────────────────────────────────────
const JPEG_HEAD = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const bytesOf = (head: number[], total = 100) => {
  const u = new Uint8Array(total)
  u.set(head)
  return u
}
const upload = (data: Uint8Array | string, type: string, headers: Record<string, string> = {}) => {
  const fd = new FormData()
  fd.append('file', new File([data as BlobPart], 'sheet', { type }))
  return new Request('http://x/api', { method: 'POST', body: fd, headers })
}
const sheetJson = JSON.stringify({ moves: [{ ply: 0, san_guess: 'e4', confidence: 'high' }], white: 'A', black: 'B', event: null, played_on: null, result: null })

test('extract-scoresheet: unauthenticated upload is rejected before the file is read or the provider called', async () => {
  const { deps, calls } = makeDeps({ signedIn: false })
  const res = await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD), 'image/jpeg'), deps)
  assert.equal(res.status, 401)
  assert.equal(calls.begin.length + calls.model.length, 0)
})

test('extract-scoresheet: oversized declared length is refused before the body is buffered', async () => {
  const { deps, calls } = makeDeps()
  const res = await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD), 'image/jpeg', { 'content-length': String(50 * 1024 * 1024) }), deps)
  assert.equal(res.status, 413)
  assert.equal(calls.begin.length + calls.model.length, 0)
})

test('extract-scoresheet: invalid files never reach counting or the provider', async () => {
  const cases: [Uint8Array | string, string, number][] = [
    ['hello, this is text', 'image/jpeg', 415], // not an image at all, declared as one
    [bytesOf(PNG_HEAD), 'image/jpeg', 415], // real PNG declared as JPEG
    [bytesOf(JPEG_HEAD), 'text/plain', 415], // real JPEG declared as text
    [bytesOf(JPEG_HEAD, SCORESHEET_MAX_IMAGE_BYTES + 1), 'image/jpeg', 413], // too large
    [new Uint8Array(0), 'image/jpeg', 400], // empty
  ]
  for (const [data, type, status] of cases) {
    const { deps, calls } = makeDeps()
    const res = await handleExtractScoresheet(upload(data, type), deps)
    assert.equal(res.status, status, `${type} ${typeof data === 'string' ? 'text' : data.length} gave ${res.status}`)
    assert.equal(calls.begin.length + calls.model.length, 0)
  }
})

test('extract-scoresheet: a PDF over the page cap is rejected before the provider', async () => {
  const pages = Array.from({ length: SCORESHEET_MAX_PDF_PAGES + 1 }, (_, i) => `${i} 0 obj << /Type /Page /Parent 1 0 R >> endobj`).join('\n')
  const pdf = new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Type /Pages >> endobj\n${pages}\n%%EOF`)
  const { deps, calls } = makeDeps()
  const res = await handleExtractScoresheet(upload(pdf, 'application/pdf'), deps)
  assert.equal(res.status, 413)
  assert.equal(calls.model.length, 0)
})

test('extract-scoresheet: a valid photo and a valid small PDF reach the provider once with bounded output', async () => {
  const jpg = makeDeps({ model: async () => ({ text: sheetJson, inputTokens: 2000, outputTokens: 900 }) })
  const r1 = await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD, 4000), 'image/jpeg'), jpg.deps)
  assert.equal(r1.status, 200)
  assert.equal((await r1.json()).moves.length, 1)
  assert.equal(jpg.calls.model.length, 1)
  assert.equal(jpg.calls.model[0].maxTokens, AI_LIMITS['extract-scoresheet'].maxOutputTokens)
  assert.equal(jpg.calls.model[0].content[0].type, 'image')
  assert.deepEqual(jpg.calls.finish, [{ id: 'req-1', status: 'ok' }])

  const pdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Pages >> endobj\n2 0 obj << /Type /Page >> endobj\n%%EOF')
  const pdf = makeDeps({ model: async () => ({ text: sheetJson, inputTokens: 3000, outputTokens: 900 }) })
  const r2 = await handleExtractScoresheet(upload(pdfBytes, 'application/pdf'), pdf.deps)
  assert.equal(r2.status, 200)
  assert.equal(pdf.calls.model[0].content[0].type, 'pdf')
})

test('extract-scoresheet: denied begin and unavailable usage store never reach the provider', async () => {
  for (const begin of [{ ok: false, reason: 'hourly_limit', retryAfterSeconds: 9 }, { ok: false, reason: 'duplicate', retryAfterSeconds: 9 }, { ok: false, reason: 'unavailable', retryAfterSeconds: 9 }] as BeginResult[]) {
    const { deps, calls } = makeDeps({ begin })
    const res = await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD), 'image/jpeg'), deps)
    assert.ok([429, 409, 503].includes(res.status))
    assert.equal(calls.model.length, 0)
  }
})

test('extract-scoresheet: provider timeout -> 504, recorded as timeout; unreadable output -> 422', async () => {
  const t = makeDeps({
    model: async () => {
      throw new ModelError('timeout')
    },
  })
  assert.equal((await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD), 'image/jpeg'), t.deps)).status, 504)
  assert.deepEqual(t.calls.finish, [{ id: 'req-1', status: 'timeout' }])
  const u = makeDeps({ model: async () => ({ text: 'not json', inputTokens: 1, outputTokens: 1 }) })
  assert.equal((await handleExtractScoresheet(upload(bytesOf(JPEG_HEAD), 'image/jpeg'), u.deps)).status, 422)
})

test('extract-scoresheet: extracted rows are bounded', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ ply: i % 900, san_guess: 'e4', confidence: 'high' }))
  const p = parseScoresheet(JSON.stringify({ moves: rows, white: 'x'.repeat(1000) }))
  assert.ok(p.moves.length <= 400)
  assert.ok((p.white ?? '').length <= 120)
})

// ── rules ───────────────────────────────────────────────────────────────────
test('file signatures are recognised from the bytes, not the name', () => {
  assert.equal(sniffFileKind(bytesOf(JPEG_HEAD)), 'jpeg')
  assert.equal(sniffFileKind(bytesOf(PNG_HEAD)), 'png')
  assert.equal(sniffFileKind(new TextEncoder().encode('GIF89a....')), 'gif')
  assert.equal(sniffFileKind(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'webp')
  assert.equal(sniffFileKind(new TextEncoder().encode('%PDF-1.7')), 'pdf')
  assert.equal(sniffFileKind(new TextEncoder().encode('MZ executable')), null)
  assert.equal(countPdfPages(new TextEncoder().encode('/Type /Pages /Type /Page /Type/Page')), 2)
})

test('validateGameLessonsBody accepts a good body and rounds cpLoss', () => {
  const v = validateGameLessonsBody({ ...goodLessons, moves: [{ ply: 0, san: 'O-O', classification: 'best', cpLoss: 12.6 }] })
  assert.ok(v.ok && v.value.moves[0].cpLoss === 13)
})

// ── consent classification rule ─────────────────────────────────────────────
test('consent: classification is set once and cannot be changed by the account holder', () => {
  assert.equal(decideConsentWrite(null, 'adult'), 'insert')
  assert.equal(decideConsentWrite(null, 'child'), 'insert')
  assert.equal(decideConsentWrite({ account_type: 'adult' }, 'adult'), 'renew')
  assert.equal(decideConsentWrite({ account_type: 'child' }, 'child'), 'renew')
  assert.equal(decideConsentWrite({ account_type: 'child' }, 'adult'), 'locked')
  assert.equal(decideConsentWrite({ account_type: 'adult' }, 'child'), 'locked')
  for (const bad of [undefined, null, '', 'ADULT', 'admin', 1, {}]) assert.equal(decideConsentWrite(null, bad), 'invalid')
})

import type { GameLesson, GameLessonsRequestBody, GameLessonsResponseBody } from './types'
import {
  AI_LIMITS,
  GAME_LESSONS_MAX_BODY_BYTES,
  MAX_EXTRACTED_MOVES,
  MAX_FIELD_CHARS,
  MAX_LESSON_BODY_CHARS,
  MAX_LESSON_HEADLINE_CHARS,
  declaredLength,
  hashInput,
  maxScoresheetRequestBytes,
  validateGameLessonsBody,
  validateScoresheetFile,
  type AiRoute,
} from './aiRequestRules'
import type { BeginDenied, BeginResult, FinishStatus, ModelCall, ModelResult, Usage } from './aiUsage'
import { ModelError } from './aiUsage'

// The request handlers for the two signed-in-only AI routes. They take their collaborators as arguments so the ORDER of the checks
// can be tested: sign-in, then size, then content validation, then usage limits, and only then the AI provider.

export interface AiDeps {
  getSession: () => Promise<{ userId: string } | null>
  configured: () => boolean
  begin: (userId: string, route: AiRoute, inputHash: string, inputBytes: number) => Promise<BeginResult>
  finish: (requestId: string, status: FinishStatus, usage: Usage) => Promise<void>
  callModel: (call: ModelCall, signal?: AbortSignal) => Promise<ModelResult>
}

const json = (status: number, body: Record<string, unknown>, headers?: Record<string, string>): Response => Response.json(body, { status, headers })

const DENIED_MESSAGE: Record<BeginDenied, { status: number; error: string }> = {
  minute_limit: { status: 429, error: 'Please wait a moment before trying again.' },
  hourly_limit: { status: 429, error: "You've reached the hourly limit for this feature. Please try again a little later." },
  daily_limit: { status: 429, error: "You've reached today's limit for this feature. Please try again tomorrow." },
  concurrent: { status: 429, error: 'Another request is still being worked on. Please wait for it to finish.' },
  duplicate: { status: 409, error: 'That exact request was just made. Please wait a moment before sending it again.' },
  invalid: { status: 400, error: 'That request could not be processed.' },
  unavailable: { status: 503, error: 'This feature is unavailable right now. Please try again shortly.' },
}

function denied(reason: BeginDenied, retryAfterSeconds: number): Response {
  const d = DENIED_MESSAGE[reason]
  return json(d.status, { error: d.error, code: reason }, { 'Retry-After': String(retryAfterSeconds) })
}

/** One calm, fixed message per failure class: the provider's own message text is never sent to the browser. */
function providerFailure(err: unknown): { status: number; error: string; finish: FinishStatus } {
  const kind = err instanceof ModelError ? err.kind : 'other'
  if (kind === 'timeout') return { status: 504, error: 'That took too long. Please try again.', finish: 'timeout' }
  if (kind === 'rate_limit') return { status: 429, error: 'The service is busy. Please try again shortly.', finish: 'error' }
  if (kind === 'auth') return { status: 503, error: 'This feature is unavailable right now.', finish: 'error' }
  return { status: 502, error: 'This feature is unavailable right now. Please try again shortly.', finish: 'error' }
}

const signInRequired = (what: string): Response => json(401, { error: `Sign in to ${what}.`, code: 'not_signed_in' })

// ── game-lessons ────────────────────────────────────────────────────────────
const JARGON_RULE = 'Never use engine jargon such as centipawns, eval, or +0.42 — describe the pattern in plain chess language instead.'

export function buildLessonsPrompt(body: GameLessonsRequestBody): string {
  const mine = body.moves.filter((m) => m.ply % 2 === (body.forColor === 'w' ? 0 : 1))
  const table = mine.map((m) => `ply ${m.ply}: ${m.san} — ${m.classification}${m.cpLoss > 0 ? `, lost ${m.cpLoss}cp` : ''}`).join('\n')
  const toneInstruction =
    body.tone === 'technical'
      ? 'Write for an experienced player — standard chess terminology is fine, but stay concise.'
      : 'Write for a player still learning — plain language, no jargon, encouraging tone.'
  return `Here is one player's move-by-move record from a finished chess game, in ply order (0-indexed half-moves):
${table || '(no moves recorded for this side)'}

Identify the 3 most useful, high-level lessons this player should take from the whole game — patterns across multiple moves, not a play-by-play recap. At least one lesson should highlight something they did well, if the record supports it. Each lesson must reference one specific ply number from the list above (pick the ply that best exemplifies that lesson). ${toneInstruction} ${JARGON_RULE}

Respond with ONLY a JSON object, no markdown fences, no other text, matching exactly this shape:
{"lessons": [{"ply": <a ply number from the list above>, "headline": "<3-6 word summary, e.g. \\"Check forcing moves first\\">", "body": "<1-2 sentences explaining the lesson and why it matters>"}]}
Always return exactly 3 lessons.`
}

export function parseLessons(raw: string, validPlies: Set<number>): GameLesson[] {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  const parsed: unknown = JSON.parse(cleaned)
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { lessons?: unknown }).lessons)) throw new SyntaxError('Expected an object with a lessons array')
  const out: GameLesson[] = []
  for (const l of (parsed as { lessons: unknown[] }).lessons) {
    if (typeof l !== 'object' || l === null) continue
    const { headline, body, ply } = l as Record<string, unknown>
    if (typeof headline !== 'string' || typeof body !== 'string' || typeof ply !== 'number' || !validPlies.has(ply)) continue
    out.push({ headline: headline.slice(0, MAX_LESSON_HEADLINE_CHARS), body: body.slice(0, MAX_LESSON_BODY_CHARS), ply })
    if (out.length === 3) break
  }
  return out
}

export async function handleGameLessons(request: Request, deps: AiDeps): Promise<Response> {
  // 1. Sign-in — before anything is read or counted.
  const session = await deps.getSession()
  if (!session) return signInRequired('get lessons from your game')
  if (!deps.configured()) return json(503, { error: 'This feature is unavailable right now.' })

  // 2. Size — header first, then the real byte count.
  const declared = declaredLength(request.headers)
  if (declared !== null && declared > GAME_LESSONS_MAX_BODY_BYTES) return json(413, { error: 'That request is too large.' })
  let text: string
  try {
    text = await request.text()
  } catch {
    return json(400, { error: 'The request could not be read.' })
  }
  if (Buffer.byteLength(text, 'utf8') > GAME_LESSONS_MAX_BODY_BYTES) return json(413, { error: 'That request is too large.' })

  // 3. Content.
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return json(400, { error: 'Invalid JSON body' })
  }
  const v = validateGameLessonsBody(raw)
  if (!v.ok) return json(v.status, { error: v.error })
  const body = v.value

  // 4. Usage limits, concurrency and duplicates — one atomic database call.
  const hash = hashInput('game-lessons', [JSON.stringify(body)])
  const begun = await deps.begin(session.userId, 'game-lessons', hash, Buffer.byteLength(text, 'utf8'))
  if (!begun.ok) return denied(begun.reason, begun.retryAfterSeconds)

  // 5. The provider.
  let usage: Usage = { inputTokens: null, outputTokens: null }
  let status: FinishStatus = 'error'
  try {
    const result = await deps.callModel(
      { model: 'claude-opus-5', maxTokens: AI_LIMITS['game-lessons'].maxOutputTokens, timeoutMs: AI_LIMITS['game-lessons'].timeoutMs, content: [{ type: 'text', text: buildLessonsPrompt(body) }] },
      request.signal
    )
    usage = { inputTokens: result.inputTokens, outputTokens: result.outputTokens }
    let lessons: GameLesson[]
    try {
      lessons = parseLessons(result.text || '{}', new Set(body.moves.map((m) => m.ply)))
    } catch {
      return json(422, { error: 'Failed to generate lessons' })
    }
    status = 'ok'
    return json(200, { lessons } satisfies GameLessonsResponseBody)
  } catch (err) {
    const f = providerFailure(err)
    status = f.finish
    return json(f.status, { error: f.error })
  } finally {
    await deps.finish(begun.requestId, status, usage)
  }
}

// ── extract-scoresheet ──────────────────────────────────────────────────────
const SCORESHEET_PROMPT = `You are reading a chess game score sheet — handwritten or printed, photographed or scanned. It records a full game in algebraic notation, move by move, White and Black alternating.

Transcribe every move you can read, in order, as standard algebraic notation (SAN) — e.g. "e4", "Nf3", "O-O", "Qxh7+", "exd8=Q". Also read the header area if present (event name, player names, date, result — a score sheet often has a printed header block for these).

Respond with ONLY a single JSON object, no markdown fences, no other text, matching exactly this shape:
{
  "moves": [{"ply": <0-indexed half-move number, White's first move is 0>, "san_guess": "<the move exactly as you read it>", "confidence": "high" | "low"}],
  "white": "<player name or null>",
  "black": "<player name or null>",
  "event": "<event name or null>",
  "played_on": "<date or null>",
  "result": "<one of \\"1-0\\", \\"0-1\\", \\"1/2-1/2\\", or null if not recorded>"
}

Use "low" confidence for any move you're not fully sure about — smudged handwriting, ambiguous piece letters, crossed-out corrections, cut-off text. Still include your best guess for a low-confidence move rather than omitting it — never skip a move number entirely, since that would misalign every move after it. If the sheet is double-sided or continues on a second sheet you can't see, transcribe only what's visible.`

export interface ScoresheetPayload {
  moves: { ply: number; san_guess: string; confidence: 'high' | 'low' }[]
  white: string | null
  black: string | null
  event: string | null
  played_on: string | null
  result: string | null
}

export function parseScoresheet(raw: string): ScoresheetPayload {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
  const parsed: unknown = JSON.parse(cleaned)
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { moves?: unknown }).moves)) throw new SyntaxError('Expected an object with a moves array')
  const p = parsed as Record<string, unknown>
  const str = (x: unknown): string | null => (typeof x === 'string' ? x.slice(0, MAX_FIELD_CHARS) : null)
  const moves: ScoresheetPayload['moves'] = []
  for (const row of p.moves as unknown[]) {
    if (typeof row !== 'object' || row === null) continue
    const { ply, san_guess, confidence } = row as Record<string, unknown>
    if (typeof ply !== 'number' || !Number.isInteger(ply) || ply < 0 || ply >= 1000 || typeof san_guess !== 'string') continue
    moves.push({ ply, san_guess: san_guess.trim().slice(0, 20), confidence: confidence === 'low' ? 'low' : 'high' })
    if (moves.length >= MAX_EXTRACTED_MOVES) break
  }
  return { moves, white: str(p.white), black: str(p.black), event: str(p.event), played_on: str(p.played_on), result: str(p.result) }
}

export async function handleExtractScoresheet(request: Request, deps: AiDeps): Promise<Response> {
  // 1. Sign-in — before the upload is read.
  const session = await deps.getSession()
  if (!session) return signInRequired('read a score sheet photo (pasting the moves works without an account)')
  if (!deps.configured()) return json(503, { error: 'Score sheet reading is not configured' })

  // 2. Size — declared length first (refuses an oversized upload before it is buffered), real bytes again below.
  const declared = declaredLength(request.headers)
  if (declared !== null && declared > maxScoresheetRequestBytes()) return json(413, { error: 'That file is too large.' })

  let file: File | null = null
  try {
    const form = await request.formData()
    const f = form.get('file')
    if (f instanceof File) file = f
  } catch {
    return json(400, { error: 'The upload could not be read.' })
  }
  if (!file || file.size === 0) return json(400, { error: 'No file uploaded' })

  // 3. Content — actual bytes, not the declared type.
  const bytes = new Uint8Array(await file.arrayBuffer())
  const v = validateScoresheetFile(file.type, bytes)
  if (!v.ok) return json(v.status, { error: v.error })

  // 4. Usage limits, concurrency and duplicates.
  const hash = hashInput('extract-scoresheet', [v.value.kind, bytes])
  const begun = await deps.begin(session.userId, 'extract-scoresheet', hash, bytes.byteLength)
  if (!begun.ok) return denied(begun.reason, begun.retryAfterSeconds)

  // 5. The provider.
  let usage: Usage = { inputTokens: null, outputTokens: null }
  let status: FinishStatus = 'error'
  try {
    const base64 = Buffer.from(bytes).toString('base64')
    const cfg = AI_LIMITS['extract-scoresheet']
    const result = await deps.callModel(
      {
        model: 'claude-sonnet-5',
        maxTokens: cfg.maxOutputTokens,
        timeoutMs: cfg.timeoutMs,
        content: [v.value.kind === 'pdf' ? { type: 'pdf', base64 } : { type: 'image', mediaType: v.value.mediaType, base64 }, { type: 'text', text: SCORESHEET_PROMPT }],
      },
      request.signal
    )
    usage = { inputTokens: result.inputTokens, outputTokens: result.outputTokens }
    let payload: ScoresheetPayload
    try {
      payload = parseScoresheet(result.text || '{}')
    } catch {
      return json(422, { error: "Couldn't read that score sheet clearly — try a clearer photo, or use Paste Moves instead." })
    }
    status = 'ok'
    return json(200, payload as unknown as Record<string, unknown>)
  } catch (err) {
    const f = providerFailure(err)
    status = f.finish
    return json(f.status, { error: f.error })
  } finally {
    await deps.finish(begun.requestId, status, usage)
  }
}

import type { ExplainEnginePurposeRequestBody, ExplainMoveRequestBody, ExplanationDepth, ExplanationTone, MoveClassification } from './types'

// NXP-019 CONTAINMENT. Pure request rules and the access guard for the two AI explanation routes that were open to guests
// (explain-move, explain-engine-purpose). No network, no database, no AI provider in this file: every rule is unit-testable.
//
// Policy (temporary containment; the permanent guest-limit architecture is a separate owner decision):
//   * GUESTS never cause an AI provider call. They receive the engine-verified fallback the client already knows how to show.
//     Reason: the only existing counter (chess_ai_rate_limits) is keyed to auth.users, so a reliable guest or global counter needs a
//     schema change, and an in-memory limiter is not reliable on a distributed host. No reliable guest limit => no guest model calls.
//   * SIGNED-IN callers: size cap, strict validation, a per-account hourly limit that FAILS CLOSED (a broken limiter means no model
//     call, unlike the old limiter which failed open), and a per-instance concurrency cap as an extra, not the only, guard.

export const EXPLAIN_LIMITS = {
  maxBodyBytes: 16 * 1024,
  maxFenChars: 100,
  maxSanChars: 12,
  maxHistoryMoves: 400,
  maxRecentMoves: 12,
  maxPv: 10,
  maxPromptChars: 8_000,
  providerTimeoutMs: 20_000,
  /** Requests being worked on at the same time, per server instance (defence in depth only; NOT a global limit). */
  maxInFlightPerInstance: 6,
} as const

const CLASSIFICATIONS: readonly MoveClassification[] = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']
const DEPTHS: readonly ExplanationDepth[] = ['rich', 'brief', 'minimal', 'plain']
const TONES: readonly ExplanationTone[] = ['simple', 'technical']

export type Checked<T> = { ok: true; value: T } | { ok: false; status: 400 | 413 | 422; error: string }
const bad = (error: string, status: 400 | 413 | 422 = 400): { ok: false; status: 400 | 413 | 422; error: string } => ({ ok: false, status, error })
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

// ── field validators ────────────────────────────────────────────────────────
/** Structure-only FEN check: 8 ranks that each add up to 8 squares, side to move, castling, en passant, clocks. Legality is checked later by buildMoveFacts. */
export function isPlausibleFen(fen: unknown): fen is string {
  if (typeof fen !== 'string' || fen.length === 0 || fen.length > EXPLAIN_LIMITS.maxFenChars) return false
  const parts = fen.split(' ')
  if (parts.length !== 6) return false
  const [placement, side, castling, ep, half, full] = parts
  const ranks = placement.split('/')
  if (ranks.length !== 8) return false
  for (const r of ranks) {
    if (!/^[1-8pnbrqkPNBRQK]+$/.test(r)) return false
    let n = 0
    for (const ch of r) n += /\d/.test(ch) ? Number(ch) : 1
    if (n !== 8) return false
  }
  return (side === 'w' || side === 'b') && /^(-|[KQkq]{1,4})$/.test(castling) && /^(-|[a-h][36])$/.test(ep) && /^\d{1,3}$/.test(half) && /^\d{1,4}$/.test(full)
}
export const isSan = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= EXPLAIN_LIMITS.maxSanChars && /^[A-Za-z0-9+#=\-xO]+$/.test(s)
export const isUci = (s: unknown): s is string => typeof s === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(s)

function sanList(v: unknown, max: number): string[] | null {
  if (v === undefined) return []
  if (!Array.isArray(v) || v.length > max) return null
  return v.every(isSan) ? (v as string[]) : null
}

export function validateExplainMoveBody(raw: unknown): Checked<ExplainMoveRequestBody> {
  if (!isRecord(raw)) return bad('Invalid request body')
  const { fen, fenAfter, move, classification, evalBefore, evalAfter, bestMove, tone, depth, recentMovesSan, ply, historySan, replyUci, pvUci } = raw
  if (!isPlausibleFen(fen) || !isPlausibleFen(fenAfter)) return bad('fen and fenAfter must be valid positions')
  if (!isSan(move)) return bad('move must be a valid move')
  if (typeof classification !== 'string' || !CLASSIFICATIONS.includes(classification as MoveClassification)) return bad('classification is not valid')
  for (const e of [evalBefore, evalAfter]) if (typeof e !== 'number' || !Number.isFinite(e) || Math.abs(e) > 100_000) return bad('evaluations must be numbers')
  if (bestMove !== undefined && !isSan(bestMove)) return bad('bestMove must be a valid move')
  if (tone !== undefined && !TONES.includes(tone as ExplanationTone)) return bad('tone is not valid')
  if (depth !== undefined && !DEPTHS.includes(depth as ExplanationDepth)) return bad('depth is not valid')
  if (ply !== undefined && (typeof ply !== 'number' || !Number.isInteger(ply) || ply < 0 || ply >= 1000)) return bad('ply is not valid')
  if (replyUci !== undefined && !isUci(replyUci)) return bad('replyUci is not valid')
  if (pvUci !== undefined && (!Array.isArray(pvUci) || pvUci.length > EXPLAIN_LIMITS.maxPv || !pvUci.every(isUci))) return bad('pvUci is not valid')
  const recent = sanList(recentMovesSan, EXPLAIN_LIMITS.maxRecentMoves)
  const history = sanList(historySan, EXPLAIN_LIMITS.maxHistoryMoves)
  if (!recent || !history) return bad('move lists are not valid')
  // Whitelist: nothing else the client sent is carried forward.
  return {
    ok: true,
    value: {
      fen, fenAfter, move, classification: classification as MoveClassification, evalBefore: evalBefore as number, evalAfter: evalAfter as number,
      bestMove: bestMove as string | undefined, tone: tone as ExplanationTone | undefined, depth: depth as ExplanationDepth | undefined,
      recentMovesSan: recent, ply: ply as number | undefined, historySan: history, replyUci: replyUci as string | undefined, pvUci: pvUci as string[] | undefined,
    },
  }
}

export function validateEnginePurposeBody(raw: unknown): Checked<ExplainEnginePurposeRequestBody> {
  if (!isRecord(raw)) return bad('Invalid request body')
  const { fenBefore, fenAfter, move, depth, ply, historySan } = raw
  if (!isPlausibleFen(fenBefore) || !isPlausibleFen(fenAfter)) return bad('fenBefore and fenAfter must be valid positions')
  if (!isSan(move)) return bad('move must be a valid move')
  if (depth !== undefined && !DEPTHS.includes(depth as ExplanationDepth)) return bad('depth is not valid')
  if (ply !== undefined && (typeof ply !== 'number' || !Number.isInteger(ply) || ply < 0 || ply >= 1000)) return bad('ply is not valid')
  const history = sanList(historySan, EXPLAIN_LIMITS.maxHistoryMoves)
  if (!history) return bad('move list is not valid')
  return { ok: true, value: { fenBefore, fenAfter, move, depth: depth as ExplanationDepth | undefined, ply: ply as number | undefined, historySan: history } }
}

// ── bounded body read ───────────────────────────────────────────────────────
/** Declared length first, then the real bytes while streaming: a body that lies about its length is cut off at the limit, never buffered whole. */
export async function readBoundedJson(request: Request, maxBytes: number): Promise<Checked<unknown>> {
  const declared = request.headers.get('content-length')
  if (declared !== null) {
    const n = Number(declared)
    if (Number.isFinite(n) && n > maxBytes) return bad('That request is too large.', 413)
  }
  if (!request.body) return bad('Invalid JSON body')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return bad('That request is too large.', 413)
      }
      chunks.push(value)
    }
  } catch {
    return bad('The request could not be read.')
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return bad('Invalid JSON body')
  }
}

// ── per-instance concurrency (defence in depth) ─────────────────────────────
let inFlight = 0
/** Returns a release function, or null when this server instance is already at its cap. Released exactly once. */
export function tryAcquireSlot(max: number = EXPLAIN_LIMITS.maxInFlightPerInstance): (() => void) | null {
  if (inFlight >= max) return null
  inFlight++
  let done = false
  return () => {
    if (!done) {
      done = true
      inFlight--
    }
  }
}
export const inFlightNow = (): number => inFlight

// ── access guard ────────────────────────────────────────────────────────────
export interface ExplainGuardDeps {
  getSession: () => Promise<{ userId: string } | null>
  configured: () => boolean
  /** Per-account hourly counter. true = allowed. MUST throw or return false on any failure: the guard treats a throw as "deny". */
  accountAllowed: (userId: string) => Promise<boolean>
}

const json = (status: number, body: Record<string, unknown>, headers?: Record<string, string>): Response => Response.json(body, { status, headers })

export type GuardResult<T> = { kind: 'respond'; response: Response } | { kind: 'ok'; body: T; userId: string; release: () => void }

/**
 * Order: size and JSON, validation, configuration, sign-in (guests get `guest()` and stop here: no counter, no provider), the
 * account limit (fail closed), the concurrency cap. Only a result of kind 'ok' may reach the provider, and it must call release().
 */
export async function guardExplainRequest<T>(request: Request, deps: ExplainGuardDeps, validate: (raw: unknown) => Checked<T>, guest: (body: T) => Response): Promise<GuardResult<T>> {
  const read = await readBoundedJson(request, EXPLAIN_LIMITS.maxBodyBytes)
  if (!read.ok) return { kind: 'respond', response: json(read.status, { error: read.error }) }
  const v = validate(read.value)
  if (!v.ok) return { kind: 'respond', response: json(v.status, { error: v.error }) }
  if (!deps.configured()) return { kind: 'respond', response: json(503, { error: 'Explanation unavailable right now' }) }

  const session = await deps.getSession()
  if (!session) return { kind: 'respond', response: guest(v.value) }

  let allowed = false
  try {
    allowed = await deps.accountAllowed(session.userId)
  } catch {
    allowed = false // fail closed
  }
  if (!allowed) return { kind: 'respond', response: json(429, { error: "You've reached the explanation limit for now — try again in a bit." }, { 'Retry-After': '300' }) }

  const release = tryAcquireSlot()
  if (!release) return { kind: 'respond', response: json(429, { error: 'The service is busy. Please try again shortly.' }, { 'Retry-After': '10' }) }
  return { kind: 'ok', body: v.value, userId: session.userId, release }
}

/** One calm message per failure class; the provider's own error text is never returned to the browser. */
export function providerFailureResponse(kind: 'timeout' | 'rate_limit' | 'auth' | 'other'): Response {
  if (kind === 'timeout') return json(504, { error: 'That took too long. Please try again.' })
  if (kind === 'rate_limit') return json(429, { error: 'The service is busy. Please try again shortly.' }, { 'Retry-After': '30' })
  if (kind === 'auth') return json(503, { error: 'Explanation unavailable right now' })
  return json(502, { error: 'Explanation unavailable right now' })
}

/** The provider call for these routes: bounded time, caller's abort signal honoured, and NO automatic retries (a retry is a second billed call). */
export function providerCallOptions(signal?: AbortSignal): { timeout: number; maxRetries: 0; signal?: AbortSignal } {
  return { timeout: EXPLAIN_LIMITS.providerTimeoutMs, maxRetries: 0, signal }
}

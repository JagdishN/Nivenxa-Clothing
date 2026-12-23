import { createHash } from 'node:crypto'
import type { GameLessonMoveSummary, GameLessonsRequestBody, MoveClassification } from './types'

// Pure input rules for the two signed-in-only AI routes (game-lessons, extract-scoresheet).
// Nothing here talks to the network or the database, so every rule is unit-testable and every rule runs
// BEFORE any call to the AI provider. The numbers in AI_LIMITS are PROPOSED values awaiting owner approval
// (rationale and estimated cost per request: Stage1-Reports/D1-Implementation-Report.md).

export type AiRoute = 'game-lessons' | 'extract-scoresheet'

export const AI_LIMITS = {
  /** Requests one account may start per rolling hour / day, per route. Enforced atomically in the database (chess_ai_begin). */
  'game-lessons': { perMinute: 5, hourly: 20, daily: 60, maxOutputTokens: 700, timeoutMs: 30_000 },
  'extract-scoresheet': { perMinute: 3, hourly: 10, daily: 30, maxOutputTokens: 8000, timeoutMs: 60_000 },
  /** In-flight requests per account across both routes. */
  maxConcurrentPerUser: 2,
  /** A running request older than this is treated as dead and stops counting as in flight. */
  leaseSeconds: 120,
  /** An identical successful request inside this window is refused (double click, retry loop). */
  duplicateWindowSeconds: 20,
} as const

// ── game-lessons ────────────────────────────────────────────────────────────
export const GAME_LESSONS_MAX_BODY_BYTES = 64 * 1024
export const GAME_LESSONS_MAX_MOVES = 300 // plies; a 150-move game. Longer records are rejected, not truncated.
const MAX_SAN_LENGTH = 12
const CLASSIFICATIONS: readonly MoveClassification[] = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']

export type Validated<T> = { ok: true; value: T } | { ok: false; status: 400 | 413 | 415 | 422; error: string }
const bad = (error: string, status: 400 | 413 | 415 | 422 = 400): { ok: false; status: 400 | 413 | 415 | 422; error: string } => ({ ok: false, status, error })

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function validateGameLessonsBody(raw: unknown): Validated<GameLessonsRequestBody> {
  if (!isRecord(raw)) return bad('Invalid request body')
  const { moves, forColor, tone } = raw
  if (forColor !== 'w' && forColor !== 'b') return bad('forColor must be "w" or "b"')
  if (tone !== 'simple' && tone !== 'technical') return bad('tone must be "simple" or "technical"')
  if (!Array.isArray(moves) || moves.length === 0) return bad('moves is required and must be non-empty')
  if (moves.length > GAME_LESSONS_MAX_MOVES) return bad(`A game record can have at most ${GAME_LESSONS_MAX_MOVES} moves`, 413)
  const clean: GameLessonMoveSummary[] = []
  for (const m of moves) {
    if (!isRecord(m)) return bad('Each move must be an object')
    const { ply, san, classification, cpLoss } = m
    if (typeof ply !== 'number' || !Number.isInteger(ply) || ply < 0 || ply >= 1000) return bad('Each move needs a valid ply')
    if (typeof san !== 'string' || san.length === 0 || san.length > MAX_SAN_LENGTH || !/^[A-Za-z0-9+#=\-xO]+$/.test(san)) return bad('Each move needs a valid SAN')
    if (typeof classification !== 'string' || !CLASSIFICATIONS.includes(classification as MoveClassification)) return bad('Each move needs a valid classification')
    if (typeof cpLoss !== 'number' || !Number.isFinite(cpLoss) || cpLoss < 0 || cpLoss > 100_000) return bad('Each move needs a valid cpLoss')
    clean.push({ ply, san, classification: classification as MoveClassification, cpLoss: Math.round(cpLoss) })
  }
  return { ok: true, value: { moves: clean, forColor, tone } }
}

// ── extract-scoresheet ──────────────────────────────────────────────────────
export const SCORESHEET_MAX_IMAGE_BYTES = 5 * 1024 * 1024 // PROPOSED: the AI provider's own per-image ceiling is believed to be 5 MB (not verified this session)
export const SCORESHEET_MAX_PDF_BYTES = 10 * 1024 * 1024
export const SCORESHEET_MAX_PDF_PAGES = 10 // a score sheet is 1-2 pages; every page is billed as image + text input
/** Overhead allowed on top of the largest file for multipart framing when the Content-Length header is checked. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024

export type FileKind = 'jpeg' | 'png' | 'gif' | 'webp' | 'pdf'
export const MIME_FOR_KIND: Record<FileKind, string> = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' }

/** What the bytes actually are, from their leading signature: the declared MIME type is never trusted on its own. */
export function sniffFileKind(bytes: Uint8Array): FileKind | null {
  const at = (i: number) => bytes[i] ?? -1
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpeg'
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47 && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) return 'png'
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38 && (at(4) === 0x37 || at(4) === 0x39) && at(5) === 0x61) return 'gif'
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'webp'
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46 && at(4) === 0x2d) return 'pdf'
  return null
}

/**
 * Best-effort page count: counts "/Type /Page" objects (not "/Pages"). A PDF that stores its page objects inside compressed object
 * streams can undercount, which is why a byte-size cap is enforced as well. Returns null when no page object is visible.
 */
export function countPdfPages(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
  const matches = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)
  return matches ? matches.length : null
}

export interface ScoresheetFileCheck {
  kind: FileKind
  mediaType: string
}

export function validateScoresheetFile(declaredType: string, bytes: Uint8Array): Validated<ScoresheetFileCheck> {
  if (bytes.byteLength === 0) return bad('No file uploaded')
  const kind = sniffFileKind(bytes)
  if (!kind) return bad('That file is not a JPEG, PNG, GIF, WebP or PDF.', 415)
  if (declaredType !== MIME_FOR_KIND[kind]) return bad('The file type does not match its contents.', 415)
  if (kind === 'pdf') {
    if (bytes.byteLength > SCORESHEET_MAX_PDF_BYTES) return bad(`PDFs can be at most ${SCORESHEET_MAX_PDF_BYTES / 1024 / 1024} MB.`, 413)
    const pages = countPdfPages(bytes)
    if (pages !== null && pages > SCORESHEET_MAX_PDF_PAGES) return bad(`PDFs can have at most ${SCORESHEET_MAX_PDF_PAGES} pages.`, 413)
  } else if (bytes.byteLength > SCORESHEET_MAX_IMAGE_BYTES) {
    return bad(`Images can be at most ${SCORESHEET_MAX_IMAGE_BYTES / 1024 / 1024} MB. Try a smaller photo or a lower camera resolution.`, 413)
  }
  return { ok: true, value: { kind, mediaType: MIME_FOR_KIND[kind] } }
}

export function maxScoresheetRequestBytes(): number {
  return Math.max(SCORESHEET_MAX_IMAGE_BYTES, SCORESHEET_MAX_PDF_BYTES) + MULTIPART_OVERHEAD_BYTES
}

/** Declared Content-Length, or null when absent/invalid. A client can lie, so the real byte count is checked again after reading. */
export function declaredLength(headers: Headers): number | null {
  const v = headers.get('content-length')
  if (v === null) return null
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// ── duplicate detection ─────────────────────────────────────────────────────
export function hashInput(route: AiRoute, parts: (string | Uint8Array)[]): string {
  const h = createHash('sha256')
  h.update(route)
  for (const p of parts) {
    h.update('\0')
    h.update(p)
  }
  return h.digest('hex')
}

// ── output sanity (model output is untrusted too) ───────────────────────────
export const MAX_EXTRACTED_MOVES = 400
export const MAX_FIELD_CHARS = 120
export const MAX_LESSON_HEADLINE_CHARS = 120
export const MAX_LESSON_BODY_CHARS = 600

import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import type { ExplainMoveRequestBody, ExplainMoveResponseBody } from '@/lib/chess/types'
import { getChessSession } from '@/lib/chess/chessAuth'
import { checkExplainRateLimitStrict } from '@/lib/chess/aiRateLimit'
import { EXPLAIN_LIMITS, guardExplainRequest, providerCallOptions, providerFailureResponse, validateExplainMoveBody } from '@/lib/chess/explainGuard'
import { buildEvidence, buildMoveFacts, describeDownside, evidenceForPrompt, factsForPrompt, isWeakGrade, resolveExplanation, type Evidence, type MoveFacts } from '@/lib/chess/moveFacts'
import { buildExplainMoveRequest, sanitizeExplanation, stripUrls, type AiExplanationLevel } from '@/lib/chess/aiExplainMove'

// Lazily constructed so a missing ANTHROPIC_API_KEY doesn't crash the route
// module at build/import time — only the first real request fails, with a
// clear error instead of a build-time throw.
let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

const JARGON_RULE =
  'Never use engine jargon such as centipawns, eval, +0.42, positional concession, theoretical line, or inaccuracy — describe the move in plain chess language instead.'

function buildPrompt(body: ExplainMoveRequestBody, facts: MoveFacts | null, evidence: Evidence | null): string {
  const { fen, move, classification, evalBefore, evalAfter, bestMove } = body
  const wantsAlternative = !!bestMove && classification !== 'best'
  const isWeak = classification === 'mistake' || classification === 'blunder' || classification === 'inaccuracy'
  const depth = body.depth ?? 'plain'

  const context = `${facts ? `${factsForPrompt(facts)}${evidence ? `
${evidenceForPrompt(evidence, facts)}` : ''}` : `Position (FEN) before the move: ${fen}
Move played: ${move}`}
Classification: ${classification}
Evaluation before the move (centipawns, positive favors the mover): ${evalBefore}
Evaluation after the move (same perspective): ${evalAfter}
${wantsAlternative ? `Engine's best move instead: ${bestMove}` : ''}`

  if (depth === 'plain') {
    const toneInstruction =
      body.tone === 'technical'
        ? 'Write for an advanced player: standard chess terminology (tempo, outpost, zwischenzug, etc.) is fine.'
        : 'Write for a beginner: plain language, no jargon, encouraging tone.'
    return `${context}

In 1-3 sentences, explain why this move was ${classification}${wantsAlternative ? `, and what made ${bestMove} the better choice` : ''}. ${toneInstruction} Do not use markdown formatting.`
  }

  if (depth === 'minimal') {
    // Strong moves get a short principled phrase (what the move accomplishes)
    // rather than a bare scoring word — "e4 — Best" reads like every other
    // reasonable opening move lost to it, when in an opening position several
    // moves are often equally sound. Weak moves still get a direct verdict —
    // that's genuinely useful signal, not gamification.
    const headlineInstruction = isWeak
      ? `<the move in SAN followed by \\" — \\" and a 1-3 word verdict that names the problem, e.g. \\"${move} — Inaccurate\\" or \\"${move} — Loses material\\">`
      : `<the move in SAN followed by \\" — \\" and a 2-4 word phrase naming what the move accomplishes, e.g. \\"${move} — Claims the centre\\" or \\"${move} — Strong opening choice\\" — NOT a bare scoring word like \\"Best\\" or \\"Good\\" on its own, even though the move is objectively strong; save blunt verdict words for moves that are actually weak>`
    return `${context}

Write the shortest possible live read on this move for a strong player who just wants a quick pulse-check, not a lesson. ${JARGON_RULE}
Respond with ONLY a single JSON object, no markdown fences, no other text, matching exactly this shape:
{
  "headline": "${headlineInstruction}",
  "body": "<exactly one short sentence (under 18 words) on why — no more>"
}
Always fill both fields, whether the move was strong or weak.`
  }

  const richExtra =
    depth === 'rich'
      ? ' Also fill "remember": one short standalone tip for the opening/middlegame principle this move illustrates (not specific to this exact position) — a beginner should be able to apply it in a future game.'
      : ' Omit "remember" (set it to null) — this is for a more experienced player who doesn\'t need standing tips.'

  // An "inaccuracy" is an ordinary suboptimal move, not a real error — most
  // moves in most games are some flavor of this, so headline language here
  // needs to stay low-key or a player feels like they're constantly doing
  // something wrong. "mistake"/"blunder" are genuinely meaningful and get
  // direct, plainer verdict words instead.
  const headlineInstruction =
    classification === 'inaccuracy'
      ? `<the move in SAN followed by \\" — \\" and a gentle, non-alarming phrase — pick whichever best fits from: \\"Playable\\", \\"Safe, but passive\\", \\"Good idea, but there's a stronger option\\", \\"Worth reconsidering\\" (a close variant in that same low-key register is fine too) — never a harsh verdict like \\"Too passive\\" or \\"Weak\\">`
      : classification === 'mistake' || classification === 'blunder'
        ? `<the move in SAN followed by \\" — \\" and a direct verdict: \\"${move} — Mistake\\", \\"${move} — Missed opportunity\\" (whichever fits better), or, only for an actual blunder, \\"${move} — Blunder\\">`
        : `<the move in SAN followed by \\" — \\" and a 2-5 word verdict, e.g. \\"${move} — Good opening move\\">`

  return `${context}

Write a short, scannable explanation of this move for a player learning the game, playing live. ${JARGON_RULE}
Respond with ONLY a single JSON object, no markdown fences, no other text, matching exactly this shape:
{
  "headline": "${headlineInstruction}",
  "body": "<one short sentence on what this move accomplishes>",
  "bullets": ${isWeak ? 'null' : '<array of 2-3 short phrases (3-6 words each) on why this move works, or null if the move was weak>'},
  "suggestion": ${isWeak ? `"<one short, encouraging sentence recommending what to consider instead${wantsAlternative ? `, informed by ${bestMove} without naming it as \\"the engine's move\\"` : ''}${classification === 'inaccuracy' ? ' — keep the tone light, this was a minor, ordinary choice, not an error' : ''}>"` : 'null'},
  "remember": "<see instruction below, or null>"
}
${isWeak ? 'The move was weak — fill "suggestion", leave "bullets" null.' : 'The move was solid — fill "bullets", leave "suggestion" null.'}${richExtra}`
}

interface ParsedExplanation {
  explanation: string
  headline?: string
  bullets?: string[]
  suggestion?: string
  remember?: string
}

function parseStructured(raw: string): ParsedExplanation {
  try {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
    const parsed = JSON.parse(cleaned)
    return {
      explanation: typeof parsed.body === 'string' ? parsed.body : '',
      headline: typeof parsed.headline === 'string' ? parsed.headline : undefined,
      bullets: Array.isArray(parsed.bullets) ? parsed.bullets.filter((b: unknown) => typeof b === 'string') : undefined,
      suggestion: typeof parsed.suggestion === 'string' ? parsed.suggestion : undefined,
      remember: typeof parsed.remember === 'string' ? parsed.remember : undefined,
    }
  } catch {
    // Model didn't return valid JSON — degrade to plain-paragraph rendering
    // rather than failing the request outright.
    return { explanation: raw.trim() }
  }
}

export async function POST(request: NextRequest) {
  // NXP-019 containment: size, validation, sign-in, fail-closed account limit and concurrency cap all run BEFORE any provider call.
  // A guest never reaches the provider: the client shows the engine-verified text it already derives locally.
  const guard = await guardExplainRequest(
    request,
    { getSession: getChessSession, configured: () => !!process.env.ANTHROPIC_API_KEY, accountAllowed: checkExplainRateLimitStrict },
    validateExplainMoveBody,
    () => NextResponse.json({ explanation: '', source: 'rejected', code: 'sign_in_for_ai' } satisfies ExplainMoveResponseBody & { code: string })
  )
  if (guard.kind === 'respond') return guard.response
  const body: ExplainMoveRequestBody = guard.body
  try {
    return await explainSignedIn(body, request.signal)
  } finally {
    guard.release()
  }
}

async function explainSignedIn(body: ExplainMoveRequestBody, signal: AbortSignal): Promise<Response> {
  const depth = body.depth ?? 'plain'
  // Verified facts: the move must be legal from `fen` and land exactly on `fenAfter`, otherwise nothing is generated for it.
  const facts = body.fenAfter ? buildMoveFacts({ fenBefore: body.fen, fenAfter: body.fenAfter, san: body.move, ply: body.ply, historySan: body.historySan }) : null
  if (body.fenAfter && !facts) return NextResponse.json({ error: 'The move does not match the positions given' }, { status: 422 })
  // The generated text is checked against those facts before it is returned; a text that fails is replaced by a plain factual sentence.
  // The engine's own grade evidence for this move (the best reply found by the grading search, re-checked for legality here).
  const evidence = facts ? buildEvidence(facts, { grade: body.classification, replyUci: body.replyUci, pvUci: Array.isArray(body.pvUci) ? body.pvUci.filter((x): x is string => typeof x === 'string').slice(0, 10) : undefined, bestSan: body.bestMove }) : null
  // A weak grade the engine line cannot explain has nothing checkable to say: no model call is made at all.
  if (facts && evidence && isWeakGrade(body.classification) && !describeDownside(facts, evidence)) {
    return NextResponse.json({ explanation: '', source: 'rejected', reason: 'no-verified-downside' } satisfies ExplainMoveResponseBody)
  }
  const verify = (result: ExplainMoveResponseBody): ExplainMoveResponseBody => {
    if (!facts) return result
    const r = resolveExplanation([result.headline, result.explanation, ...(result.bullets ?? []), result.suggestion, result.notice], facts, evidence)
    // Anything that fails is NOT replaced here by invented text: the client shows the engine-verified sentence or "Explanation unavailable".
    return r.kind === 'model' ? { ...result, source: 'model' } : { explanation: '', source: 'rejected', ...(process.env.NODE_ENV !== 'production' || process.env.CHESS_EXPLAIN_DEBUG === '1' ? { reason: r.reason, rawText: [result.headline, result.explanation, ...(result.bullets ?? []), result.suggestion].filter(Boolean).join(' | ') } : {}) }
  }
  // 'rich' (beginner) and 'brief' (next-level/intermediate) are the "AI move
  // explanations" the Privacy Policy describes: a minimal, account-data-free
  // request (fen/recentMovesSan/move/level only — see aiExplainMove.ts),
  // under a dedicated system prompt, with a hard per-level word cap enforced
  // after the model responds. 'plain'/'minimal' (Expert/Master's quick
  // pulse-check) keep today's eval-aware prompt unchanged, with only a URL
  // strip added — rebuilding those wasn't asked for and isn't what the
  // policy's "AI move explanations" section is describing.
  const isLevelled = depth === 'rich' || depth === 'brief'

  try {
    if (isLevelled) {
      const level: AiExplanationLevel = depth === 'rich' ? 'beginner' : 'next-level'
      const recentMovesSan = Array.isArray(body.recentMovesSan) ? body.recentMovesSan.filter((m): m is string => typeof m === 'string') : []
      const response = await getClient().messages.create(buildExplainMoveRequest({ fen: body.fen, recentMovesSan, move: body.move, level, factsText: facts ? `${factsForPrompt(facts)}${evidence ? `
${evidenceForPrompt(evidence, facts)}` : ''}` : undefined }), providerCallOptions(signal))
      const textBlock = response.content.find((block): block is Anthropic.TextBlock => block.type === 'text')
      const raw = sanitizeExplanation(textBlock?.text.trim() ?? '', level)
      return NextResponse.json(verify({ explanation: raw }))
    }

    const prompt = buildPrompt(body, facts, evidence)
    if (prompt.length > EXPLAIN_LIMITS.maxPromptChars) return NextResponse.json({ error: 'That request is too large.' }, { status: 413 })
    const response = await getClient().messages.create({
      model: 'claude-opus-5',
      max_tokens: 400,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: prompt }],
    }, providerCallOptions(signal))

    const textBlock = response.content.find((block): block is Anthropic.TextBlock => block.type === 'text')
    const raw = stripUrls(textBlock?.text.trim() ?? '')
    const result: ExplainMoveResponseBody = depth === 'plain' ? { explanation: raw } : parseStructured(raw)
    return NextResponse.json(verify(result))
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) return providerFailureResponse('timeout')
    if (err instanceof Anthropic.RateLimitError) return providerFailureResponse('rate_limit')
    if (err instanceof Anthropic.AuthenticationError) return providerFailureResponse('auth')
    // One calm, generic message regardless of cause — auth misconfig, rate
    // limit, timeout or any other API error. The client already renders its
    // own fixed copy on any failure (never this JSON body directly — see
    // ExplanationPanel.tsx/play/page.tsx), so the status code is what the
    // client actually branches on; this text is a server-side-log-adjacent
    // fallback for anything reading the raw response.
    return providerFailureResponse('other')
  }
}

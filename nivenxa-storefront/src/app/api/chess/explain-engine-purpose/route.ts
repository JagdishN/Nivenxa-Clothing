import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { buildMoveFacts, describeFacts, factsForPrompt, vetFields, type MoveFacts } from '@/lib/chess/moveFacts'
import { getChessSession } from '@/lib/chess/chessAuth'
import { checkExplainRateLimitStrict } from '@/lib/chess/aiRateLimit'
import { EXPLAIN_LIMITS, guardExplainRequest, providerCallOptions, providerFailureResponse, validateEnginePurposeBody } from '@/lib/chess/explainGuard'
import type { ExplainEnginePurposeRequestBody, ExplainEnginePurposeResponseBody } from '@/lib/chess/types'

// Lazily constructed so a missing ANTHROPIC_API_KEY doesn't crash the route
// module at build/import time — only the first real request fails, with a
// clear error instead of a build-time throw.
let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

const JARGON_RULE =
  'Never use engine jargon such as centipawns, eval, +0.42, positional concession, or theoretical line — describe the move in plain chess language instead.'

function buildPrompt(body: ExplainEnginePurposeRequestBody, facts: MoveFacts | null): string {
  const { fenBefore, move, fenAfter } = body
  const depth = body.depth ?? 'plain'

  const context = facts
    ? factsForPrompt(facts)
    : `Position (FEN) before the move: ${fenBefore}
Move played: ${move}
Position (FEN) after the move: ${fenAfter}`

  if (depth === 'plain') {
    return `${context}

In 1-2 sentences, plainly explain what this move accomplishes — what it develops, threatens, or defends. Do not judge whether it was a good or bad move; this is a purpose explanation, not a quality assessment. Write for a player learning the game. Do not use markdown formatting.`
  }

  // A mover label ("NIVENXA PLAYED") is rendered above this in the UI, so the
  // headline itself shouldn't repeat "Nivenxa played" — it mirrors the
  // player-move headline shape ("{move} — {short phrase}") instead, just
  // with a neutral intent phrase rather than a quality verdict, since these
  // moves are never graded.
  const headlineInstruction = `"headline": "<"${move}" followed by \\" — \\" and a 2-4 word NEUTRAL intent phrase — never a verdict like good/bad/strong/weak, e.g. \\"${move} — Central expansion\\" or \\"${move} — Develops the knight\\">"`

  if (depth === 'rich') {
    return `${context}

Write a short, scannable note explaining what Nivenxa Engine's move accomplishes — never judge it as good or bad, only its intent (what it develops, threatens, or defends), framed so a beginner understands why it's worth knowing. ${JARGON_RULE}
Respond with ONLY a single JSON object, no markdown fences, no other text. The object MUST have exactly these four keys — none are optional:
{
  ${headlineInstruction},
  "body": "<one short sentence on what the move develops, threatens, or defends>",
  "bullets": ["<2-3 short phrases (3-6 words each) on why this is worth knowing/watching>"],
  "remember": "<one short standalone opening/middlegame principle this illustrates, not specific to this exact position>"
}`
  }

  return `${context}

Write a short, scannable note explaining what Nivenxa Engine's move accomplishes — never judge it as good or bad, only its intent (what it develops, threatens, or defends). ${JARGON_RULE}
Respond with ONLY a single JSON object, no markdown fences, no other text. The object MUST have exactly these three keys — never omit "notice", it is not optional:
{
  ${headlineInstruction},
  "body": "<one short sentence on what the move develops, threatens, or defends>",
  "notice": "<required — one short sentence telling the player what to notice or consider in response>"
}`
}

interface ParsedExplanation {
  explanation: string
  headline?: string
  bullets?: string[]
  notice?: string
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
      notice: typeof parsed.notice === 'string' ? parsed.notice : undefined,
      remember: typeof parsed.remember === 'string' ? parsed.remember : undefined,
    }
  } catch {
    return { explanation: raw.trim() }
  }
}

export async function POST(request: NextRequest) {
  // NXP-019 containment (see explainGuard.ts). A guest never reaches the provider: they get the strictly factual sentence built
  // from the verified move facts, which is the same text a failed model answer is already replaced by.
  const guard = await guardExplainRequest(
    request,
    { getSession: getChessSession, configured: () => !!process.env.ANTHROPIC_API_KEY, accountAllowed: checkExplainRateLimitStrict },
    validateEnginePurposeBody,
    (b) => {
      const f = buildMoveFacts({ fenBefore: b.fenBefore, fenAfter: b.fenAfter, san: b.move, ply: b.ply, historySan: b.historySan })
      return f ? NextResponse.json({ explanation: describeFacts(f), source: 'facts' } satisfies ExplainEnginePurposeResponseBody) : NextResponse.json({ error: 'The move does not match the positions given' }, { status: 422 })
    }
  )
  if (guard.kind === 'respond') return guard.response
  const body: ExplainEnginePurposeRequestBody = guard.body
  try {
    return await explainSignedIn(body, request.signal)
  } finally {
    guard.release()
  }
}

async function explainSignedIn(body: ExplainEnginePurposeRequestBody, signal: AbortSignal): Promise<Response> {
  // Verified facts: the move must be legal from fenBefore and land exactly on fenAfter, otherwise nothing is generated for it.
  const facts = buildMoveFacts({ fenBefore: body.fenBefore, fenAfter: body.fenAfter, san: body.move, ply: body.ply, historySan: body.historySan })
  if (!facts) return NextResponse.json({ error: 'The move does not match the positions given' }, { status: 422 })
  const prompt = buildPrompt(body, facts)
  if (prompt.length > EXPLAIN_LIMITS.maxPromptChars) return NextResponse.json({ error: 'That request is too large.' }, { status: 413 })

  try {
    const response = await getClient().messages.create({
      model: 'claude-opus-5',
      max_tokens: 300,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: prompt }],
    }, providerCallOptions(signal))

    const textBlock = response.content.find((block): block is Anthropic.TextBlock => block.type === 'text')
    const raw = textBlock?.text.trim() ?? ''
    const depth = body.depth ?? 'plain'
    const result: ExplainEnginePurposeResponseBody = depth === 'plain' ? { explanation: raw } : parseStructured(raw)
    // Checked against the verified facts before it leaves the server; a text that fails is replaced by a plain factual sentence.
    const v = vetFields([result.headline, result.explanation, ...(result.bullets ?? []), result.notice], facts)
    return NextResponse.json(v.ok ? { ...result, source: 'model' } : ({ explanation: describeFacts(facts), source: 'facts' } satisfies ExplainEnginePurposeResponseBody))
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) return providerFailureResponse('timeout')
    if (err instanceof Anthropic.RateLimitError) return providerFailureResponse('rate_limit')
    if (err instanceof Anthropic.AuthenticationError) return providerFailureResponse('auth')
    // The provider's own message text is never sent to the browser.
    return providerFailureResponse('other')
  }
}

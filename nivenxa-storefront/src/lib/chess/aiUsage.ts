import Anthropic from '@anthropic-ai/sdk'
import { getSupabaseAdmin } from './supabase'
import { AI_LIMITS, type AiRoute } from './aiRequestRules'

// Usage control for the signed-in-only AI routes. All counting happens in ONE database call (chess_ai_begin), which takes a
// per-account advisory lock, so two parallel requests cannot both slip under a limit. Unlike the older explain-move limiter
// (aiRateLimit.ts, which deliberately fails open), this one FAILS CLOSED: if the usage store cannot be reached, no request is
// sent to the AI provider.

export type BeginDenied = 'minute_limit' | 'hourly_limit' | 'daily_limit' | 'concurrent' | 'duplicate' | 'invalid' | 'unavailable'
export type BeginResult = { ok: true; requestId: string } | { ok: false; reason: BeginDenied; retryAfterSeconds: number }
export type FinishStatus = 'ok' | 'error' | 'timeout'
export interface Usage {
  inputTokens: number | null
  outputTokens: number | null
}

export async function beginAiRequest(userId: string, route: AiRoute, inputHash: string, inputBytes: number): Promise<BeginResult> {
  const cfg = AI_LIMITS[route]
  try {
    const { data, error } = await getSupabaseAdmin().rpc('chess_ai_begin', {
      p_user_id: userId,
      p_route: route,
      p_input_hash: inputHash,
      p_input_bytes: inputBytes,
      p_minute_limit: cfg.perMinute,
      p_hour_limit: cfg.hourly,
      p_day_limit: cfg.daily,
      p_max_concurrent: AI_LIMITS.maxConcurrentPerUser,
      p_lease_seconds: AI_LIMITS.leaseSeconds,
      p_dup_seconds: AI_LIMITS.duplicateWindowSeconds,
    })
    if (error) {
      console.error('beginAiRequest: rpc failed —', error.code, error.message)
      return { ok: false, reason: 'unavailable', retryAfterSeconds: 30 }
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row || typeof row.allowed !== 'boolean') return { ok: false, reason: 'unavailable', retryAfterSeconds: 30 }
    if (row.allowed && typeof row.request_id === 'string') return { ok: true, requestId: row.request_id }
    const reason = (['minute_limit', 'hourly_limit', 'daily_limit', 'concurrent', 'duplicate', 'invalid'] as const).find((r) => r === row.reason) ?? 'unavailable'
    return { ok: false, reason, retryAfterSeconds: Math.max(1, Number(row.retry_after) || 30) }
  } catch (err) {
    console.error('beginAiRequest: unexpected failure —', err instanceof Error ? err.message : 'unknown')
    return { ok: false, reason: 'unavailable', retryAfterSeconds: 30 }
  }
}

/** Never throws: a failure to record usage must not turn a finished request into an error for the player. */
export async function finishAiRequest(requestId: string, status: FinishStatus, usage: Usage): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin().rpc('chess_ai_finish', {
      p_request_id: requestId,
      p_status: status,
      p_input_tokens: usage.inputTokens,
      p_output_tokens: usage.outputTokens,
    })
    if (error) console.error('finishAiRequest: rpc failed —', error.code, error.message)
  } catch (err) {
    console.error('finishAiRequest: unexpected failure —', err instanceof Error ? err.message : 'unknown')
  }
}

// ── provider access ─────────────────────────────────────────────────────────
export type ModelErrorKind = 'auth' | 'rate_limit' | 'timeout' | 'api' | 'other'
export class ModelError extends Error {
  constructor(public kind: ModelErrorKind) {
    super(kind)
  }
}

export type ModelContent = { type: 'text'; text: string } | { type: 'image'; mediaType: string; base64: string } | { type: 'pdf'; base64: string }
export interface ModelCall {
  model: 'claude-opus-5' | 'claude-sonnet-5'
  maxTokens: number
  timeoutMs: number
  content: ModelContent[]
}
export interface ModelResult extends Usage {
  text: string
}

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) client = new Anthropic()
  return client
}

export function aiConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY
}

/** The only place the two restricted routes reach the provider: bounded output, bounded time, no automatic retries (a retry would be a second billed call). */
export async function callModel(call: ModelCall, signal?: AbortSignal): Promise<ModelResult> {
  try {
    const content: Anthropic.ContentBlockParam[] = call.content.map((c) =>
      c.type === 'text'
        ? { type: 'text', text: c.text }
        : c.type === 'pdf'
          ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: c.base64 } }
          : { type: 'image', source: { type: 'base64', media_type: c.mediaType as 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp', data: c.base64 } }
    )
    const response = await getClient().messages.create(
      { model: call.model, max_tokens: call.maxTokens, thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, messages: [{ role: 'user', content }] },
      { timeout: call.timeoutMs, maxRetries: 0, signal }
    )
    const block = response.content.find((b): b is Anthropic.TextBlock => b.type === 'text')
    return { text: block?.text.trim() ?? '', inputTokens: response.usage?.input_tokens ?? null, outputTokens: response.usage?.output_tokens ?? null }
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) throw new ModelError('timeout')
    if (err instanceof Anthropic.AuthenticationError) throw new ModelError('auth')
    if (err instanceof Anthropic.RateLimitError) throw new ModelError('rate_limit')
    if (err instanceof Anthropic.APIError) throw new ModelError('api')
    throw new ModelError('other')
  }
}

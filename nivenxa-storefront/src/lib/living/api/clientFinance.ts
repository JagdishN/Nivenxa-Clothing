// Browser helper for the versioned finance API (cookie session; the server and database decide what is allowed). One idempotency key per user intent: reuse it on retry.
import type { ApiResponse } from '@nivenxa/contracts'
export const newIdempotencyKey = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`)
export async function callFinance<T>(path: string, body: unknown, idempotencyKey?: string): Promise<{ ok: true; data: T } | { ok: false; message: string; field?: string }> {
  try {
    const res = await fetch(`/api/v1/living/finance/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, body: JSON.stringify(body ?? {}) })
    const json = (await res.json()) as ApiResponse<T>
    if ('error' in json && json.error) return { ok: false, message: json.error.message, field: (json.error.details as { field?: string } | undefined)?.field }
    return { ok: true, data: (json as { data: T }).data }
  } catch {
    return { ok: false, message: 'We could not reach the server. Check your connection and try again.' }
  }
}

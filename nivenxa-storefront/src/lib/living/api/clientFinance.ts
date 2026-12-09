// Browser helper for the versioned finance API (cookie session; the server and database decide what is allowed). One idempotency key per user intent: reuse it on retry.
import type { ApiResponse } from '@nivenxa/contracts'
export const newIdempotencyKey = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`)
export type FinanceResult<T> = { ok: true; data: T } | { ok: false; message: string; field?: string; reason?: string; explanation?: string }
export async function callFinance<T>(path: string, body: unknown, idempotencyKey?: string): Promise<FinanceResult<T>> {
  try {
    const res = await fetch(`/api/v1/living/finance/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }, body: JSON.stringify(body ?? {}) })
    const json = (await res.json()) as ApiResponse<T>
    if ('error' in json && json.error) return { ok: false, message: json.error.message, field: (json.error.details as { field?: string } | undefined)?.field, reason: json.error.reason, explanation: (json.error.details as { explanation?: string } | undefined)?.explanation }
    return { ok: true, data: (json as { data: T }).data }
  } catch {
    return { ok: false, message: 'We could not reach the server. Check your connection and try again.' }
  }
}

/** GET a read view (managers and residents see only what the database lets them see). */
export async function readFinance<T>(path: string): Promise<FinanceResult<T>> {
  try {
    const res = await fetch(`/api/v1/living/finance/${path}`, { method: 'GET', credentials: 'same-origin' })
    const json = (await res.json()) as ApiResponse<T>
    if ('error' in json && json.error) return { ok: false, message: json.error.message, reason: json.error.reason }
    return { ok: true, data: (json as { data: T }).data }
  } catch { return { ok: false, message: 'We could not reach the server. Check your connection and try again.' } }
}
/** Upload one document (multipart). The server decides the type from the file's own bytes. */
export async function uploadFinanceFile<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<FinanceResult<T>> {
  try {
    const form = new FormData(); form.append('file', file); for (const [k, v] of Object.entries(fields)) form.append(k, v)
    const res = await fetch(`/api/v1/living/finance/${path}`, { method: 'POST', body: form, credentials: 'same-origin' })
    const json = (await res.json()) as ApiResponse<T>
    if ('error' in json && json.error) return { ok: false, message: json.error.message, field: (json.error.details as { field?: string } | undefined)?.field, reason: json.error.reason, explanation: (json.error.details as { explanation?: string } | undefined)?.explanation }
    return { ok: true, data: (json as { data: T }).data }
  } catch { return { ok: false, message: 'We could not reach the server. Check your connection and try again.' } }
}

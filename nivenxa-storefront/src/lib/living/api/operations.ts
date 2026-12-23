import type { SupabaseClient } from '@supabase/supabase-js'
import { OPERATIONS, isIdempotencyKey, isOperation, isUuid, validateOperation } from '@nivenxa/validation'
import { mapDbError, type HandlerResult } from './finance'

// Water and maintenance operations. One database function per operation; the registry (packages/validation/src/ops.ts) says which, validates the request and maps fields to parameters. This layer
// computes nothing: the database calculates, refuses incomplete inputs and enforces who may act. It calls through the CALLER'S client, never a privileged one.
const bad = (field: string, message: string): HandlerResult<never> => ({ ok: false, error: { code: 'validation_failed', reason: 'invalid_request', message, details: { field } } })

/** scopeId is the apartment id or the period id, depending on the operation's scope. Operations whose function takes no scope id (readings, meter replacement) are authorised by the database from the record they name. */
export async function runOperation(supabase: SupabaseClient, scope: 'apartment' | 'period', scopeId: string, name: string, body: unknown, idempotencyKey: string | null): Promise<HandlerResult<unknown>> {
  if (!isOperation(name) || OPERATIONS[name].scope !== scope) return { ok: false, error: { code: 'not_found', reason: 'not_found', message: 'Unknown operation.' } }
  if (!isUuid(scopeId)) return bad(scope === 'apartment' ? 'apartmentId' : 'periodId', 'A valid id is required.')
  const op = OPERATIONS[name]
  const v = validateOperation(name, body)
  if (!v.ok) return bad(v.field, v.message)
  if (op.keyParam && !isIdempotencyKey(idempotencyKey)) return bad('Idempotency-Key', 'An Idempotency-Key header of 8 to 120 characters is required.')
  const args: Record<string, unknown> = { ...v.value }
  if (op.scopeParam) args[op.scopeParam] = scopeId
  if (op.keyParam) args[op.keyParam] = idempotencyKey
  // optional fields are passed as null (every optional database parameter defaults to null or false), so functions without defaults for them still resolve
  const { data, error } = await supabase.rpc(op.fn, args)
  if (error) return { ok: false, error: mapDbError(error) }
  return { ok: true, value: data ?? { ok: true } }
}

export type ReadinessKind = 'water' | 'maintenance'
export async function readiness(supabase: SupabaseClient, kind: ReadinessKind, apartmentId: string, month: string | null): Promise<HandlerResult<unknown>> {
  if (!isUuid(apartmentId)) return bad('apartmentId', 'A valid apartment id is required.')
  if (!month || !/^\d{4}-\d{2}-01$/.test(month)) return bad('month', 'A month (YYYY-MM-01) is required.')
  const { data, error } = await supabase.rpc(kind === 'water' ? 'biz_water_readiness' : 'biz_maintenance_readiness', { p_apartment: apartmentId, p_month: month })
  if (error) return { ok: false, error: mapDbError(error) }
  return { ok: true, value: data }
}

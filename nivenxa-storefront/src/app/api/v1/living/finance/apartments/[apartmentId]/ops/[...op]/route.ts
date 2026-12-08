import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { runOperation } from '@/lib/living/api/operations'

// POST /api/v1/living/finance/apartments/{apartmentId}/ops/{water|maintenance}/{operation}: one database function per operation (see packages/validation/src/ops.ts).
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string; op: string[] }> }) {
  const { apartmentId, op } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  let body: unknown = {}
  try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The body must be JSON.' }) }
  const r = await runOperation(auth.identity.supabase, 'apartment', apartmentId, op.join('/'), body, request.headers.get('Idempotency-Key'))
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { runOperation } from '@/lib/living/api/operations'

// POST /api/v1/living/finance/periods/{periodId}/ops/period/{prepare-water|calculate|set-status|set-charge|set-consumption|adjust}. Publication keeps its own route (.../publish).
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ periodId: string; op: string[] }> }) {
  const { periodId, op } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  let body: unknown = {}
  try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The body must be JSON.' }) }
  const r = await runOperation(auth.identity.supabase, 'period', periodId, op.join('/'), body, request.headers.get('Idempotency-Key'))
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

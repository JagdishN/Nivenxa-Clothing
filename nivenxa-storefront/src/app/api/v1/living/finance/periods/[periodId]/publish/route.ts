import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { publishPeriod } from '@/lib/living/api/finance'

// POST /api/v1/living/finance/periods/{periodId}/publish with an Idempotency-Key header: atomic, idempotent publication of a calculated maintenance period.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ periodId: string }> }) {
  const { periodId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const r = await publishPeriod(auth.identity.supabase, periodId, request.headers.get('idempotency-key'))
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

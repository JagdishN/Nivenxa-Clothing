import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { createExpense } from '@/lib/living/api/finance'

// POST /api/v1/living/finance/apartments/{apartmentId}/expenses: creates a DRAFT expense (no ledger entry). Cookie writes need a same-origin request (checked by authentication); bearer is exempt.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string }> }) {
  const { apartmentId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  let body: unknown = null
  try { body = await request.json() } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'A JSON body is required.' }) }
  const r = await createExpense(auth.identity.supabase, apartmentId, body)
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { readiness } from '@/lib/living/api/operations'

// GET /api/v1/living/finance/apartments/{apartmentId}/readiness/{water|maintenance}?month=YYYY-MM-01 : every missing input with a code the screen links to; computed by the database, never by the client.
export const dynamic = 'force-dynamic'
export async function GET(request: Request, ctx: { params: Promise<{ apartmentId: string; kind: string }> }) {
  const { apartmentId, kind } = await ctx.params
  if (kind !== 'water' && kind !== 'maintenance') return apiError({ code: 'not_found', reason: 'not_found', message: 'Unknown readiness check.' })
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const r = await readiness(auth.identity.supabase, kind, apartmentId, new URL(request.url).searchParams.get('month'))
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

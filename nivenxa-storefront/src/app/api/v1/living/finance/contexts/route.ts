import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { readView } from '@/lib/living/api/finance'

// GET /api/v1/living/finance/contexts: the caller's apartments, roles and flats (context switching). Read through the caller's own client.
export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const r = await readView(auth.identity.supabase, 'contexts', null)
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

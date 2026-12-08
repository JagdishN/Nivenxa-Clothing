import { apiError, apiOk, authenticateLiving, loadFlatAccess, getFlatPaymentsApi } from '@/lib/living/api/context'

// GET /api/v1/living/flats/{flatId}/payments (contract: packages/contracts/src/living/ledger.ts). The flat id is only a lookup key: access is decided from the caller's own memberships.
export const dynamic = 'force-dynamic'
export async function GET(request: Request, { params }: { params: Promise<{ flatId: string }> }) {
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const { flatId } = await params
  const access = await loadFlatAccess(auth.identity, flatId)
  if (!access.ok) return apiError(access.error)
  return apiOk(await getFlatPaymentsApi(access.value))
}

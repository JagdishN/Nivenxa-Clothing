import { apiError, apiOk, authenticateLiving, getMe } from '@/lib/living/api/context'

// GET /api/v1/living/me (contract: packages/contracts/src/living/identity.ts). Identity comes from the verified session or bearer token only.
export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  return apiOk(await getMe(auth.identity))
}

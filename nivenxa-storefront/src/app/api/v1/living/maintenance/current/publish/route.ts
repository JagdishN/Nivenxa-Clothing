import { isUuid } from '@nivenxa/validation'
import type { PublishPeriodResponse } from '@nivenxa/contracts'
import { publishCurrentPeriod } from '@/lib/living/maintenance/publishPeriod'
import { chooseManagementApartment } from '@/lib/living/api/access'
import { apiError, apiJson, authenticateLiving, loadMemberships } from '@/lib/living/api/context'
import { readOne } from '@/lib/living/readOrFail'
import type { Apartment } from '@/lib/living/types'

// Versioned API v1 (contract: packages/contracts/src/living/maintenance.ts). Calls the SAME service as the web server action, as the signed-in user (row-level
// security applies; no service-role client). Callers: the web session cookie, or a mobile bearer token (platform/server/auth.ts).
// Optional ?apartmentId=<uuid> for a user who manages more than one apartment; it is only ever matched against the caller's OWN memberships.
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const { supabase, userId } = auth.identity

  const requested = new URL(request.url).searchParams.get('apartmentId')
  if (requested !== null && !isUuid(requested)) return apiError({ code: 'validation_failed', reason: 'invalid_apartment_id', message: 'The apartment id is not valid.' })
  const chosen = chooseManagementApartment(userId, await loadMemberships(supabase, userId), requested)
  if (!chosen.ok) return apiError(chosen.error)

  const apartment = readOne(await supabase.from('living_apartments').select('*').eq('id', chosen.value.apartment_id).maybeSingle<Apartment>(), 'the apartment')
  if (!apartment) return apiError({ code: 'not_found', reason: 'apartment_not_found', message: 'That apartment was not found.' })

  const result = await publishCurrentPeriod({ supabase, apartment, userId })
  return result.ok ? apiJson<PublishPeriodResponse>(200, { data: result.value }) : apiError(result.error)
}

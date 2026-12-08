import { getLivingMembership } from '@/lib/living/auth'
import { publishCurrentPeriod } from '@/lib/living/maintenance/publishPeriod'
import { httpStatusFor, type ApiResponse } from '@/platform/contracts/errors'
import type { PublishPeriodResponse } from '@/platform/contracts/living/maintenance'

// Versioned API v1 (contract: src/platform/contracts/living/maintenance.ts). Calls the SAME service as the web server action, as the signed-in user (row-level
// security applies; no service-role client). The session comes from the cookie today; a bearer token for the mobile apps is a separate, approved step.
export const dynamic = 'force-dynamic'

const json = (status: number, body: ApiResponse<PublishPeriodResponse>) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST() {
  const ctx = await getLivingMembership() // any signed-in member; the role is checked below so the answer can distinguish 401 from 403
  if (!ctx) return json(httpStatusFor('unauthenticated'), { error: { code: 'unauthenticated', message: 'Sign in to continue.' } })
  if (ctx.membership.role !== 'admin' && ctx.membership.role !== 'treasurer') {
    return json(httpStatusFor('forbidden'), { error: { code: 'forbidden', reason: 'forbidden', message: 'Only an administrator or treasurer can publish a billing period.' } })
  }
  const result = await publishCurrentPeriod({ supabase: ctx.supabase, apartment: ctx.apartment, userId: ctx.userId })
  return result.ok ? json(200, { data: result.value }) : json(httpStatusFor(result.error.code), { error: result.error })
}

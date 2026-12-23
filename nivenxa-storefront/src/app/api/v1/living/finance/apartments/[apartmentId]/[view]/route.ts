import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { FINANCE_VIEWS, readView, type FinanceViewName } from '@/lib/living/api/finance'

// GET /api/v1/living/finance/apartments/{apartmentId}/{expenditure|recovery|periods|bills|billItems|advances|reimbursements|waterReadings|waterSources|waterRecovery|paymentHistory|allocationHistory|...}; optional ?period_id=&month=&flat_id=&status=: read-only; the database decides what the caller may see (members, own flat, managers).
export const dynamic = 'force-dynamic'
export async function GET(request: Request, ctx: { params: Promise<{ apartmentId: string; view: string }> }) {
  const { apartmentId, view } = await ctx.params
  if (view === 'contexts' || !(view in FINANCE_VIEWS)) return apiError({ code: 'not_found', reason: 'not_found', message: 'Unknown view.' })
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const filters = Object.fromEntries([...new URL(request.url).searchParams.entries()])
  const r = await readView(auth.identity.supabase, view as FinanceViewName, apartmentId, filters)
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

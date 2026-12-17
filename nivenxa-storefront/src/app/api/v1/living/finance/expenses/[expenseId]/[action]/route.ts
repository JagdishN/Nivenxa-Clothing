import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { expenseAction } from '@/lib/living/api/finance'

// POST /api/v1/living/finance/expenses/{expenseId}/{submit|approve|reject|recognise|void|decide-recovery|pay|schedule-recovery|return|review-duplicate|update}: one database function per action; the database enforces who may do it and in which state.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ expenseId: string; action: string }> }) {
  const { expenseId, action } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  let body: unknown = {}
  try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The body must be JSON.' }) }
  const r = await expenseAction(auth.identity.supabase, expenseId, action, body, request.headers.get('Idempotency-Key'))
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

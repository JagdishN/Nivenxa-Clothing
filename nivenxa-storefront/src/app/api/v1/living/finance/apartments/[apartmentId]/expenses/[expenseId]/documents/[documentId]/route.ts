import { apiError, authenticateLiving } from '@/lib/living/api/context'
import { downloadExpenseDocument } from '@/lib/living/api/documents'

// GET: streams one document to a manager or the expense's creator. Access is decided by the database view and the storage policy, not here. Always a download, never rendered inline, never cached.
export const dynamic = 'force-dynamic'
export async function GET(request: Request, ctx: { params: Promise<{ apartmentId: string; expenseId: string; documentId: string }> }) {
  const { apartmentId, expenseId, documentId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const r = await downloadExpenseDocument(auth.identity.supabase, apartmentId, expenseId, documentId)
  if (!r.ok) return apiError(r.error)
  const name = r.value.name.replace(/[^A-Za-z0-9._-]/g, '_')
  return new Response(r.value.bytes as BodyInit, { headers: { 'Content-Type': r.value.mime, 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" } })
}

import { apiError, authenticateLiving } from '@/lib/living/api/context'
import { buildExport, isExportFormat, isExportKind, regionalFor, renderExport } from '@/lib/living/api/exports'

// GET ?format=xlsx|csv|pdf&flat=&month= (and for report-entries metric, block, category, status): a financial export built from the same database views as the screens, through the CALLER'S client. A resident can export only their own flat's ledger (the view returns nothing
// else); the dashboard and the apartment-wide lists are management only. Nothing is stored; the file is never cached.
export const dynamic = 'force-dynamic'
export async function GET(request: Request, ctx: { params: Promise<{ apartmentId: string; kind: string }> }) {
  const { apartmentId, kind } = await ctx.params
  const url = new URL(request.url)
  const format = url.searchParams.get('format') ?? 'xlsx'
  if (!isExportKind(kind)) return apiError({ code: 'not_found', reason: 'not_found', message: 'Unknown export.' })
  if (!isExportFormat(format)) return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The format must be xlsx, csv or pdf.', details: { field: 'format' } })
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const { supabase } = auth.identity
  const { data: apt } = await supabase.from('living_apartments').select('name').eq('id', apartmentId).maybeSingle<{ name: string }>()
  if (!apt) return apiError({ code: 'not_found', reason: 'not_found', message: 'That apartment was not found.' })
  const doc = await buildExport(supabase, apartmentId, apt.name, kind, { flat: url.searchParams.get('flat'), month: url.searchParams.get('month'), from: url.searchParams.get('from'), to: url.searchParams.get('to'), granularity: url.searchParams.get('granularity'), account: url.searchParams.get('account'), receipt: url.searchParams.get('receipt'), metric: url.searchParams.get('metric'), block: url.searchParams.get('block'), category: url.searchParams.get('category'), status: url.searchParams.get('status') })
  if (!doc.ok) return apiError(doc.error)
  const file = await renderExport(doc.value, format, await regionalFor(supabase, apartmentId))
  const name = file.filename.replace(/[^A-Za-z0-9._-]/g, '_')
  return new Response(file.bytes as BodyInit, { headers: { 'Content-Type': file.contentType, 'Content-Disposition': `attachment; filename="${name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' } })
}

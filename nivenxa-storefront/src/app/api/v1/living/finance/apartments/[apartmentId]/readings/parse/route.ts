import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { runOperation } from '@/lib/living/api/operations'
import { MAX_SHEET_BYTES, parseReadingSheet } from '@/lib/living/api/readingSheet'
import { toApiRows } from '@/lib/living/readingText'
import { getApartmentToday } from '@/lib/living/today'

// POST multipart/form-data with "file" (.xlsx, .csv, .tsv or .txt) and "month" (YYYY-MM-01): reads the readings in the sheet and CHECKS them with the same database validation that typed rows get (unknown or duplicate meters, billing period,
// numbers, dates, estimates, permissions). Nothing is stored or entered: the rows and the check report go back to the browser's review grid, and only the confirmed bulk save writes readings.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string }> }) {
  const { apartmentId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const declared = Number(request.headers.get('content-length') ?? 0)
  const bad = (message: string, field = 'file') => apiError({ code: 'validation_failed', reason: 'invalid_request', message, details: { field } })
  if (declared > MAX_SHEET_BYTES + 64 * 1024) return bad('The file is larger than 2 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return bad('A multipart form with a file is required.') }
  const file = form.get('file'), month = form.get('month')
  if (!(file instanceof File)) return bad('A file is required.')
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month)) return bad('The billing month (YYYY-MM-01) is required.', 'month')
  const parsed = await parseReadingSheet(file.name, new Uint8Array(await file.arrayBuffer()))
  if (!parsed.ok) return bad(parsed.message)
  const { rows, problems } = parsed.value
  let today: string
  try { today = await getApartmentToday(auth.identity.supabase, apartmentId) } catch { return apiError({ code: 'internal', reason: 'date_not_read', message: 'The date of the apartment could not be read. Nothing was changed. Please try again.' }) }
  const api = toApiRows(rows, today)
  if (api.length === 0) return apiOk({ rows, problems: [...problems, 'No row has a closing reading.'], report: null })
  const r = await runOperation(auth.identity.supabase, 'apartment', apartmentId, 'water/bulk-readings', { month, rows: api, commit: false }, null)
  if (!r.ok) return apiError(r.error)       // includes forbidden for anyone who may not enter readings, and a locked or invalid month
  return apiOk({ rows, problems, report: r.value })
}

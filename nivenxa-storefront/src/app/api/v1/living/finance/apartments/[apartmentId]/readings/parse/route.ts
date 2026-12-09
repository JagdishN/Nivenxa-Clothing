import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { MAX_SHEET_BYTES, parseReadingSheet } from '@/lib/living/api/readingSheet'

// POST multipart/form-data with one "file" (.xlsx or .csv): returns the readings found in it for review. Nothing is stored or entered; entering readings goes through the water/bulk-readings operation, which validates every row in the database.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string }> }) {
  await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const declared = Number(request.headers.get('content-length') ?? 0)
  const bad = (message: string) => apiError({ code: 'validation_failed', reason: 'invalid_request', message, details: { field: 'file' } })
  if (declared > MAX_SHEET_BYTES + 64 * 1024) return bad('The file is larger than 2 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return bad('A multipart form with a file is required.') }
  const file = form.get('file')
  if (!(file instanceof File)) return bad('A file is required.')
  const r = await parseReadingSheet(file.name, new Uint8Array(await file.arrayBuffer()))
  return r.ok ? apiOk(r.value) : bad(r.message)
}

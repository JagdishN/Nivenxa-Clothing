import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { MAX_TABLE_BYTES, parseImportSheet } from '@/lib/living/api/tableSheet'
import type { ImportKind } from '@/lib/living/tableImport'

// POST multipart/form-data with "file" (.xlsx, .csv, .tsv) and "kind" (flats | residents | bank): reads the table and returns the rows for the review screen. Nothing is stored here: the rows are staged (and validated again,
// row by row, with plain messages) by the import functions, and only the confirmation writes anything. Signed-in callers only; the staging functions decide who may stage.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string }> }) {
  await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const bad = (message: string, field = 'file') => apiError({ code: 'validation_failed', reason: 'invalid_request', message, details: { field } })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_TABLE_BYTES + 64 * 1024) return bad('The file is larger than 4 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return bad('A multipart form with a file is required.') }
  const file = form.get('file'), kind = form.get('kind')
  if (!(file instanceof File)) return bad('A file is required.')
  if (kind !== 'flats' && kind !== 'residents' && kind !== 'bank') return bad('The kind of file (flats, residents or bank) is required.', 'kind')
  const parsed = await parseImportSheet(kind as ImportKind, file.name, new Uint8Array(await file.arrayBuffer()))
  if (!parsed.ok) return bad(parsed.message)
  return apiOk({ rows: parsed.value.rows, problems: parsed.value.problems, unknownColumns: parsed.value.unknownColumns })
}

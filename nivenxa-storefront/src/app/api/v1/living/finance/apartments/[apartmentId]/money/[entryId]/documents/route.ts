import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { MAX_DOCUMENT_BYTES, uploadMoneyDocument } from '@/lib/living/api/documents'

// POST multipart/form-data with one "file" field: attaches a supporting document (PDF, JPEG or PNG, up to 5 MB) to an income or transfer entry. The file is stored through the caller's own client (storage policies) and registered by the database.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string; entryId: string }> }) {
  const { apartmentId, entryId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_DOCUMENT_BYTES + 64 * 1024) return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The file is larger than 5 MB.', details: { field: 'file', explanationCode: 'file_too_large' } })
  let form: FormData
  try { form = await request.formData() } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'A multipart form with a file is required.', details: { field: 'file' } }) }
  const file = form.get('file')
  if (!(file instanceof File)) return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'A file is required.', details: { field: 'file', explanationCode: 'file_missing' } })
  const r = await uploadMoneyDocument(auth.identity.supabase, apartmentId, entryId, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

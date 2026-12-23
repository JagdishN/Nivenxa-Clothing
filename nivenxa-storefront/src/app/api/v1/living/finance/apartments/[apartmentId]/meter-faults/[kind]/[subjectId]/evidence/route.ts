import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { MAX_PHOTO_BYTES, uploadMeterEvidence } from '@/lib/living/api/readingPhotos'

// POST multipart/form-data with one "file" (JPEG, PNG, WebP or PDF, up to 10 MB): supporting evidence (photographs, invoices) for a meter fault ("fault") or a replacement ("replacement"). The type is decided by the file's own bytes; the database registers it; the private storage policy applies.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string; kind: string; subjectId: string }> }) {
  const { apartmentId, kind, subjectId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const bad = (message: string) => apiError({ code: 'validation_failed', reason: 'invalid_request', message, details: { field: 'file' } })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES + 64 * 1024) return bad('The file is larger than 10 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return bad('A multipart form with a file is required.') }
  const file = form.get('file')
  if (!(file instanceof File)) return bad('A file is required.')
  const r = await uploadMeterEvidence(auth.identity.supabase, apartmentId, kind, subjectId, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

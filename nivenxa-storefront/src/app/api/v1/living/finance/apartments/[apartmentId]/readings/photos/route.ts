import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { MAX_PHOTO_BYTES, uploadReadingPhoto } from '@/lib/living/api/readingPhotos'

// POST multipart/form-data with one "file" (JPEG, PNG or WebP, up to 10 MB) and "month" (YYYY-MM-01): registers the photograph as reading evidence (a duplicate is detected by content) and stores it. It extracts nothing and enters no reading.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string }> }) {
  const { apartmentId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const bad = (message: string, field = 'file') => apiError({ code: 'validation_failed', reason: 'invalid_request', message, details: { field } })
  if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES + 64 * 1024) return bad('The photograph is larger than 10 MB.')
  let form: FormData
  try { form = await request.formData() } catch { return bad('A multipart form with a photograph is required.') }
  const file = form.get('file'), month = form.get('month')
  if (!(file instanceof File)) return bad('A photograph is required.')
  if (typeof month !== 'string') return bad('The billing month (YYYY-MM-01) is required.', 'month')
  const r = await uploadReadingPhoto(auth.identity.supabase, apartmentId, month, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

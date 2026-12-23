import { apiError, apiOk, authenticateLiving } from '@/lib/living/api/context'
import { chooseProvider } from '@/lib/living/api/readingExtraction'
import { extractReadingPhoto } from '@/lib/living/api/readingPhotos'

// POST {retry?: boolean}: extracts ONE photograph into proposed items (never readings). An already extracted photograph is not sent to the provider again; a failed one is retried only with retry=true. Failure of one photograph is recorded and returned, not thrown, so a batch continues.
export const dynamic = 'force-dynamic'
export async function POST(request: Request, ctx: { params: Promise<{ apartmentId: string; photoId: string }> }) {
  const { apartmentId, photoId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  let body: { retry?: unknown } = {}
  try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return apiError({ code: 'validation_failed', reason: 'invalid_request', message: 'The body must be JSON.' }) }
  const provider = chooseProvider()
  if (!provider) return apiError({ code: 'precondition_failed', reason: 'extraction_not_configured', message: 'Photograph extraction is not set up on this server. Enter the readings by hand or upload a spreadsheet.' })
  const r = await extractReadingPhoto(auth.identity.supabase, apartmentId, photoId, provider, body.retry === true)
  return r.ok ? apiOk(r.value) : apiError(r.error)
}

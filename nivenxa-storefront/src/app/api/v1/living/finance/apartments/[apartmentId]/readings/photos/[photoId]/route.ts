import { apiError, authenticateLiving } from '@/lib/living/api/context'
import { downloadReadingPhoto } from '@/lib/living/api/readingPhotos'

// GET: the original photograph, for review, to a manager of the apartment only (database view and storage policy decide). Never cached, never sniffed.
export const dynamic = 'force-dynamic'
export async function GET(request: Request, ctx: { params: Promise<{ apartmentId: string; photoId: string }> }) {
  const { apartmentId, photoId } = await ctx.params
  const auth = await authenticateLiving(request)
  if (!auth.ok) return apiError(auth.error)
  const r = await downloadReadingPhoto(auth.identity.supabase, apartmentId, photoId)
  if (!r.ok) return apiError(r.error)
  const name = r.value.name.replace(/[^A-Za-z0-9._-]/g, '_')
  return new Response(r.value.bytes as BodyInit, { headers: { 'Content-Type': r.value.mime, 'Content-Disposition': `inline; filename="${name}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" } })
}

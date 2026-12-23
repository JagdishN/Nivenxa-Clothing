import { NextResponse } from 'next/server'

// TEST SERVERS ONLY. The Open link of a stored file in the synthetic test mode (the stand-in's createSignedUrl points here): the file, when the real storage policy on the local database
// lets the person of the test cookie read it. Behind the same lock as the stand-in client: the NODE_ENV test comes first and on its own, so a production build replaces it with false and
// keeps only the 404 below (scripts/dev/check-no-synthetic-in-build.cjs looks for this route's own words in the built files); then syntheticUiEnabled(), from the server's own environment.
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== 'production') {
    const { syntheticUiEnabled } = await import('@/lib/living/syntheticUi')
    if (syntheticUiEnabled()) {
      const url = new URL(request.url), bucket = url.searchParams.get('bucket') ?? '', p = url.searchParams.get('path') ?? ''
      const { readSyntheticFile } = await import('@/lib/living/syntheticUiClient')
      const file = bucket && p ? await readSyntheticFile(bucket, p) : null
      if (file) {
        return new NextResponse(new Blob([file.bytes as BlobPart]), {
          headers: { 'content-type': file.type, 'content-disposition': 'inline', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-nivenxa-test-file': 'NX-SYNTHETIC-FILE-ROUTE' },
        })
      }
    }
  }
  return new NextResponse('Not found', { status: 404 })
}

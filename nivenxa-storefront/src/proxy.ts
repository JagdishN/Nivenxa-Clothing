import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { assertNotProductionInDevelopment } from '@/lib/devTargetGuard'
import { syntheticUiEnabled } from '@/lib/living/syntheticUi'
import { FLASH_COOKIE, FLASH_HEADER, flashIsSpent } from '@/lib/living/flashNames'

// Next.js 16 "proxy" (formerly middleware). It must sit at the same level as the `app` folder, so with `src/app` it lives here, in `src/proxy.ts`.
// R54 (16 Dec 2026): it used to be `middleware.ts` at the project root, which this layout never runs, so Living sessions were never refreshed here and the
// one-time flash cookie was never cleared. Behaviour is unchanged otherwise. The proxy runs on the Node.js runtime (Next 16; not configurable).
//
// Scoped to /living only (see `matcher` below): every other route in this project (shop, chess, studio, admin) is untouched. Chess keeps its own session
// cookie and refreshes it in its own route handlers; this proxy only ever reads and writes Living's session cookie (the library's default name).
// Supabase's access token is short-lived; without this, a Living session would silently expire mid-visit instead of refreshing transparently.
// No redirects here: who may see a page is decided by the Living layouts on the server, as before. Nothing about the session is logged.
export async function proxy(request: NextRequest) {
  // The page sees the request with the one-time message in a header of our own (see the end of this function). A header of that name sent from outside is always dropped.
  const forward = () => {
    const headers = new Headers(request.headers), flash = request.cookies.get(FLASH_COOKIE)?.value
    headers.delete(FLASH_HEADER)
    if (flash) headers.set(FLASH_HEADER, encodeURIComponent(flash))   // a message may be in Telugu or Hindi; a header may not
    return NextResponse.next({ request: { headers } })
  }
  let response = forward()

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  // synthetic UI test mode (development only, local database): Living never uses Supabase there, exactly as lib/living/supabaseServer.ts, so there is no
  // Supabase session to refresh and the proxy must not contact any Supabase project (a local .env file may still name another one)
  if (url && key && !syntheticUiEnabled()) {
    assertNotProductionInDevelopment([url])   // the same guard as every other Living server client
    const supabase = createServerClient(url, key, {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value)
          response = forward()
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options)
        },
      },
    })

    // Touching getUser() (not getSession()) is what actually triggers a refresh against Supabase when the access token is stale. A session that cannot be
    // refreshed (expired or revoked) simply yields no user; the layouts then send the visitor to sign in.
    await supabase.auth.getUser()
  }

  // One-time flash message (lib/living/flash.ts): dropped from the browser here, so it can never resurface on a later navigation or a refresh. Next.js applies a cookie
  // changed here to THIS request as well, so the page can no longer read it from the cookie; it gets the message in the header set by forward().
  // After an action Next.js reads the page more than once within milliseconds and may throw the first answer away, so the message stays for those few seconds; <Toast> shows one message once (by its id).
  const spent = request.cookies.get(FLASH_COOKIE)?.value
  if (spent && flashIsSpent(spent, request.headers.get('sec-fetch-dest') === 'document', Date.now())) {
    response.cookies.delete({ name: FLASH_COOKIE, path: '/living' })
  }

  return response
}

export const config = {
  matcher: ['/living/:path*'],
}

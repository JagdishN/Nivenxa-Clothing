import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { assertNotProductionInDevelopment } from '@/lib/devTargetGuard'

// PLATFORM, SERVER-ONLY. The ONE place a cookie-backed, per-user Supabase client is built for Server Components, Route Handlers and Server Actions.
// Every query made through it runs AS THE SIGNED-IN USER with the publishable key, so row-level security and auth.uid() decide what it can see or write.
// It deliberately has no service-role path: privileged work uses getSupabaseAdmin (./supabase.ts), named and reviewed separately.
// Each application passes its own cookie name so sessions stay independent (Chess and Living are two sessions on one account system, not single sign-on),
// and its own "not configured" message. Behaviour is identical to the two functions it replaced (createChessServerClient, createLivingServerClient).
// It imports next/headers, so it must never be imported from a client component (the browser clients are separate files for the same reason).

export interface SessionClientOptions {
  /** Session cookie name. Omit for the library default (Living). */
  cookieName?: string
  /** Shown when the public Supabase variables are missing. */
  notConfiguredMessage: string
}

export async function createSessionServerClient({ cookieName, notConfiguredMessage }: SessionClientOptions) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error(notConfiguredMessage)
  assertNotProductionInDevelopment([url])
  const cookieStore = await cookies()

  return createServerClient(url, key, {
    ...(cookieName ? { cookieOptions: { name: cookieName } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet: { name: string; value: string; options?: Parameters<typeof cookieStore.set>[2] }[]) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options ?? {})
        } catch {
          // Called from a Server Component during render, where cookies can't be written; the session is refreshed on the next request instead
          // (Living: middleware.ts; Chess: the next route handler or action).
        }
      },
    },
  })
}

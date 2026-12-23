import { createSessionServerClient } from '@/platform/server/sessionClient'

// ─────────────────────────────────────────────────────────────────────────
// Distinct from lib/chess/supabase.ts (the secret-key admin client used for
// analysis_games/analysis_practice_positions reads/writes, which run as a
// privileged service call, not as a specific user). This file is for real
// user sessions — Nivenxa Chess accounts — needed only for "My Nivenxa
// Games" (an account has to exist before a list of "games I've played" can
// mean anything). It reuses the SAME Supabase project as Living
// (NEXT_PUBLIC_SUPABASE_URL/PUBLISHABLE_KEY) — same auth.users table, so the
// same email resolves to the same underlying account on either surface —
// but `cookieOptions.name` below gives Chess its own session cookie,
// distinct from Living's default one. Logging into Living does NOT log you
// into Chess, and vice versa: two independent sessions sharing one account
// system, not single sign-on. (Before this, both clients used @supabase/ssr's
// default cookie name — same name, same domain — which made them
// indistinguishable to the browser and produced accidental SSO.)
//
// Split from chessSupabaseBrowser.ts for the same reason living/supabaseServer.ts
// is split from living/supabaseBrowser.ts: this imports next/headers, which
// must never end up in a client bundle.
// ─────────────────────────────────────────────────────────────────────────

const CHESS_COOKIE_NAME = 'sb-chess-auth'

/** Server Components, Route Handlers, Server Actions — reads/sets the session cookie. Built by the platform session client, so RLS applies as the signed-in user. */
export async function createChessServerClient() {
  return createSessionServerClient({
    cookieName: CHESS_COOKIE_NAME,
    notConfiguredMessage: 'Nivenxa accounts are not configured — missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.',
  })
}

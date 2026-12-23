import { createSessionServerClient } from '@/platform/server/sessionClient'
import { syntheticUiEnabled } from './syntheticUi'

// ─────────────────────────────────────────────────────────────────────────
// Distinct from lib/chess/supabase.ts on purpose: chess has no real user
// sessions (RLS is off there, everything reads through the publishable key
// as an anonymous caller). Living has real per-user, per-apartment sessions
// — every client here is cookie-aware and every query runs *as the signed-in
// user*, so living_schema.sql's RLS policies are what actually decide what
// a call can see or write. There is deliberately no service-role client in
// this file: every Phase 1 operation that needs to act across users (create
// apartment + first admin membership, approve a flat claim, resolve a
// dispute) goes through one of the security-definer RPCs in the schema
// instead, scoped by that function's own auth.uid() check rather than a
// blanket RLS bypass.
//
// Split from supabaseBrowser.ts on purpose: this file imports next/headers,
// which Next.js refuses to let anywhere near a client bundle — even just
// re-exporting it alongside a browser-safe function from the same module is
// enough to pull it in. Keeping them apart is what makes that impossible.
// ─────────────────────────────────────────────────────────────────────────

/** Server Components, Route Handlers, Server Actions — reads/sets the session cookie. Built by the platform session client, so RLS applies as the signed-in user. */
export async function createLivingServerClient() {
  // DEVELOPMENT-ONLY synthetic UI testing mode (lib/living/syntheticUi.ts): off unless NODE_ENV is development/test AND explicitly enabled AND the database is local. Never active in production builds.
  // The NODE_ENV test comes first and on its own: a production build replaces it with false, so the import below is dropped from that build and syntheticUiClient.ts is not in it
  // at all (scripts/dev/check-no-synthetic-in-build.cjs looks for it in the built files; tests/unit/living-synthetic-client-guard.test.ts keeps this shape).
  if (process.env.NODE_ENV !== 'production') {
    if (syntheticUiEnabled()) return (await import('./syntheticUiClient')).createSyntheticClient()
  }
  return createSessionServerClient({
    notConfiguredMessage:
      'Nivenxa Living is not configured — missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Copy .env.local.example to .env.local and fill in your project credentials.',
  })
}

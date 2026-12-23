import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ApiError } from '@nivenxa/contracts'
import { bearerTokenFrom } from '@nivenxa/validation'
import { assertNotProductionInDevelopment } from '@/lib/devTargetGuard'

// PLATFORM, SERVER-ONLY. One way to identify the caller of an API route, for both clients:
//   * the web app sends its session COOKIE;
//   * the mobile apps send an ACCESS TOKEN in "Authorization: Bearer <jwt>".
// Either way the identity is VERIFIED BY SUPABASE AUTH on the server (auth.getUser), never read from the client's claims, and the Supabase client handed back
// runs AS THAT USER with the publishable key, so row-level security decides what it can read or write. There is deliberately no service-role path here.
// Token refresh is the client's job (it holds the refresh token): an expired access token answers 401 with reason "token_expired" and the client refreshes and retries.
// If an Authorization header is present it is used ALONE: a bad token is never quietly replaced by a cookie.

export interface VerifiedIdentity {
  userId: string
  email: string | null
  via: 'bearer' | 'cookie'
  /** Runs as this user (RLS applies). */
  supabase: SupabaseClient
}
export type AuthResult = { ok: true; identity: VerifiedIdentity } | { ok: false; error: ApiError }

export interface AuthDeps {
  /** The application's cookie-backed session client (for example createLivingServerClient). */
  cookieClient: () => Promise<SupabaseClient>
  /** Builds the per-request user-scoped client for a token. Defaults to the platform implementation. */
  bearerClient?: (token: string) => SupabaseClient
}

const unauthenticated = (reason: string, message: string): AuthResult => ({ ok: false, error: { code: 'unauthenticated', reason, message } })
const JWT_SHAPE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

/** A client that sends the caller's token on every request, so Postgres evaluates RLS as that user. Nothing is persisted or refreshed server-side. */
export function createBearerClient(token: string): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('Supabase is not configured.')
  assertNotProductionInDevelopment([url])
  return createClient(url, key, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
}

interface AuthErrorLike { status?: number; code?: string; message?: string; name?: string }
// Supabase Auth's stable error CODES decide the answer wherever one exists. "bad_jwt" is the one code that covers both a bad signature and an expired token, so only for that code is the
// message consulted to tell "expired" (the client should refresh) from "invalid" (the client must sign in again). Unknown codes fail closed as token_invalid, never as expired.
const EXPIRED_CODES = new Set(['session_expired', 'token_expired', 'jwt_expired'])
const REVOKED_OR_INVALID_CODES = new Set(['session_not_found', 'user_not_found', 'refresh_token_not_found', 'refresh_token_already_used', 'user_banned', 'validation_failed', 'no_authorization', 'not_admin'])
/** Pure: turns a Supabase Auth error into the stable API error. Upstream outages are 500s, never "please sign in again". */
export function mapAuthError(err: AuthErrorLike | null | undefined): ApiError {
  const status = err?.status
  if (!err || status === undefined || status >= 500 || err.name === 'AuthRetryableFetchError') {
    return { code: 'internal', reason: 'auth_unavailable', message: 'Sign-in could not be checked right now. Please try again.' }
  }
  const code = String(err.code ?? '').toLowerCase()
  const expired = EXPIRED_CODES.has(code) || (code === 'bad_jwt' && /expired/i.test(err.message ?? ''))
  if (expired && !REVOKED_OR_INVALID_CODES.has(code)) return { code: 'unauthenticated', reason: 'token_expired', message: 'Your session has expired. Please sign in again.' }
  return { code: 'unauthenticated', reason: 'token_invalid', message: 'Your sign-in is no longer valid. Please sign in again.' }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
/**
 * CSRF protection for COOKIE-authenticated writes. A browser attaches the session cookie to cross-site requests, so a state-changing request is accepted only if it provably
 * comes from this site: Sec-Fetch-Site same-origin, or an Origin whose host equals the host the request was sent to. A cookie write with neither header is refused
 * (browsers always send one). Bearer-token requests are exempt: a token is never attached automatically by a browser.
 */
export function checkCookieWriteOrigin(request: Request): ApiError | null {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return null
  const site = request.headers.get('sec-fetch-site')
  const origin = request.headers.get('origin')
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host).split(',')[0].trim().toLowerCase()
  if (site !== null && site !== 'same-origin') return { code: 'forbidden', reason: 'cross_origin', message: 'This request did not come from this site.' }
  if (origin !== null) {
    let originHost = ''
    try { originHost = new URL(origin).host.toLowerCase() } catch { /* fall through: malformed origin is refused */ }
    if (originHost !== host) return { code: 'forbidden', reason: 'cross_origin', message: 'This request did not come from this site.' }
    return null
  }
  if (site === 'same-origin') return null
  return { code: 'forbidden', reason: 'origin_required', message: 'This request must state where it came from.' }
}

export async function authenticateRequest(request: Request, deps: AuthDeps): Promise<AuthResult> {
  const header = request.headers.get('authorization')
  if (header !== null) {
    const token = bearerTokenFrom(header)
    if (!token || token.length > 4096 || !JWT_SHAPE.test(token)) return unauthenticated('malformed_authorization', 'The Authorization header is not a valid bearer token.')
    const supabase = (deps.bearerClient ?? createBearerClient)(token)
    const { data, error } = await supabase.auth.getUser(token)
    if (error || !data.user) return { ok: false, error: mapAuthError(error ?? { status: 401, code: 'bad_jwt', message: 'invalid' }) }
    return { ok: true, identity: { userId: data.user.id, email: data.user.email ?? null, via: 'bearer', supabase } }
  }
  const crossSite = checkCookieWriteOrigin(request)
  if (crossSite) return { ok: false, error: crossSite }   // checked BEFORE any cookie is read
  const supabase = await deps.cookieClient()
  const { data, error } = await supabase.auth.getUser()
  if (error && (error.status === undefined || error.status >= 500)) return { ok: false, error: mapAuthError(error) }
  if (!data?.user) return unauthenticated('missing_credentials', 'Sign in to continue.')
  return { ok: true, identity: { userId: data.user.id, email: data.user.email ?? null, via: 'cookie', supabase } }
}

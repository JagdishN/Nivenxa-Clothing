import { headers, cookies } from 'next/headers'
import { FLASH_COOKIE, FLASH_HEADER } from './flashNames'

// Belt-and-suspenders only — src/proxy.ts is what actually clears this
// (a Server Component render can't write cookies, so the layout that
// reads it can't clear it itself). This cap just bounds how long a flash
// could theoretically resurface if the proxy somehow didn't run.
const FLASH_MAX_AGE_SECONDS = 15

export type FlashKind = 'notice' | 'warning' | 'error'

export interface LivingFlashMessage {
  kind: FlashKind
  message: string
  /** Tells one message from the next: the browser may still hold the cookie when the person opens another page within its 15 seconds. */
  id?: string
  /** When it was set (ms): src/proxy.ts lets it go a moment later, not at the first request. */
  at?: number
}

/**
 * A one-time message carried across a Server Action's redirect() — the only
 * channel a plain <form action={serverAction}> has to say "here's what
 * happened" — via a short-lived cookie instead of a ?notice=/?error= query
 * param, so it never appears in the URL bar. Call this, then redirect() to
 * a clean path. living/layout.tsx reads it once (readLivingFlash) and hands
 * it to <Toast>; src/proxy.ts strips the cookie from the very next response
 * so it can't resurface on a later navigation or refresh.
 */
export async function setLivingFlash(kind: FlashKind, message: string) {
  const store = await cookies()
  store.set(FLASH_COOKIE, JSON.stringify({ kind, message, id: crypto.randomUUID(), at: Date.now() }), {
    path: '/living',
    maxAge: FLASH_MAX_AGE_SECONDS,
    httpOnly: true,
    sameSite: 'lax',
  })
}

export async function setLivingNotice(message: string) {
  await setLivingFlash('notice', message)
}

export async function setLivingWarning(message: string) {
  await setLivingFlash('warning', message)
}

export async function setLivingError(message: string) {
  await setLivingFlash('error', message)
}

/** Read-only — safe to call from a Server Component render. src/proxy.ts clears the cookie and hands its content over in a request header. */
export async function readLivingFlash(): Promise<LivingFlashMessage | null> {
  const handed = (await headers()).get(FLASH_HEADER)
  try {
    const raw = handed ? decodeURIComponent(handed) : (await cookies()).get(FLASH_COOKIE)?.value
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && (parsed.kind === 'notice' || parsed.kind === 'warning' || parsed.kind === 'error') && typeof parsed.message === 'string') {
      return parsed as LivingFlashMessage
    }
  } catch {
    // Malformed/tampered value — treat as no message rather than throwing.
  }
  return null
}

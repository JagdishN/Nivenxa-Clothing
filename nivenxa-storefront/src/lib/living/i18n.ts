import { cookies } from 'next/headers'
import { LANG_COOKIE, type Lang } from './i18n-shared'

// Server side: the reader's language from their cookie. Everything else lives in i18n-shared.ts (also used by the client language picker).
export * from './i18n-shared'
export async function getLang(): Promise<Lang> {
  const v = (await cookies()).get(LANG_COOKIE)?.value
  return v === 'te' || v === 'hi' ? v : 'en'
}

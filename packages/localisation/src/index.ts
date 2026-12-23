// Localisation resources and a tiny translator. English is the source language; Telugu and Hindi must define every key (enforced by the type and by tests).
// Missing or empty strings fall back to English, never to a raw key. Numbers, dates and currency are formatted by @nivenxa/formatting, not here.
import { en, type MessageKey } from './en'
import { te } from './te'
import { hi } from './hi'

export type { MessageKey }
export const LOCALES = ['en', 'te', 'hi'] as const
export type Locale = (typeof LOCALES)[number]
export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', te: 'తెలుగు', hi: 'हिन्दी' }
/** BCP 47 tag used with Intl for number and date formatting. */
export const INTL_LOCALE: Record<Locale, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }
const RESOURCES: Record<Locale, Record<MessageKey, string>> = { en, te, hi }
export const messages = RESOURCES

export function isLocale(v: unknown): v is Locale { return typeof v === 'string' && (LOCALES as readonly string[]).includes(v) }
/** Picks a supported locale from a device language tag such as "te-IN"; defaults to English. */
export function resolveLocale(tag: string | null | undefined): Locale {
  const base = (tag ?? '').toLowerCase().split(/[-_]/)[0]
  return isLocale(base) ? base : 'en'
}
export function createTranslator(locale: Locale) {
  return (key: MessageKey): string => RESOURCES[locale]?.[key] || en[key]
}
export type Translator = ReturnType<typeof createTranslator>

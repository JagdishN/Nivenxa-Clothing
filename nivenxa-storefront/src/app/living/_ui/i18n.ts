// Translation helper for the redesigned Living screens. Each area keeps its words in one dictionary under ./text (English, Telugu, Hindi side by side);
// tests/unit/living-text.test.ts checks every entry exists in all three languages with the same {placeholders}. Native-speaker review is still required before release.
import type { Lang } from '@/lib/living/i18n-shared'

export type Dict = Record<string, Record<Lang, string>>
export const fill = (s: string, vars: Record<string, string | number> = {}) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m))
/** t('key', { n: 3 }) in the reader's language. */
export function translator<D extends Dict>(dict: D, lang: Lang) {
  return (key: keyof D & string, vars?: Record<string, string | number>) => fill(dict[key][lang], vars)
}
export type T<D extends Dict> = ReturnType<typeof translator<D>>
/** Locale for numbers and dates (Intl knows Telugu and Hindi month names). */
export const LOCALE: Record<Lang, string> = { en: 'en-IN', te: 'te-IN', hi: 'hi-IN' }

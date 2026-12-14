'use client'
import { createContext, useContext, type ReactNode } from 'react'
import type { Lang } from '@/lib/living/i18n-shared'
import { translator, type Dict } from './i18n'

// The reader's language for client components (forms, buttons, dialogs). The dashboard layout reads the language cookie once on the server and provides it here,
// so a client component never reads the cookie itself and server and client always agree.
const LangContext = createContext<Lang>('en')
export function LangProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>
}
export const useLang = () => useContext(LangContext)
/** t('key') in the reader's language, for a client component. */
export function useT<D extends Dict>(dict: D) {
  return translator(dict, useContext(LangContext))
}

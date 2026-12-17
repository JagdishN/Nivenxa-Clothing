'use client'
import { useEffect } from 'react'
import type { Lang } from '@/lib/living/i18n-shared'

/**
 * PG-D5: the page's own language declaration (<html lang>) for Living. The root layout is shared with the rest of the site and stays 'en'; Living sets
 * the document language here from the reader's language cookie (read on the server and passed in), so a screen reader uses the Telugu or Hindi voice.
 * The Living wrapper also carries lang= from the first byte (see living/layout.tsx), so nothing is read in the wrong voice before this runs.
 * Leaving Living puts the declaration back the way it was.
 */
export default function DocumentLang({ lang }: { lang: Lang }) {
  useEffect(() => {
    const root = document.documentElement
    const before = root.getAttribute('lang')
    root.setAttribute('lang', lang)
    return () => { if (before) root.setAttribute('lang', before); else root.removeAttribute('lang') }
  }, [lang])
  return null
}

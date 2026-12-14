'use client'
import { useRouter } from 'next/navigation'
import { LANGS, LANG_COOKIE, type Lang } from '@/lib/living/i18n-shared'
import Icon from './Icon'
import s from './AppShell.module.scss'

// The one language switch for Living (member frame and public pages). The choice is a cookie for /living, kept for a year; the page re-renders on the server.
export default function LanguageSelect({ lang, label }: { lang: Lang; label: string }) {
  const router = useRouter()
  return (
    <label className={s.lang}>
      <Icon name="globe" size={18} /><span className={s.sr}>{label}</span>
      <select value={lang} className={s.langSelect} onChange={(e) => { document.cookie = `${LANG_COOKIE}=${e.target.value}; path=/living; max-age=31536000; samesite=lax`; router.refresh() }}>
        {LANGS.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.native}</option>)}
      </select>
    </label>
  )
}

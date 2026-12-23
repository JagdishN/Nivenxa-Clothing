'use client'
import { useRouter } from 'next/navigation'
import { LANGS, LANG_COOKIE, type Lang } from '@/lib/living/i18n-shared'
import Dropdown, { OptionText, optionClass, type Option } from './Dropdown'
import s from './AppShell.module.scss'

// The one language switch for Living (member frame and public pages). The choice is a cookie for /living, kept for a year; the page re-renders on the server.
const OPTIONS: Option[] = LANGS.map((l) => ({ id: l.code, label: l.native, tile: l.letter, note: l.english, lang: l.code }))
function usePick() {
  const router = useRouter()
  return (code: string) => { document.cookie = `${LANG_COOKIE}=${code}; path=/living; max-age=31536000; samesite=lax`; router.refresh() }
}
/** A white pill button that opens the list of languages. */
export default function LanguageSelect({ lang, label }: { lang: Lang; label: string }) {
  const pick = usePick(), name = LANGS.find((l) => l.code === lang)?.native ?? ''
  return <Dropdown className={s.pill} name="language" active={lang} options={OPTIONS} onPick={pick} align="end" aria-label={`${label}: ${name}`}><span>{name}</span></Dropdown>
}
/** The same choices as rows, for the account panel of a phone. */
export function LanguageRows({ lang, label, onPicked }: { lang: Lang; label: string; onPicked: () => void }) {
  const pick = usePick()
  return (
    <div role="group" aria-label={label} className={s.menuGroup}><p className={s.menuTitle} aria-hidden="true">{label}</p>
      {OPTIONS.map((o) => <button key={o.id} type="button" className={optionClass} aria-current={o.id === lang ? 'true' : undefined} onClick={() => { onPicked(); if (o.id !== lang) pick(o.id) }}><OptionText option={o} current={o.id === lang} /></button>)}
    </div>
  )
}

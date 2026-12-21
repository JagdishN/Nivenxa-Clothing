'use client'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import Link from 'next/link'
import type { Lang } from '@/lib/living/i18n-shared'
import Icon from './Icon'
import { LanguageRows } from './LanguageSelect'
import { openModal } from './modal'
import type { shellT } from './nav'
import { useFloating } from './useFloating'
import s from './AppShell.module.scss'

const PHONE = '(max-width: 767.98px), (max-height: 499.98px)'   // the same limit as in AppShell.module.scss
/** The first letter of a role as a reader sees it: a Telugu or Hindi letter keeps its vowel sign. */
const firstLetter = (text: string, lang: Lang) => [...new Intl.Segmenter(lang, { granularity: 'grapheme' }).segment(text)][0]?.segment ?? ''

/**
 * The account button of the header and what it opens: who is signed in (role, email and apartment), the account's links, the other NIVENXA products and Sign out. On a laptop or tablet it is a list below
 * the button; on a phone a panel from the bottom, which also holds the language. Escape or a press outside closes it and focus returns to the button.
 */
export default function AccountMenu({ lang, t, roleName, email, apartmentName, otherApps, onFeedback, onSignOut }: {
  lang: Lang; t: ReturnType<typeof shellT>; roleName: string; email: string | null; apartmentName: string; otherApps: { href: string; label: string }[]; onFeedback: () => void; onSignOut: () => Promise<void>
}) {
  const [open, setOpen] = useState(false), [sheet, setSheet] = useState(false)
  const button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), dialog = useRef<HTMLDialogElement>(null), id = useId()
  useFloating(open, setOpen, button, list, (box) => box.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true }), 'end')
  const close = () => { if (open) { setOpen(false); button.current?.focus() } dialog.current?.close() }
  const onKey = (e: KeyboardEvent) => {
    const all = [...(list.current?.querySelectorAll<HTMLElement>('a, button') ?? [])], at = all.indexOf(document.activeElement as HTMLElement), to = (n: number) => { e.preventDefault(); all[(n + all.length) % all.length]?.focus() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === 'ArrowDown') to(at + 1)
    else if (e.key === 'ArrowUp') to(at - 1)
    else if (e.key === 'Home') to(0)
    else if (e.key === 'End') to(all.length - 1)
  }
  const press = () => { if (window.matchMedia(PHONE).matches) { flushSync(() => setSheet(true)); openModal(dialog.current) } else setOpen(!open) }
  const link = (href: string, text: ReactNode) => <Link key={href} href={href} className={s.menuItem} onClick={close}>{text}</Link>
  const body = (languages: ReactNode) => (
    <>
      <div className={s.who}><strong>{roleName}</strong>{email ? <span>{email}</span> : null}<span>{apartmentName}</span></div>
      {languages}
      <div className={languages ? s.menuGroup : undefined}>
        {link('/living/apartments', t('yourApartments'))}
        <button type="button" className={s.menuItem} onClick={() => { close(); onFeedback() }}>{t('feedback')}</button>
        {link('/living/terms', t('terms'))}
        {link('/living/privacy', t('privacy'))}
      </div>
      <div className={s.menuGroup}>{otherApps.map((l) => link(l.href, l.label))}</div>
      <form action={onSignOut} className={s.menuGroup}><button type="submit" className={s.menuItem}><Icon name="logout" size={18} />{t('signOut')}</button></form>
    </>
  )
  return (
    <>
      <button ref={button} type="button" className={`${s.pill} ${s.accountButton}`} data-account aria-label={t('accountAs', { role: roleName })} aria-expanded={open || sheet} aria-controls={open ? id : undefined} onClick={press}
        onKeyDown={(e) => { if (!open && e.key === 'ArrowDown') { e.preventDefault(); press() } }}>
        <span className={s.avatar} aria-hidden="true">{firstLetter(roleName, lang)}</span><span className={s.accountRole}>{roleName}</span><span className={s.accountMore}><Icon name="chevronDown" size={14} /></span>
      </button>
      {open ? <div ref={list} id={id} role="group" aria-label={t('accountAs', { role: roleName })} className={s.menu} data-account-menu onKeyDown={onKey}>{body(null)}</div> : null}
      <dialog ref={dialog} className={s.sheet} aria-label={t('accountAs', { role: roleName })} data-account-menu={sheet ? '' : undefined} onClose={() => setSheet(false)} onClick={(e) => { if (e.target === e.currentTarget) close() }}>
        {sheet ? <div className={s.sheetIn}><div className={s.sheetClose}><button type="button" className={s.iconButton} onClick={close} aria-label={t('close')}><Icon name="close" /></button></div>{body(<LanguageRows lang={lang} label={t('language')} onPicked={close} />)}</div> : null}
      </dialog>
    </>
  )
}

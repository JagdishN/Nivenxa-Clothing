'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import type { LivingRole } from '@/lib/living/types'
import { LANGS, LANG_COOKIE, type Lang } from '@/lib/living/i18n-shared'
import FeedbackModal from '@/components/feedback/FeedbackModal'
import Icon from './Icon'
import { activeFor, navFor, PHONE_KEYS, PHONE_LABEL, ROLE_KEY, shellT, type NavArea } from './nav'
import s from './AppShell.module.scss'

export const NAV_COOKIE = 'nx_living_nav'

// The Living application frame: a Warm Ivory sidebar (desktop; it can be collapsed to icons), an icon rail (tablet), a bottom bar with "More" (phone),
// one top bar (apartment, language, account) and the page. Sub-pages of the current area are listed once: under the area in the full sidebar, or as a
// row of tabs above the page when the sidebar is narrow. Labels follow the reader's language.
export default function AppShell({ role, financeModule, apartmentName, lang, initialMini, userId, email, onSignOut, footer, children }: {
  role: LivingRole; financeModule: boolean; apartmentName: string; lang: Lang; initialMini: boolean; userId: string; email: string | null
  onSignOut: () => Promise<void>; footer?: ReactNode; children: ReactNode
}) {
  const t = shellT(lang)
  const router = useRouter()
  const path = usePathname()
  const areas = navFor(role, financeModule)
  const { area, item } = activeFor(areas, path)
  const current = areas.find((a) => a.key === area) ?? null
  const [mini, setMini] = useState(initialMini)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const more = useRef<HTMLDialogElement>(null)
  const account = useRef<HTMLDetailsElement>(null)

  // The account menu closes on a click elsewhere or Escape.
  useEffect(() => {
    const close = (e: Event) => { const d = account.current; if (d?.open && (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !d.contains(e.target as Node))) d.open = false }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [])

  const toggleMini = () => { const v = !mini; setMini(v); document.cookie = `${NAV_COOKIE}=${v ? 'mini' : 'full'}; path=/living; max-age=31536000; samesite=lax` }
  const setLang = (code: string) => { document.cookie = `${LANG_COOKIE}=${code}; path=/living; max-age=31536000; samesite=lax`; router.refresh() }
  const label = (a: NavArea | { key: NavArea['key'] }) => t(a.key)
  const subItems = current && current.items.length > 1 ? current.items : []
  const phone = PHONE_KEYS[role].map((k) => areas.find((a) => a.key === k)).filter((a): a is NavArea => !!a)
  const moreActive = !!area && !PHONE_KEYS[role].includes(area)

  return (
    <div className={s.app} data-mini={mini ? '' : undefined}>
      <a href="#main" className={s.skip}>{t('skip')}</a>
      <nav className={s.side} aria-label={t('mainMenu')}>
        <Link href="/living/home" className={s.brand} title="Nivenxa Living">
          <Mark /><span className={s.brandText}><span className={s.product}>Nivenxa Living</span><span className={s.apartment}>{apartmentName}</span></span>
        </Link>
        <ul className={s.list}>
          {areas.map((a) => {
            const on = a.key === area
            return (
              <li key={a.key}>
                <Link href={a.href} className={s.nav} data-on={on ? '' : undefined} aria-current={on && item === a.href ? 'page' : undefined} title={label(a)}>
                  <Icon name={a.icon} /><span className={s.navLabel}>{label(a)}</span>
                </Link>
                {on && a.items.length > 1 ? (
                  <ul className={s.subList} aria-label={t('pagesIn', { area: label(a) })}>
                    {a.items.map((x) => <li key={x.href}><Link href={x.href} className={s.sub} aria-current={item === x.href ? 'page' : undefined}>{t(x.key)}</Link></li>)}
                  </ul>
                ) : null}
              </li>
            )
          })}
        </ul>
        <button type="button" className={s.collapse} onClick={toggleMini} aria-pressed={mini} aria-label={mini ? t('expand') : t('collapse')} title={mini ? t('expand') : t('collapse')}>
          <Icon name={mini ? 'chevronRight' : 'chevronLeft'} /><span className={s.navLabel}>{t('collapse')}</span>
        </button>
      </nav>

      <div className={s.column}>
        <header className={s.top}>
          <Link href="/living/home" className={s.topBrand} aria-label="Nivenxa Living"><Mark /></Link>
          <span className={s.topApartment}>{apartmentName}</span>
          <div className={s.topActions}>
            <label className={s.lang}>
              <Icon name="globe" size={18} /><span className={s.sr}>{t('language')}</span>
              <select value={lang} onChange={(e) => setLang(e.target.value)} className={s.langSelect}>
                {LANGS.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.native}</option>)}
              </select>
            </label>
            <details className={s.account} ref={account}>
              <summary className={s.accountButton} aria-label={t('account')}><Icon name="user" /><span className={s.accountRole}>{t(ROLE_KEY[role])}</span></summary>
              <div className={s.menu}>
                <p className={s.menuNote}>{t('signedInAs', { role: t(ROLE_KEY[role]) })}{email ? <><br /><span className={s.menuEmail}>{email}</span></> : null}</p>
                <button type="button" className={s.menuItem} onClick={() => { if (account.current) account.current.open = false; setFeedbackOpen(true) }}>{t('feedback')}</button>
                <Link href="/living/terms" className={s.menuItem}>{t('terms')}</Link>
                <Link href="/living/privacy" className={s.menuItem}>{t('privacy')}</Link>
                <form action={onSignOut}><button type="submit" className={s.menuItem}><Icon name="logout" size={18} />{t('signOut')}</button></form>
              </div>
            </details>
          </div>
        </header>
        {subItems.length ? (
          <nav className={s.tabs} aria-label={t('pagesIn', { area: label(current!) })}>
            {subItems.map((x) => <Link key={x.href} href={x.href} className={s.tab} aria-current={item === x.href ? 'page' : undefined}>{t(x.key)}</Link>)}
          </nav>
        ) : null}
        <main id="main" tabIndex={-1} className={s.main}>{children}</main>
        {footer}
      </div>

      <nav className={s.phoneBar} aria-label={t('mainMenu')}>
        {phone.map((a) => <Link key={a.key} href={a.href} className={s.phoneLink} aria-current={a.key === area ? 'page' : undefined}><Icon name={a.icon} /><span>{t(PHONE_LABEL[a.key] ?? a.key)}</span></Link>)}
        <button type="button" className={s.phoneLink} aria-current={moreActive ? 'page' : undefined} aria-haspopup="dialog" onClick={() => more.current?.showModal()}><Icon name="more" /><span>{t('more')}</span></button>
      </nav>
      <dialog ref={more} className={s.sheet} aria-label={t('mainMenu')} onClick={(e) => { if (e.target === e.currentTarget) more.current?.close() }}>
        <div className={s.sheetHead}><strong>{t('more')}</strong><button type="button" className={s.iconButton} onClick={() => more.current?.close()} aria-label={t('close')}><Icon name="close" /></button></div>
        <ul className={s.sheetList}>
          {areas.map((a) => (
            <li key={a.key}>
              <Link href={a.href} className={s.nav} data-on={a.key === area ? '' : undefined} aria-current={item === a.href ? 'page' : undefined} onClick={() => more.current?.close()}><Icon name={a.icon} /><span>{label(a)}</span></Link>
              {a.items.length > 1 ? <ul className={s.subList}>{a.items.map((x) => <li key={x.href}><Link href={x.href} className={s.sub} aria-current={item === x.href ? 'page' : undefined} onClick={() => more.current?.close()}>{t(x.key)}</Link></li>)}</ul> : null}
            </li>
          ))}
        </ul>
      </dialog>
      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} app="living" identity={{ userId, email, role }} />
    </div>
  )
}

/** The Nivenxa Living mark: Peacock tile, Warm Ivory building. */
function Mark() {
  return (
    <svg className={s.mark} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="var(--nx-primary)" />
      <path fill="var(--nx-ivory)" d="M7 9h18v17h-7v-4h-4v4H7zM10 12v3h3v-3zm5 0v3h3v-3zm5 0v3h2v-3zM10 17v3h3v-3zm5 0v3h3v-3zm5 0v3h2v-3z" />
    </svg>
  )
}

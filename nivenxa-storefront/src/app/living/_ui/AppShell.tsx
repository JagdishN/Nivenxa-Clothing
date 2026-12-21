'use client'
import { openModal } from './modal'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { LivingRole } from '@/lib/living/types'
import type { Lang } from '@/lib/living/i18n-shared'
import FeedbackModal from '@/components/feedback/FeedbackModal'
import Icon from './Icon'
import LanguageSelect from './LanguageSelect'
import Mark from './Mark'
import { Page } from './Page'
import { OTHER_APPS } from './LivingFooter'
import { activeFor, backFor, isWide, NAV_COOKIE, navFor, PHONE_LABEL, phoneBar, ROLE_KEY, shellT, type NavArea } from './nav'
import { useContentScroll } from './useContentScroll'
import s from './AppShell.module.scss'

// The same limits as in AppShell.module.scss.
const TABLET = '(min-width: 768px) and (max-width: 1199.98px) and (min-height: 500px)'
const onTablet = (cb: () => void) => { const m = window.matchMedia(TABLET); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) }

// The Living application frame (docs/living-ui-rules.md, Frame). Laptop: a full-height menu that collapses to icons. Tablet: a strip of icons that opens over the content. Phone: a
// bottom bar with "More". Beside it the header, the content (the only part that scrolls) and the footer. Each page's own <h1> is drawn in the header by the stylesheet, so there is one
// title, it is there from the first byte, and a page needs no extra code. Labels follow the reader's language.
export default function AppShell({ role, financeModule, apartmentName, lang, initialMini, userId, email, onSignOut, footer, children }: {
  role: LivingRole; financeModule: boolean; apartmentName: string; lang: Lang; initialMini: boolean; userId: string; email: string | null
  onSignOut: () => Promise<void>; footer?: ReactNode; children: ReactNode
}) {
  const t = shellT(lang)
  const path = usePathname()
  const areas = navFor(role, financeModule)
  const { area, item } = activeFor(areas, path)
  const current = areas.find((a) => a.key === area) ?? null
  const [mini, setMini] = useState(initialMini)
  const [over, setOver] = useState(false)   // tablet: the strip is open over the content
  const tablet = useSyncExternalStore(onTablet, () => window.matchMedia(TABLET).matches, () => false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const more = useRef<HTMLDialogElement>(null), account = useRef<HTMLDetailsElement>(null), toggle = useRef<HTMLButtonElement>(null), content = useRef<HTMLDivElement>(null)
  useContentScroll(content, path)

  // The account menu, and the open strip on a tablet, close on Escape (focus goes back to their button); the account menu also on a click elsewhere.
  useEffect(() => {
    const close = (e: Event) => {
      const d = account.current, key = e.type === 'keydown'
      if (key && (e as KeyboardEvent).key !== 'Escape') return
      if (d?.open && (key || !d.contains(e.target as Node))) { d.open = false; if (key) d.querySelector('summary')?.focus() }
      if (key && over) { setOver(false); toggle.current?.focus() }
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [over])

  const toggleMenu = () => {
    if (tablet) { setOver(!over); return }
    const v = !mini; setMini(v); document.cookie = `${NAV_COOKIE}=${v ? 'mini' : 'full'}; path=/living; max-age=31536000; samesite=lax`
  }
  const picked = () => { setOver(false); if (account.current) account.current.open = false; more.current?.close() }
  const label = (a: NavArea) => t(a.key)
  const wide = tablet ? over : !mini
  const subItems = current && current.items.length > 1 ? current.items : []
  const phone = phoneBar(areas, role), back = backFor(areas, path)
  const roleName = t(ROLE_KEY[role])

  const sections = (
    <ul className={s.list}>
      {areas.map((a) => {
        const on = a.key === area
        return (
          <li key={a.key}>
            <Link href={a.href} className={s.nav} data-on={on ? '' : undefined} aria-current={on && item === a.href ? 'page' : undefined} title={label(a)} onClick={picked}>
              <Icon name={a.icon} /><span className={s.navLabel}>{label(a)}</span>
            </Link>
            {on && a.items.length > 1 ? (
              <ul className={s.subList} aria-label={t('pagesIn', { area: label(a) })}>
                {a.items.map((x) => <li key={x.href}><Link href={x.href} className={s.sub} aria-current={item === x.href ? 'page' : undefined} onClick={picked}>{t(x.key)}</Link></li>)}
              </ul>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
  // On a phone "More" lists every page of every section, as before: the bottom bar and the row of tabs show only the current section's.
  const everything = (
    <ul className={s.list}>
      {areas.map((a) => (
        <li key={a.key}>
          <Link href={a.href} className={s.nav} data-on={a.key === area ? '' : undefined} aria-current={item === a.href ? 'page' : undefined} onClick={picked}><Icon name={a.icon} /><span>{label(a)}</span></Link>
          {a.items.length > 1 ? <ul className={s.subList}>{a.items.map((x) => <li key={x.href}><Link href={x.href} className={s.sub} aria-current={item === x.href ? 'page' : undefined} onClick={picked}>{t(x.key)}</Link></li>)}</ul> : null}
        </li>
      ))}
    </ul>
  )
  // PG-D2: the current apartment opens the apartment switcher (switch, join another, requests).
  const apartment = <Link href="/living/apartments" className={s.apartment} data-apartment-switcher aria-label={t('apartmentSwitchAria', { name: apartmentName, role: roleName })} onClick={picked}>{apartmentName}</Link>
  const otherApps = OTHER_APPS.map((l) => <Link key={l.href} href={l.href} className={s.menuItem} onClick={picked}>{l.label}</Link>)

  return (
    <div className={s.app} data-mini={mini ? '' : undefined} data-over={over ? '' : undefined} data-wide={isWide(path) ? '' : undefined} data-back={back ? '' : undefined}>
      <a href="#main" className={s.skip}>{t('skip')}</a>
      {over ? <div className={s.scrim} onClick={() => setOver(false)} aria-hidden="true" /> : null}
      <nav className={s.side} aria-label={t('mainMenu')}>
        <div className={s.sideHead}>
          <Link href="/living/home" className={s.brand} aria-label="Nivenxa Living" title="Nivenxa Living" onClick={picked}><Mark /><span className={s.product}>Nivenxa Living</span></Link>
          <button ref={toggle} type="button" className={s.collapse} onClick={toggleMenu} aria-expanded={wide} aria-label={wide ? t('collapse') : t('expand')} title={wide ? t('collapse') : t('expand')}>
            <Icon name={wide ? 'menuClose' : 'menuOpen'} />
          </button>
        </div>
        {apartment}
        {sections}
      </nav>

      <div className={s.column}>
        <header className={s.top}><div className={s.gutter}><div className={s.topLine}>
          {back ? <Link href={back} className={s.back} aria-label={t('back')}><Icon name="arrowLeft" /></Link> : null}
          {/* shown only while a page has no title of its own yet (loading), or has none at all */}
          <span className={s.noTitle}>{current ? t(subItems.find((x) => x.href === item)?.key ?? current.key) : null}</span>
          <div className={s.topActions}>
            <span className={s.topLang}><LanguageSelect lang={lang} label={t('language')} /></span>
            <details className={s.account} ref={account}>
              <summary className={s.accountButton} aria-label={t('accountAs', { role: roleName })}>
                <span className={s.avatar}><Icon name="user" /></span><span className={s.accountRole}>{roleName}</span><span className={s.accountMore}><Icon name="chevronDown" size={14} /></span>
              </summary>
              <div className={s.menu}>
                <p className={s.menuNote}>{t('signedInAs', { role: roleName })}{email ? <><br /><span className={s.menuEmail}>{email}</span></> : null}</p>
                {phone.more ? null : <div className={s.menuPhone}>{apartment}<LanguageSelect lang={lang} label={t('language')} /></div>}
                <Link href="/living/apartments" className={s.menuItem} onClick={picked}>{t('yourApartments')}</Link>
                <button type="button" className={s.menuItem} onClick={() => { picked(); setFeedbackOpen(true) }}>{t('feedback')}</button>
                <Link href="/living/terms" className={s.menuItem} onClick={picked}>{t('terms')}</Link>
                <Link href="/living/privacy" className={s.menuItem} onClick={picked}>{t('privacy')}</Link>
                <div className={s.menuGroup}>{otherApps}</div>
                <form action={onSignOut} className={s.menuGroup}><button type="submit" className={s.menuItem}><Icon name="logout" size={18} />{t('signOut')}</button></form>
              </div>
            </details>
          </div>
        </div></div></header>
        <div className={s.scroll} ref={content} data-living-content>
          {subItems.length ? (
            <nav className={s.tabs} aria-label={t('pagesIn', { area: label(current!) })}><div className={s.tabLine}>
              {subItems.map((x) => <Link key={x.href} href={x.href} className={s.tab} aria-current={item === x.href ? 'page' : undefined}>{t(x.key)}</Link>)}
            </div></nav>
          ) : null}
          <main id="main" tabIndex={-1} className={s.main}><Page>{children}</Page></main>
          {footer ? <div className={s.footEnd}>{footer}</div> : null}
        </div>
        {footer ? <div className={s.footFixed}>{footer}</div> : null}
      </div>

      <nav className={s.phoneBar} aria-label={t('mainMenu')}>
        {phone.shown.map((a) => <Link key={a.key} href={a.href} className={s.phoneLink} data-on={a.key === area ? '' : undefined} aria-current={a.key === area ? 'page' : undefined}><Icon name={a.icon} /><span>{t(PHONE_LABEL[a.key] ?? a.key)}</span></Link>)}
        {phone.more ? <button type="button" className={s.phoneLink} data-on={area && !phone.shown.some((a) => a.key === area) ? '' : undefined} aria-haspopup="dialog" onClick={() => openModal(more.current)}><Icon name="more" /><span>{t('more')}</span></button> : null}
      </nav>
      <dialog ref={more} className={s.sheet} aria-label={t('more')} onClick={(e) => { if (e.target === e.currentTarget) more.current?.close() }}>
        <div className={s.sheetIn}>
          <div className={s.sheetHead}>{apartment}<button type="button" className={s.iconButton} onClick={() => more.current?.close()} aria-label={t('close')}><Icon name="close" /></button></div>
          {everything}
          <div className={s.menuGroup}><LanguageSelect lang={lang} label={t('language')} /></div>
          <div className={s.menuGroup}>{otherApps}</div>
        </div>
      </dialog>
      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} app="living" identity={{ userId, email, role }} />
    </div>
  )
}

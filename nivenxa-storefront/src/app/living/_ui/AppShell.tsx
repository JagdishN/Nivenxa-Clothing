'use client'
import { openModal } from './modal'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import type { LivingRole } from '@/lib/living/types'
import type { Lang } from '@/lib/living/i18n-shared'
import FeedbackModal from '@/components/feedback/FeedbackModal'
import Icon from './Icon'
import AccountMenu from './AccountMenu'
import LanguageSelect from './LanguageSelect'
import Mark from './Mark'
import { Page } from './Page'
import { OTHER_APPS } from './LivingFooter'
import { backFor, isWide, NAV_COOKIE, navFor, PHONE_LABEL, TAB_ICON, phoneBar, placeFor, ROLE_KEY, shellT, type NavArea, type NavItem, withMonth } from './nav'
import SectionTabs from './SectionTabs'
import { useContentScroll } from './useContentScroll'
import s from './AppShell.module.scss'

// The same limits as in AppShell.module.scss.
const TABLET = '(min-width: 768px) and (max-width: 1199.98px) and (min-height: 500px)'
const onTablet = (cb: () => void) => { const m = window.matchMedia(TABLET); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) }

// The Living application frame (docs/living-ui-rules.md, Frame). Laptop: a full-height menu that collapses to icons. Tablet: a strip of icons that opens over the content. Phone: a
// bottom bar with "More". The menu holds the sections only; the pages of the current section are the tabs above the content (SectionTabs.tsx). Beside it the header, the content (the only part that scrolls) and the footer. Each page's own <h1> is drawn in the header by the stylesheet, so there is one
// title, it is there from the first byte, and a page needs no extra code. Labels follow the reader's language.
export default function AppShell({ role, financeModule, apartmentName, lang, initialMini, userId, email, onSignOut, footer, children }: {
  role: LivingRole; financeModule: boolean; apartmentName: string; lang: Lang; initialMini: boolean; userId: string; email: string | null
  onSignOut: () => Promise<void>; footer?: ReactNode; children: ReactNode
}) {
  const t = shellT(lang)
  const path = usePathname(), month = useSearchParams().get('month')
  const areas = navFor(role, financeModule)
  const { area, item, extra } = placeFor(role, financeModule, path)
  const current = areas.find((a) => a.key === area) ?? null
  const [mini, setMini] = useState(initialMini)
  const [over, setOver] = useState(false)   // tablet: the strip is open over the content
  const tablet = useSyncExternalStore(onTablet, () => window.matchMedia(TABLET).matches, () => false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const more = useRef<HTMLDialogElement>(null), toggle = useRef<HTMLButtonElement>(null), content = useRef<HTMLDivElement>(null)
  useContentScroll(content, path)

  // The open strip on a tablet closes on Escape, and focus goes back to its button.
  useEffect(() => {
    if (!over) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOver(false); toggle.current?.focus() } }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [over])

  const toggleMenu = () => {
    if (tablet) { setOver(!over); return }
    const v = !mini; setMini(v); document.cookie = `${NAV_COOKIE}=${v ? 'mini' : 'full'}; path=/living; max-age=31536000; samesite=lax`
  }
  const picked = () => { setOver(false); more.current?.close() }
  const label = (a: NavArea) => t(a.key)
  const wide = tablet ? over : !mini
  // The tabs of the section. A page that is open without a menu entry joins them while it is open, so that the row always shows where the reader is.
  const pages = current && current.items.length > 1 ? current.items : []
  const option = (x: NavItem) => ({ id: x.href, label: t(x.key), href: withMonth(x.href, path, month), icon: TAB_ICON[x.key] })   // the chosen month goes along to a page that has one
  const later = pages.filter((x) => x.more).map(option), extras = extra ? [option(extra)] : []
  const tabs = [...pages.filter((x) => !x.more).map(option), ...(later.length ? [] : extras)], under = later.length ? [...later, ...extras] : []
  const phone = phoneBar(areas, role), back = backFor(role, financeModule, path)
  const roleName = t(ROLE_KEY[role])

  const sections = (
    <ul className={s.list}>
      {areas.map((a) => {
        const on = a.key === area
        return (
          <li key={a.key}>
            <Link href={a.href} className={s.nav} data-on={on ? '' : undefined} aria-current={on ? (item === a.href ? 'page' : 'true') : undefined} title={label(a)} onClick={picked}>
              <Icon name={a.icon} /><span className={s.navLabel}>{label(a)}</span>
            </Link>
          </li>
        )
      })}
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
          <span className={s.noTitle}>{current ? t(extra?.key ?? pages.find((x) => x.href === item)?.key ?? current.key) : null}</span>
          <div className={s.topActions}>
            <span className={s.topLang}><LanguageSelect lang={lang} label={t('language')} /></span>
            <AccountMenu lang={lang} t={t} roleName={t(ROLE_KEY[role])} email={email} apartmentName={apartmentName} otherApps={OTHER_APPS} onFeedback={() => setFeedbackOpen(true)} onSignOut={onSignOut} />
          </div>
        </div></div></header>
        {/* the tabs of the section: like the header outside the scrolling area, white from edge to edge, with the same room kept for the scrollbar so that they keep the page's left and right lines */}
        {pages.length ? <div className={s.tabsRow}><div className={s.gutter}><SectionTabs key={current!.key} label={t('pagesIn', { area: label(current!) })} tabs={tabs} more={under} active={item} moreLabel={t('more')} /></div></div> : null}
        <div className={s.scroll} ref={content} data-living-content>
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
          {sections}
          <div className={s.menuGroup}>{otherApps}</div>
        </div>
      </dialog>
      <FeedbackModal open={feedbackOpen} onClose={() => setFeedbackOpen(false)} app="living" identity={{ userId, email, role }} />
    </div>
  )
}

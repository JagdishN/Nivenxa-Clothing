import Link from 'next/link'
import { APP_FOOTERS, APP_LINKS, BRAND_LINKS, type FooterLink } from '@/lib/footerConfig'
import type { Lang } from '@/lib/living/i18n-shared'
import styles from '@/components/global/AppFooter/AppFooter.module.scss'
import { FOOTER } from './text/footer'
import { translator } from './i18n'

/**
 * PG-L1: Living's footer in the reader's language. The shared AppFooter (Chess, Living, Technologies) stays exactly as it is: this is the same structure,
 * the same styles and the same configuration (links, addresses, app names), with Living's words translated. Brand and app names are names and stay as they are.
 */
export default function LivingFooter({ lang, wide }: { lang: Lang; wide?: boolean }) {
  const t = translator(FOOTER, lang)
  const c = APP_FOOTERS.living
  const item = (l: FooterLink, label: string, current?: boolean) => (
    <li key={l.href}>
      {l.href.startsWith('mailto:') ? <a href={l.href} className={styles.link}>{label}</a>
        : <Link href={l.href} className={styles.link} aria-current={current ? 'page' : undefined}>{label}</Link>}
    </li>
  )
  return (
    <footer className={`${styles.footer} ${styles.app_living} ${wide ? styles.wide : ''}`} aria-label={t('footerAria')}>
      <div className={styles.inner}>
        <div className={styles.columns}>
          <section className={`${styles.col} ${styles.identity}`} aria-labelledby="ft-id-living">
            <h2 id="ft-id-living" className={styles.title}>NIVENXA</h2>
            <p className={styles.desc}>{t('parent')}</p>
            <p className={styles.current}><span className={styles.appName}>{c.short}</span><span className={styles.by}>{t('anApp')}</span></p>
          </section>
          <nav className={styles.col} aria-labelledby="ft-brands-living">
            <h2 id="ft-brands-living" className={styles.title}>{t('brands')}</h2>
            <ul className={styles.list}>{BRAND_LINKS.map((l) => item(l, l.label))}</ul>
          </nav>
          <nav className={styles.col} aria-labelledby="ft-apps-living">
            <h2 id="ft-apps-living" className={styles.title}>{t('apps')}</h2>
            <ul className={styles.list}>{APP_LINKS.map((l) => item(l, l.label, l.label === c.name))}</ul>
          </nav>
          <nav className={styles.col} aria-labelledby="ft-support-living">
            <h2 id="ft-support-living" className={styles.title}>{t('support')}</h2>
            <ul className={styles.list}>{item(c.contact, t('contact'))}{item(c.privacy, t('privacy'))}{item(c.terms, t('terms'))}</ul>
          </nav>
        </div>
        <p className={styles.copy}>{t('copyright', { year: new Date().getFullYear() })}</p>
      </div>
    </footer>
  )
}

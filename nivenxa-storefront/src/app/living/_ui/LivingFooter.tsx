import Link from 'next/link'
import { APP_FOOTERS, APP_LINKS, BRAND_LINKS } from '@/lib/footerConfig'
import type { Lang } from '@/lib/living/i18n-shared'
import { FOOTER } from './text/footer'
import { translator } from './i18n'
import s from './LivingFooter.module.scss'

/** NIVENXA Technologies and NIVENXA Chess: names, never translated. In the frame they are in the avatar menu (and in More on a phone). */
export const OTHER_APPS = [...BRAND_LINKS, ...APP_LINKS].filter((l) => l.href !== '/living')

/**
 * Living's own footer: one slim white line in the reader's language. The shared AppFooter (Chess, Technologies) is not used here and stays as it is; the addresses still come from the
 * same configuration. `apps` adds the links to NIVENXA Technologies and NIVENXA Chess, on pages that have no avatar menu to hold them.
 */
export default function LivingFooter({ lang, apps, builtBy }: { lang: Lang; apps?: boolean; /** the public Living page: "Built by Nivenxa Technologies, Hyderabad · © year NIVENXA" in place of the usual line */ builtBy?: boolean }) {
  const t = translator(FOOTER, lang), c = APP_FOOTERS.living
  return (
    <footer className={s.footer} aria-label={t('footerAria')}><div className={s.line}>
      <p className={s.copy}>{t(builtBy ? 'builtBy' : 'copyright', { year: new Date().getFullYear() })}</p>
      <ul className={s.links}>
        {apps ? OTHER_APPS.map((l) => <li key={l.href}><Link href={l.href}>{l.label}</Link></li>) : null}
        <li><a href={c.contact.href}>{t('contact')}</a></li>
        <li><Link href={c.privacy.href}>{t('privacy')}</Link></li>
        <li><Link href={c.terms.href}>{t('terms')}</Link></li>
      </ul>
    </div></footer>
  )
}

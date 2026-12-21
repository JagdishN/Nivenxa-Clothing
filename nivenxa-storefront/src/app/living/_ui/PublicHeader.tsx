import Link from 'next/link'
import type { Lang } from '@/lib/living/i18n-shared'
import AuthTrigger from '../AuthTrigger'
import { publicSignOutAction } from '../_auth/signOut'
import LanguageSelect from './LanguageSelect'
import Mark from './Mark'
import { START } from './text/start'
import { translator } from './i18n'
import s from './Public.module.scss'

// Header of the public Living pages. On the landing page the buttons open the sign-in drawer in place; elsewhere they are plain links to it.
// PG-D4: a signed-in visitor (on the registration page, before they belong to an apartment) sees who is signed in and "Sign out", never "Sign in".
export default function PublicHeader({ lang, drawer, signedInAs }: { lang: Lang; drawer: boolean; signedInAs?: string | null }) {
  const t = translator(START, lang)
  if (signedInAs !== undefined) {
    return (
      <header className={s.header}><div className={s.headerLine}>
        <Link href="/living" className={s.logo} aria-label="Nivenxa Living">
          <Mark className={s.mark} />
          <span>Nivenxa <b>Living</b></span>
        </Link>
        <nav className={s.headerActions} aria-label={t('account')}>
          <LanguageSelect lang={lang} label={t('language')} />
          {signedInAs ? <span className={s.who} title={signedInAs}><span className={s.sr}>{t('signedInAs')} </span>{signedInAs}</span> : null}
          <form action={publicSignOutAction}><button type="submit" className={s.btnQuiet}>{t('signOut')}</button></form>
        </nav>
      </div></header>
    )
  }
  return (
    <header className={s.header}><div className={s.headerLine}>
      <Link href="/living" className={s.logo} aria-label="Nivenxa Living">
        <Mark className={s.mark} />
        <span>Nivenxa <b>Living</b></span>
      </Link>
      <nav className={s.headerActions} aria-label={t('account')}>
        <LanguageSelect lang={lang} label={t('language')} />
        {drawer ? <AuthTrigger mode="login" className={s.btnQuiet}>{t('signIn')}</AuthTrigger> : <Link href="/living?auth=login" className={s.btnQuiet}>{t('signIn')}</Link>}
      </nav>
    </div></header>
  )
}

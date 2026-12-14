import { redirect } from 'next/navigation'
import Link from 'next/link'
import { seoMetadata } from '@/lib/seo'
import { getLivingSession } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { safeLivingRedirectPath } from '@/lib/auth/safeRedirect'
import AppFooter from '@/components/global/AppFooter/AppFooter'
import AuthDrawerProvider from './AuthDrawerProvider'
import AuthTrigger from './AuthTrigger'
import PublicHeader from './_ui/PublicHeader'
import Icon, { type IconName } from './_ui/Icon'
import { START } from './_ui/text/start'
import { translator } from './_ui/i18n'
import s from './_ui/Public.module.scss'

// The canonical for /living itself. /living?auth=login and ?redirect=... open the same landing page, so they all name this URL.
export const metadata = seoMetadata({
  title: 'NIVENXA Living — Built for Standalone Apartments',
  description: 'NIVENXA Living works out monthly maintenance and water bills, records payments and expenses, and gives every resident the same clear figures — for standalone apartment buildings.',
  path: '/living',
})

const FEATURES: [IconName, 'f1' | 'f2' | 'f3' | 'f4' | 'f5' | 'f6'][] = [['receipt', 'f1'], ['wrench', 'f2'], ['wallet', 'f3'], ['card', 'f4'], ['history', 'f5'], ['chart', 'f6']]

// One screen that says what Living does, who it is for and how to start, with a clear way in for residents, managers and new apartments.
export default async function LivingLandingPage({ searchParams }: { searchParams: Promise<{ auth?: string; redirect?: string }> }) {
  const { auth, redirect: redirectParam } = await searchParams
  const session = await getLivingSession()
  // Signed in already: go where they were headed (validated), else the app home.
  if (session) redirect(safeLivingRedirectPath(redirectParam))
  const lang = await getLang(), t = translator(START, lang)

  return (
    <AuthDrawerProvider initialMode={auth === 'login' ? 'login' : null} initialRedirect={safeLivingRedirectPath(redirectParam)} lang={lang}>
      <div className={s.page}>
        <PublicHeader lang={lang} drawer />
        <main className={s.main} id="main">
          <p className={s.eyebrow}>{t('heroEyebrow')}</p>
          <h1 className={s.h1}>{t('heroTitle')}</h1>
          <p className={s.lead}>{t('heroLead')}</p>

          <div className={s.entry}>
            <section className={s.entryCard} aria-labelledby="e-res"><h2 id="e-res">{t('whoResident')}</h2><p>{t('whoResidentHint')}</p><AuthTrigger mode="login" className={s.btnQuiet}>{t('signIn')}</AuthTrigger></section>
            <section className={s.entryCard} aria-labelledby="e-man"><h2 id="e-man">{t('whoManager')}</h2><p>{t('whoManagerHint')}</p><AuthTrigger mode="login" className={s.btnQuiet}>{t('signIn')}</AuthTrigger></section>
            <section className={`${s.entryCard} ${s.entryNew}`} aria-labelledby="e-new"><h2 id="e-new">{t('whoNew')}</h2><p>{t('whoNewHint')}</p><AuthTrigger mode="signup" className={s.btn}>{t('register')}</AuthTrigger></section>
          </div>

          <div className={s.band}>
            <section aria-labelledby="h-what">
              <h2 id="h-what" className={s.h2}>{t('whatTitle')}</h2>
              <ul className={s.features}>{FEATURES.map(([icon, k]) => <li key={k}><Icon name={icon} /><span>{t(k)}</span></li>)}</ul>
            </section>
            <section aria-labelledby="h-how">
              <h2 id="h-how" className={s.h2}>{t('howTitle')}</h2>
              <ol className={s.steps}><li>{t('how1')}</li><li>{t('how2')}</li><li>{t('how3')}</li></ol>
              <h2 className={s.h2} style={{ marginTop: '1.5rem' }}>{t('forTitle')}</h2>
              <p className={s.forBox}>{t('forBody')}</p>
              <p className={s.hint} style={{ marginTop: '0.75rem' }}><Link href="/living/terms">{t('terms')}</Link> · <Link href="/living/privacy">{t('privacy')}</Link></p>
            </section>
          </div>
        </main>
        <AppFooter app="living" />
      </div>
    </AuthDrawerProvider>
  )
}

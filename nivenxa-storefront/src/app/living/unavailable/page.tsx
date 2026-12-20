import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getLivingMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '../_ui/i18n'
import { GUARD } from '../_ui/text/guard'
import GoHomeApartment from './GoHomeApartment'
import styles from '../_auth/AuthForm.module.scss'

export const metadata: Metadata = { robots: { index: false, follow: false } }

/**
 * RV-08: the apartment this person had chosen to work in can no longer be opened (membership ended, or it no longer uses these screens). requireMembership() sends every page and every action here; it never
 * goes on in the home apartment by itself. The person is told which apartment, and decides themselves to go on.
 */
export default async function ApartmentUnavailablePage() {
  const ctx = await getLivingMembership(undefined, { unconfirmedApartment: 'allow' })
  if (!ctx) redirect('/living/login')
  if (!ctx.unconfirmed) redirect('/living/home')
  const t = translator(GUARD, await getLang())
  return (
    <main id="main" className={styles.shell}>
      <h1 className={styles.title}>{t('lostTitle')}</h1>
      <p role="alert" className={styles.subtitle}>{t('lostBody', { lost: ctx.unconfirmed.name ?? t('lostUnnamed'), home: ctx.apartment.name })}</p>
      <GoHomeApartment home={ctx.apartment.name} />
    </main>
  )
}

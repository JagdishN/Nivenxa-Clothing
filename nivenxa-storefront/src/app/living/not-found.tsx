import type { Metadata } from 'next'
import Link from 'next/link'
import { getLang } from '@/lib/living/i18n'
import { translator } from './_ui/i18n'
import { STATUS_PAGE } from './_ui/text/messages'
import styles from './_auth/AuthForm.module.scss'

// Shown when a Living page calls notFound() (a record that does not exist or is not the reader's) and, through [...missing], for any unknown /living address.
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function LivingNotFound() {
  const t = translator(STATUS_PAGE, await getLang())
  return (
    <main id="main" className={styles.shell}>
      <h1 className={styles.title}>{t('notFoundTitle')}</h1>
      <p className={styles.subtitle}>{t('notFoundLead')}</p>
      <p className={styles.subtitle}><Link href="/living/home">{t('goHome')}</Link></p>
    </main>
  )
}

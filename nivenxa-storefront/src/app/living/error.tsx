'use client' // Error boundaries must be Client Components (Next.js 16 file convention: error.js)
import Link from 'next/link'
import { useT } from './_ui/LangContext'
import { STATUS_PAGE } from './_ui/text/messages'
import theme from './LivingTheme.module.scss'
import styles from './_auth/AuthForm.module.scss'

// Any unexpected error under /living (including the dashboard layout) shows this page in the reader's language instead of the framework's English page.
// In production Next.js passes only a digest for server errors, never their message, so nothing technical is shown; the digest is offered as a support reference.
export default function LivingError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  const t = useT(STATUS_PAGE)
  return (
    <main id="main" className={styles.shell}>
      <h1 className={styles.title}>{t('errorTitle')}</h1>
      <p className={styles.subtitle} role="alert">{t('errorLead')}</p>
      {error.digest ? <p className={styles.subtitle}>{t('errorRef', { ref: error.digest })}</p> : null}
      <button type="button" className={theme.button} style={{ width: '100%' }} onClick={() => unstable_retry()}>{t('tryAgain')}</button>
      <p className={styles.subtitle}><Link href="/living/home">{t('goHome')}</Link></p>
    </main>
  )
}

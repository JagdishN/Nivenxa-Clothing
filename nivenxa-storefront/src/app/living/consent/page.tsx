import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getLivingMembership } from '@/lib/living/auth'
import { tryRecordLivingConsent } from '@/lib/living/consentActions'
import { LIVING_CONSENT_POLICY_VERSION } from '@/lib/living/consentVersion'
import { getLang } from '@/lib/living/i18n'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'
import theme from '../LivingTheme.module.scss'
import styles from '../_auth/AuthForm.module.scss'

// Same reasoning as login/signup/privacy — a one-time interstitial, not
// content worth indexing.
export const metadata: Metadata = { robots: { index: false, follow: true } }

async function agree() {
  'use server'
  // PG-D3: a consent that could not be recorded is said so here and offered again; it is never passed over.
  if (!(await tryRecordLivingConsent()).ok) redirect('/living/consent?failed=1')
  redirect('/living/home')
}

/**
 * Shown once by requireMembership() — to every existing membership (whose
 * consent_at predates this feature) on their next sign-in, and to a new
 * Owner who joined via a code. An administrator lands here too if sign-up
 * could not record their consent (PG-D3). Deliberately NOT under
 * (dashboard) — requireMembership() is what redirects here in the first
 * place, so this page uses the lighter getLivingMembership() check instead,
 * which doesn't itself demand consent, avoiding a redirect loop.
 */
export default async function LivingConsentPage({ searchParams }: { searchParams: Promise<{ failed?: string }> }) {
  const ctx = await getLivingMembership(undefined, { unconfirmedApartment: 'allow' })
  if (!ctx) redirect('/living/login')
  if (ctx.membership.consent_at && ctx.membership.consent_policy_version === LIVING_CONSENT_POLICY_VERSION) redirect('/living/home')
  const { failed } = await searchParams
  const t = translator(START, await getLang())

  return (
    <main id="main" className={styles.shell}>
      <h1 className={styles.title}>{t('consentTitle')}</h1>
      <p className={styles.subtitle}>
        {t('consentLeadA')}<Link href="/living/terms">{t('terms')}</Link>{t('consentLeadB')}<Link href="/living/privacy">{t('privacy')}</Link>{t('consentLeadC')}
      </p>
      {failed ? <p role="alert" className={styles.error}>{t('consentFailed')}</p> : null}
      <form action={agree}>
        <button type="submit" className={theme.button} style={{ width: '100%' }}>
          {t('consentAgree')}
        </button>
      </form>
    </main>
  )
}

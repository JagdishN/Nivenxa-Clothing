'use client'
import { createLivingBrowserClient } from '@/lib/living/supabaseBrowser'
import { OTP_LENGTH } from '@/lib/auth/otp'
import { useEmailOtp } from '@/lib/auth/useEmailOtp'
import type { Lang } from '@/lib/living/i18n-shared'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'
import OtpInput from './OtpInput'
import p from '../_ui/Public.module.scss'
import styles from './AuthForm.module.scss'

/**
 * Living's email-code sign-in (email step + code step), used by the sign-in drawer and by /living/signup. Behaviour comes from the shared hook
 * (src/lib/auth/useEmailOtp.ts, shared with Chess and unchanged): a complete code is verified automatically and only once; wrong, expired, rate-limited
 * and network failures are told apart; resend has a cooldown. Living shows each failure in the reader's language by its kind. `onVerified` runs only
 * after the server has confirmed the code; who may enter which apartment is decided later by membership checks.
 */
export default function LivingOtpFlow({ shouldCreateUser, onVerified, lang = 'en' }: { shouldCreateUser: boolean; onVerified: () => Promise<void> | void; lang?: Lang }) {
  const t = translator(START, lang)
  const otp = useEmailOtp({ getClient: createLivingBrowserClient, shouldCreateUser, onVerified, notFoundMessage: t('errNoAccount') })
  const sending = otp.status === 'sending'
  const verifying = otp.status === 'verifying' || otp.status === 'verified'
  const message = (e: NonNullable<typeof otp.error>) =>
    e.kind === 'email' ? t('errEmail') : e.kind === 'incorrect' ? t('errIncorrect') : e.kind === 'expired' ? t('errExpired') : e.kind === 'network' ? t('errNetwork') : e.kind === 'rate' ? t('errRate') : e.message

  if (otp.step === 'code') {
    return (
      <div>
        <p className={p.hint} style={{ marginBottom: '1rem' }}>{t('codeSent', { n: OTP_LENGTH, email: otp.email.trim() })}</p>
        <div className={p.field}>
          <span className={p.label} id="living-otp-label">{t('codeLabel', { n: OTP_LENGTH })}</span>
          <OtpInput value={otp.code} onChange={otp.setCode} disabled={verifying} invalid={Boolean(otp.error)} labelledBy="living-otp-label" describedBy="living-otp-feedback" />
        </div>
        <div id="living-otp-feedback" style={{ marginTop: '0.75rem' }}>
          {verifying && <p className={p.hint} role="status">{t('verifying')}</p>}
          {otp.error && (
            <div className={p.alert} role="alert">
              {message(otp.error)}
              {otp.error.kind === 'network' && <> <button type="button" className={styles.inlineAction} onClick={() => void otp.retryVerification()} disabled={verifying}>{t('retry')}</button></>}
            </div>
          )}
          {otp.notice && !otp.error && <p className={p.hint} role="status">{t('newCode')}</p>}
        </div>
        <div className={styles.secondaryRow}>
          <button type="button" className={styles.switchStep} onClick={() => void otp.resendCode()} disabled={verifying || sending || otp.cooldown > 0}>
            {sending ? t('sending') : otp.cooldown > 0 ? t('resendIn', { s: otp.cooldown }) : t('resend')}
          </button>
          <button type="button" className={styles.switchStep} onClick={otp.changeEmail} disabled={verifying}>{t('changeEmail')}</button>
        </div>
      </div>
    )
  }

  return (
    <form noValidate className={p.form} onSubmit={(e) => { e.preventDefault(); void otp.sendCode() }}>
      {otp.error && <div className={p.alert} role="alert" id="living-otp-email-error">{message(otp.error)}</div>}
      <div className={p.field}>
        <label className={p.label} htmlFor="living-otp-email">{t('email')}</label>
        <input id="living-otp-email" className={p.input} type="email" autoComplete="email" inputMode="email" placeholder="you@example.com" value={otp.email}
          onChange={(e) => otp.setEmail(e.target.value)} disabled={sending} aria-invalid={otp.error ? true : undefined} aria-describedby={otp.error ? 'living-otp-email-error' : undefined} />
      </div>
      <button type="submit" className={p.btn} disabled={sending} style={{ width: '100%' }}>{sending ? t('sending') : t('sendCode')}</button>
    </form>
  )
}

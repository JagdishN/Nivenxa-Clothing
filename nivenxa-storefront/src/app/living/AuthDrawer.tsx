'use client'
import { useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useRouter } from 'next/navigation'
import { EASE_OUT_EXPO } from '@/lib/motion'
import { createLivingBrowserClient } from '@/lib/living/supabaseBrowser'
import type { Lang } from '@/lib/living/i18n-shared'
import LivingOtpFlow from './_auth/LivingOtpFlow'
import { useDrawerA11y } from '@/lib/auth/useDrawerA11y'
import type { AuthDrawerMode } from './AuthDrawerProvider'
import { START } from './_ui/text/start'
import { translator } from './_ui/i18n'
import styles from './AuthDrawer.module.scss'

/**
 * The in-place sign-in drawer: email code only. After the server confirms the code, a member goes where they were headed (already validated by
 * the page that opened the drawer); an account without an apartment goes to /living/signup, the ONE place where an apartment is registered or joined
 * (the drawer no longer has its own copy of those forms). Account-recovery help is always one click away.
 */
export default function AuthDrawer({ mode, redirectTo, onClose, lang }: { mode: AuthDrawerMode | null; redirectTo: string; onClose: () => void; lang: Lang }) {
  const t = translator(START, lang)
  return (
    <AnimatePresence>
      {mode !== null && (
        <>
          <motion.div className={styles.backdrop} onClick={onClose} aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
          <motion.aside className={styles.drawer} role="dialog" aria-modal="true" aria-label={mode === 'login' ? t('signIn') : t('register')}
            initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ duration: 0.35, ease: EASE_OUT_EXPO }}>
            <AuthDrawerPanel mode={mode} redirectTo={redirectTo} onClose={onClose} lang={lang} />
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  )
}

function AuthDrawerPanel({ mode, redirectTo, onClose, lang }: { mode: AuthDrawerMode; redirectTo: string; onClose: () => void; lang: Lang }) {
  const router = useRouter()
  const panel = useRef<HTMLDivElement>(null)
  useDrawerA11y(panel, onClose)
  const t = translator(START, lang)

  async function afterVerified() {
    const supabase = createLivingBrowserClient()
    const { data: { user } } = await supabase.auth.getUser()
    const { data: membership, error } = user ? await supabase.from('living_memberships').select('id').eq('user_id', user.id).maybeSingle() : { data: null, error: null }
    onClose()
    // RV-10: when the membership could not be read, the app itself decides on the server (and says so if it still cannot); only a person who really has none goes to sign-up
    router.push(user && (membership || error) ? redirectTo : '/living/signup')
    router.refresh()
  }

  return (
    <div ref={panel}>
      <button type="button" className={styles.close} onClick={onClose} aria-label={t('close')}>×</button>
      <header className={styles.header}>
        <p className={styles.eyebrow}>{t('account')}</p>
        <h2 className={styles.title}>{mode === 'login' ? t('signIn') : t('register')}</h2>
        <p className={styles.subtitle}>{mode === 'login' ? t('signInLead') : t('registerLead')}</p>
      </header>
      <LivingOtpFlow shouldCreateUser={mode === 'signup'} onVerified={afterVerified} lang={lang} />
      <details className={styles.trouble}>
        <summary>{t('troubleTitle')}</summary>
        <ul><li>{t('trouble1')}</li><li>{t('trouble2')}</li><li>{t('trouble3')}</li><li>{t('trouble4')}</li></ul>
      </details>
    </div>
  )
}

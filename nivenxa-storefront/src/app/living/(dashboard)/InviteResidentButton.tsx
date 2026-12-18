'use client'
import { useEffect, useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import theme from '../LivingTheme.module.scss'
import styles from './InviteResidentButton.module.scss'

/**
 * Demotes the Join Code from a permanent Overview KPI into an on-demand
 * action — most Admin sessions never need to look at it. Same modal shell
 * pattern as FeedbackModal (backdrop + centered card, Escape-to-close).
 */
export default function InviteResidentButton({ apartmentName, joinCode }: { apartmentName: string; joinCode: string }) {
  const t = translator(COMM, useLang())
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onEsc)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onEsc)
      document.body.style.overflow = ''
    }
  }, [open])

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(joinCode)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard permission denied/unavailable — the code is still shown on screen to copy by hand.
    }
  }

  const shareText = t('inviteShareText', { apartment: apartmentName, code: joinCode })
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`

  return (
    <>
      <button type="button" className={theme.buttonGhost} onClick={() => setOpen(true)}>
        {t('inviteButton')}
      </button>

      {open && (
        <div className={styles.backdrop} onClick={() => setOpen(false)} role="presentation">
          <div className={styles.card} role="dialog" aria-modal="true" aria-label={t('inviteTitle')} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label={t('inviteClose')}>
              ×
            </button>
            <h2 className={styles.title}>{t('inviteTitle')}</h2>
            <p className={styles.subtitle}>{t('inviteSubtitle')}</p>

            <div className={styles.codeRow}>
              <span className={styles.code}>{joinCode}</span>
              <button type="button" className={theme.buttonGhost} onClick={handleCopy}>
                {copied ? t('inviteCopied') : t('inviteCopy')}
              </button>
            </div>

            <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={theme.button} style={{ display: 'block', textAlign: 'center' }}>
              {t('inviteWhatsApp')}
            </a>
          </div>
        </div>
      )}
    </>
  )
}

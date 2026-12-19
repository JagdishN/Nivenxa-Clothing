'use client'
import { useRef, useState } from 'react'
import { openModal } from '../_ui/modal'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import theme from '../LivingTheme.module.scss'
import styles from './InviteResidentButton.module.scss'

/**
 * Demotes the Join Code from a permanent Overview KPI into an on-demand
 * action — most Admin sessions never need to look at it. Same modal shell
 * pattern as FeedbackModal (backdrop + centered card, Escape-to-close).
 * CR-06: now a native <dialog>, so Tab stays inside, Escape closes and focus returns to the Invite button; focus starts on Copy.
 */
export default function InviteResidentButton({ apartmentName, joinCode }: { apartmentName: string; joinCode: string }) {
  const t = translator(COMM, useLang())
  const dlg = useRef<HTMLDialogElement>(null)
  const [copied, setCopied] = useState(false)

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
      <button type="button" className={theme.buttonGhost} aria-haspopup="dialog" onClick={() => openModal(dlg.current)}>
        {t('inviteButton')}
      </button>

      <dialog ref={dlg} className={styles.card} aria-labelledby="invite-title" aria-describedby="invite-sub" onClick={(e) => { if (e.target === e.currentTarget) dlg.current?.close() }}>
        <div className={styles.body}>
          <button type="button" className={styles.close} onClick={() => dlg.current?.close()} aria-label={t('inviteClose')}>
            ×
          </button>
          <h2 id="invite-title" className={styles.title}>{t('inviteTitle')}</h2>
          <p id="invite-sub" className={styles.subtitle}>{t('inviteSubtitle')}</p>

          <div className={styles.codeRow}>
            <span className={styles.code}>{joinCode}</span>
            <button type="button" className={theme.buttonGhost} data-initial-focus onClick={handleCopy}>
              {copied ? t('inviteCopied') : t('inviteCopy')}
            </button>
          </div>

          <a href={whatsappHref} target="_blank" rel="noopener noreferrer" className={theme.button} style={{ display: 'block', textAlign: 'center' }}>
            {t('inviteWhatsApp')}
          </a>
        </div>
      </dialog>
    </>
  )
}

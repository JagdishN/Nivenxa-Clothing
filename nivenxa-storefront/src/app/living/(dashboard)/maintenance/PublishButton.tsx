'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import theme from '../../LivingTheme.module.scss'
import styles from '../ConfirmDialog.module.scss'

/**
 * Own modal, not window.confirm() — same reason as every other confirm in
 * this app (see StartPeriodForm/EditPeriodForm/ConfirmSubmitButton):
 * window.confirm() can be silently auto-rejected in some embedded/sandboxed
 * browser contexts, which would make the button look like it does nothing.
 */
export default function PublishButton({ action }: { action: () => Promise<void> }) {
  const t = translator(LMT, useLang())
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)

  async function handleConfirm() {
    setPending(true)
    await action()
    setPending(false)
    setOpen(false)
  }

  return (
    <>
      <button type="button" className={theme.button} onClick={() => setOpen(true)}>
        {t('publish')}
      </button>
      {open && (
        <div className={styles.overlay} onClick={() => !pending && setOpen(false)}>
          <div className={styles.dialog} role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <p className={styles.message}>{t('publishWarning')}</p>
            <div className={styles.actions}>
              <button type="button" className={styles.cancel} disabled={pending} onClick={() => setOpen(false)}>
                {t('cancel')}
              </button>
              <button type="button" className={styles.confirm} disabled={pending} onClick={handleConfirm}>
                {pending ? t('publishing') : t('publish')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

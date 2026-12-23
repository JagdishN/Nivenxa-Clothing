'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import { buttonClass } from '@/app/living/_ui/Button'
import ConfirmDialog from '../ConfirmDialog'

/**
 * Own modal, not window.confirm() — same reason as every other confirm in
 * this app (see StartPeriodForm/EditPeriodForm/ConfirmSubmitButton):
 * window.confirm() can be silently auto-rejected in some embedded/sandboxed
 * browser contexts, which would make the button look like it does nothing.
 * CR-06: publishing cannot be undone, so focus starts on Cancel and Enter or a double click cannot publish twice (shared ConfirmDialog).
 */
export default function PublishButton({ action }: { action: () => Promise<void> }) {
  const t = translator(LMT, useLang())
  const [open, setOpen] = useState(false)

  return (
    <>
      <button type="button" className={buttonClass('primary')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('publish')}
      </button>
      <ConfirmDialog open={open} message={t('publishWarning')} cancelLabel={t('cancel')} confirmLabel={t('publish')} pendingLabel={t('publishing')}
        onConfirm={action} onClose={() => setOpen(false)} />
    </>
  )
}

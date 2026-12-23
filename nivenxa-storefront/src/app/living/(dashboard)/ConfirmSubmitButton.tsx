'use client'

import { useState } from 'react'
import type { ReactNode } from 'react'
import ConfirmDialog from './ConfirmDialog'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'

/**
 * A button that runs a server action after our own confirm dialog — not
 * window.confirm(), and not dependent on living inside a <form>. `formAction`
 * is called directly (Next runs a bound server action just fine outside form
 * submission, redirect() included), which also means this works correctly as
 * a bare list item, not just inside a wrapping <form> for the row.
 * CR-06: the dialog is the shared native ConfirmDialog (focus starts on Cancel; Escape closes; the action runs once).
 *
 * `formAction` must already be bound to whatever row it targets (e.g.
 * `deleteFooAction.bind(null, row.id)`) — any trailing FormData we pass is
 * ignored by every action written against this component.
 */
export default function ConfirmSubmitButton({
  formAction,
  confirmMessage,
  className,
  title,
  confirmLabel,
  pendingLabel,
  children,
}: {
  formAction: (formData: FormData) => void
  confirmMessage: string
  className?: string
  title?: string
  /** What the confirming button says when the action is not "Delete" (an undo, for example). */
  confirmLabel?: string
  pendingLabel?: string
  children: ReactNode
}) {
  const t = translator(COMM, useLang())
  const [open, setOpen] = useState(false)

  return (
    <>
      <button type="button" title={title} aria-label={title} className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {children}
      </button>
      <ConfirmDialog open={open} message={confirmMessage} cancelLabel={t('cancel')} confirmLabel={confirmLabel ?? t('delete')} pendingLabel={pendingLabel ?? t('deleting')}
        onConfirm={async () => { await formAction(new FormData()) }} onClose={() => setOpen(false)} />
    </>
  )
}

'use client'
import { useEffect, useId, useRef, useTransition } from 'react'
import { isDeliberate, openModal } from '../_ui/modal'
import { buttonClass } from '../_ui/Button'
import { useKit } from '../_ui/Kit'
import styles from './ConfirmDialog.module.scss'

/**
 * CR-06: the one confirmation dialog for the maintenance and community screens (publish a period, change its dates, start a new one, delete a record).
 * A native <dialog> opened with showModal: the page behind is inert, so Tab stays inside; focus starts on Cancel, never on the action; Escape or a click on
 * the shaded area closes it, except while the action is running; focus returns to the element that opened it. The action runs at most once per opening:
 * a second press, a double click or Enter held down cannot run it again. Every label comes from the caller's dictionary.
 */
export default function ConfirmDialog({ open, title, message, cancelLabel, confirmLabel, pendingLabel, onConfirm, onClose }: {
  open: boolean
  title?: string
  message: string
  cancelLabel: string
  confirmLabel: string
  pendingLabel: string
  onConfirm: () => Promise<void> | void
  onClose: () => void
}) {
  const d = useRef<HTMLDialogElement>(null)
  const running = useRef(false)
  const [pending, start] = useTransition()
  const id = useId(), kit = useKit()
  useEffect(() => { const el = d.current; if (!el) return; if (open && !el.open) openModal(el); if (!open && el.open) el.close() }, [open])

  // In a transition, as Next.js asks for a server action that is started by a button. Called directly, the changed page arrived but was sometimes not drawn until something else on the screen changed
  // (found in the production build, 20 Dec 2026): the person saw neither the result nor the message.
  function confirm(e: React.MouseEvent) {
    if (running.current || !isDeliberate(e)) return
    running.current = true
    start(async () => { try { await onConfirm() } finally { running.current = false; d.current?.close() } })
  }

  return (
    <dialog ref={d} className={styles.dialog} role="alertdialog" aria-labelledby={title ? `${id}-t` : `${id}-m`} aria-describedby={title ? `${id}-m` : undefined}
      onCancel={(e) => { if (running.current) e.preventDefault() }}
      onClose={(e) => { if (e.target === e.currentTarget) onClose() }}
      onClick={(e) => { if (e.target === e.currentTarget && !running.current) d.current?.close() }}>
      <div className={styles.body}>
        {title ? <h2 id={`${id}-t`} className={styles.title}>{title}</h2> : null}
        <p id={`${id}-m`} className={styles.message}>{message}</p>
        <div className={styles.actions}>
          <button type="button" className={kit ? buttonClass('secondary') : styles.cancel} data-initial-focus disabled={pending} onClick={() => d.current?.close()}>{cancelLabel}</button>
          <button type="button" className={kit ? buttonClass('danger') : styles.confirm} aria-disabled={pending || undefined} onClick={confirm}>{pending ? pendingLabel : confirmLabel}</button>
        </div>
      </div>
    </dialog>
  )
}

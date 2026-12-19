'use client'
import { useRef, useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import theme from '../../LivingTheme.module.scss'
import ConfirmDialog from '../ConfirmDialog'

/**
 * Same server action either way — this just gates the submit behind a
 * confirm step first, since it edits an ALREADY-EXISTING period's dates in
 * place (as opposed to "Start a new billing period", which is always a
 * fresh row and needs no such warning).
 *
 * Uses our own modal, not window.confirm() — window.confirm() can be
 * silently auto-rejected in some embedded/sandboxed browser contexts (no
 * dialog ever shows, it just returns false), which would preventDefault()
 * the submit and make the button look like it does nothing at all.
 */
export default function EditPeriodForm({
  action,
  defaultStart,
  defaultEnd,
}: {
  action: (formData: FormData) => void
  defaultStart: string
  defaultEnd: string
}) {
  const t = translator(LMT, useLang())
  const formRef = useRef<HTMLFormElement>(null)
  const [open, setOpen] = useState(false)

  async function handleConfirm() {
    if (!formRef.current) return
    await action(new FormData(formRef.current))
  }

  return (
    <>
      <form
        ref={formRef}
        action={action}
        onSubmit={(e) => {
          e.preventDefault()
          setOpen(true)
        }}
        style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}
      >
        <div className={theme.field} style={{ marginBottom: 0 }}>
          <label className={theme.label} htmlFor="edit_period_start">
            {t('fromDate')}
          </label>
          <input id="edit_period_start" name="period_start" type="date" className={theme.input} defaultValue={defaultStart} required />
        </div>
        <div className={theme.field} style={{ marginBottom: 0 }}>
          <label className={theme.label} htmlFor="edit_period_end">
            {t('toDate')}
          </label>
          <input id="edit_period_end" name="period_end" type="date" className={theme.input} defaultValue={defaultEnd} required />
        </div>
        <button type="submit" className={theme.buttonGhost}>
          {t('updateDates')}
        </button>
      </form>

      <ConfirmDialog open={open} message={t('editWarning')} cancelLabel={t('cancel')} confirmLabel={t('updateDates')} pendingLabel={t('updating')}
        onConfirm={handleConfirm} onClose={() => setOpen(false)} />
    </>
  )
}

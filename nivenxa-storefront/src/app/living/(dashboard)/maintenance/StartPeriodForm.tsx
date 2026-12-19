'use client'
import { useRef, useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import theme from '../../LivingTheme.module.scss'
import ConfirmDialog from '../ConfirmDialog'

/**
 * Same startPeriodAction either way — this just adds a confirm step first
 * when `warningMessage` is non-null, i.e. the period being superseded hasn't
 * been fully closed out yet (not published to Owners, or published but its
 * Financial Statement hasn't been — see previousPeriodWarning in page.tsx).
 * No warning at all once that period is genuinely finished, so the normal
 * publish-then-start-new flow isn't nagged every time.
 *
 * Uses our own modal, not window.confirm() — window.confirm() can be
 * silently auto-rejected in some embedded/sandboxed browser contexts (no
 * dialog ever shows, it just returns false), which would preventDefault()
 * the submit and make the button look like it does nothing at all. Every
 * other confirm in this app (ConfirmSubmitButton) already avoids this for
 * the same reason — this follows that same pattern instead of window.confirm().
 */
export default function StartPeriodForm({
  action,
  defaultStart,
  defaultEnd,
  warningMessage,
}: {
  action: (formData: FormData) => void
  defaultStart: string
  defaultEnd: string
  warningMessage: string | null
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
          if (!warningMessage) return
          e.preventDefault()
          setOpen(true)
        }}
        style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}
      >
        <div className={theme.field} style={{ marginBottom: 0 }}>
          <label className={theme.label} htmlFor="period_start">
            {t('fromDate')}
          </label>
          <input id="period_start" name="period_start" type="date" className={theme.input} defaultValue={defaultStart} required />
        </div>
        <div className={theme.field} style={{ marginBottom: 0 }}>
          <label className={theme.label} htmlFor="period_end">
            {t('toDate')}
          </label>
          <input id="period_end" name="period_end" type="date" className={theme.input} defaultValue={defaultEnd} required />
        </div>
        <button type="submit" className={theme.button}>
          {t('startPeriod')}
        </button>
      </form>

      <ConfirmDialog open={open} message={warningMessage ?? ''} cancelLabel={t('cancel')} confirmLabel={t('startAnyway')} pendingLabel={t('starting')}
        onConfirm={handleConfirm} onClose={() => setOpen(false)} />
    </>
  )
}

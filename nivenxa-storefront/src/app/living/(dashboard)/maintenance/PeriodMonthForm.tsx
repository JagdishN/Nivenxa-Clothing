'use client'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import { formatMonthLabel } from '@/lib/living/format'
import { buttonClass } from '@/app/living/_ui/Button'
import theme from '../../LivingTheme.module.scss'

/**
 * Chooses the calendar month of a billing period (RV-05): to start a new one, or to move the open one to another month. One whole month is the only choice, so no date can be mistyped.
 * `warning` asks first, with our own dialog: the period that is left has not been closed yet, or an open period gets other dates.
 */
export default function PeriodMonthForm({ action, months, selected, mode, warning }: {
  action: (formData: FormData) => Promise<KeepResult>
  months: string[]
  selected: string
  mode: 'start' | 'move'
  warning: string | null
}) {
  const lang = useLang(), t = translator(LMT, lang), id = mode === 'start' ? 'period_month' : 'edit_period_month'
  return (
    <KeepForm action={action} label={t(mode === 'start' ? 'startNewPeriod' : 'editPeriod')} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}
      ask={warning ? { message: warning, cancel: t('cancel'), confirm: t(mode === 'start' ? 'startAnyway' : 'updateDates'), pending: t(mode === 'start' ? 'starting' : 'updating') } : null}>
      <div className={theme.field} style={{ marginBottom: 0 }}>
        <label className={theme.label} htmlFor={id}>{t('periodMonth')}</label>
        <select id={id} name="period_month" className={theme.select} defaultValue={selected} required>
          {months.map((m) => <option key={m} value={m}>{formatMonthLabel(m, lang)}</option>)}
        </select>
      </div>
      <button type="submit" className={buttonClass(mode === 'start' ? 'primary' : 'secondary')}>{t(mode === 'start' ? 'startPeriod' : 'updateDates')}</button>
    </KeepForm>
  )
}

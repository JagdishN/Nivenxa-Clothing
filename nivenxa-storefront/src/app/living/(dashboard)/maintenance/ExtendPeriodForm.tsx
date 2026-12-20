'use client'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import { formatMonthLabel, formatPeriodLabel } from '@/lib/living/format'
import { lastOfMonth, monthsOf } from '@/lib/living/periodMonths'
import type { MaintenanceLineItem } from '@/lib/living/types'
import theme from '../../LivingTheme.module.scss'

/**
 * RV-05: the open period that is not a whole calendar month goes on to the end of its last month, once. Nothing is worked out by day: the person reviews every cost for the longer period, says which month's
 * water belongs to it and why it is extended, and confirms. The database keeps the earlier dates and costs, and checks everything again.
 */
export default function ExtendPeriodForm({ action, start, end, lines }: { action: (formData: FormData) => Promise<KeepResult>; start: string; end: string; lines: MaintenanceLineItem[] }) {
  const lang = useLang(), t = translator(LMT, lang), newEnd = lastOfMonth(end), months = monthsOf(start, newEnd)
  return (
    <KeepForm action={action} label={t('extendTitle')}
      ask={{ message: t('extendAsk', { from: formatPeriodLabel(start, end, lang), to: formatPeriodLabel(start, newEnd, lang) }), cancel: t('cancel'), confirm: t('extendDo'), pending: t('updating') }}>
      <input type="hidden" name="seen_end" value={end} />
      <div className={theme.tableScroll}>
        <table className={theme.table}>
          <thead><tr><th>{t('item')}</th><th className={theme.num}>{t('costNow')}</th><th className={theme.num}>{t('costLonger')}</th></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}<input type="hidden" name={`line_name_${i}`} value={l.description} /></td>
                <td className={theme.num}>{l.amount}</td>
                <td><input name={`line_amount_${i}`} aria-label={t('amountFor', { item: l.description })} className={theme.input} type="number" step="0.01" defaultValue={l.amount} required /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={theme.field} style={{ marginTop: '1rem' }}>
        <label className={theme.label} htmlFor="extend_water">{t('extendWater')}</label>
        <select id="extend_water" name="water_month" className={theme.select} defaultValue="" required>
          <option value="" disabled>{t('chooseMonth')}</option>
          {months.map((m) => <option key={m} value={m}>{formatMonthLabel(m, lang)}</option>)}
        </select>
      </div>
      <div className={theme.field}>
        <label className={theme.label} htmlFor="extend_reason">{t('extendReason')}</label>
        <input id="extend_reason" name="reason" className={theme.input} minLength={5} maxLength={300} required />
      </div>
      <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', marginBottom: '1rem' }}>
        <input type="checkbox" name="reviewed" value="yes" required /> <span>{t('extendReviewed')}</span>
      </label>
      <button type="submit" className={theme.button}>{t('extendDo')}</button>
    </KeepForm>
  )
}

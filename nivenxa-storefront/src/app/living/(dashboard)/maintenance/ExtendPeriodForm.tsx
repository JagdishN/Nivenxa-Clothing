'use client'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import { formatMonthLabel, formatPeriodLabel } from '@/lib/living/format'
import { lastOfMonth, monthsOf } from '@/lib/living/periodMonths'
import type { MaintenanceLineItem } from '@/lib/living/types'
import { buttonClass } from '@/app/living/_ui/Button'
import Table from '@/app/living/_ui/Table'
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
      <Table fields caption={t('extendTitle')} rows={lines.map((l, i) => ({ ...l, i }))} rowKey={(l) => String(l.i)} columns={[
        { key: 'd', label: t('item'), render: (l) => <>{l.description}<input type="hidden" name={`line_name_${l.i}`} value={l.description} /></> },
        { key: 'n', label: t('costNow'), numeric: true, part: 'amount', render: (l) => l.amount },
        { key: 'l', label: t('costLonger'), numeric: true, render: (l) => <input name={`line_amount_${l.i}`} aria-label={t('amountFor', { item: l.description })} className={theme.input} type="number" inputMode="decimal" step="0.01" defaultValue={l.amount} required /> },
      ]} />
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
      <button type="submit" className={buttonClass('primary')}>{t('extendDo')}</button>
    </KeepForm>
  )
}

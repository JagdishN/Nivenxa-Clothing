'use client'
import s from '@/app/living/_ui/ui.module.scss'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { callFinance } from '@/lib/living/api/clientFinance'
import { MIN_MONTHS, MAX_MONTHS, cycleNotice, beforeBillingNote, currentLabel, nextLabel, type CycleInfo, type RecoveryValue } from '@/lib/living/cycleLogic'

// Which billing cycle recovery starts in, and whether it is spread over several months. The publication state comes from the database view (never asked of the administrator): when the current cycle is
// unpublished the administrator chooses current or next; when it is published only the information is shown. The database re-checks both at save time.
export { DEFAULT_RECOVERY, monthLabel, resolvePlan, MIN_MONTHS, MAX_MONTHS } from '@/lib/living/cycleLogic'
export type { CycleInfo, RecoveryValue } from '@/lib/living/cycleLogic'

/** Loads the cycle options of an expense from the database (package 6c). */
export async function loadCycle(apartmentId: string, expenseDate: string): Promise<{ ok: true; data: CycleInfo } | { ok: false; message: string }> {
  const r = await callFinance<CycleInfo>(`apartments/${apartmentId}/ops/expense/cycle-options`, { expenseDate })
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

export default function RecoveryChoice({ today, cycle, value, onChange, error, idPrefix = 'rc' }: { today: string; cycle: CycleInfo; value: RecoveryValue; onChange: (v: RecoveryValue) => void; error?: string | null; idPrefix?: string }) {
  const set = (p: Partial<RecoveryValue>) => onChange({ ...value, ...p })
  const t = useT(EXPENSE), lang = useLang()
  const before = beforeBillingNote(cycle, lang), notice = cycleNotice(cycle, today, lang)
  return (
    <div>
      {before ? <p className={s.infoBox} role="note">{before}</p> : null}
      {notice
        ? <p className={s.infoBox} role="note">{notice}</p>
        : (
          <fieldset className={s.radioGroup}>
            <legend>{t('includeIn')}</legend>
            <div className={s.radioRow}>
              <label className={s.check}><input type="radio" name={`${idPrefix}-cycle`} checked={value.cycle === 'current'} onChange={() => set({ cycle: 'current' })} /> {currentLabel(cycle, lang)}</label>
              <label className={s.check}><input type="radio" name={`${idPrefix}-cycle`} checked={value.cycle === 'next'} onChange={() => set({ cycle: 'next' })} /> {nextLabel(cycle, lang)}</label>
            </div>
          </fieldset>)}
      <fieldset className={s.radioGroup}>
        <legend>{t('spread')}</legend>
        <div className={s.radioRow}>
          <label className={s.check}><input type="radio" name={`${idPrefix}-spread`} checked={value.spread === 'no'} onChange={() => set({ spread: 'no' })} /> {t('no')}</label>
          <label className={s.check}><input type="radio" name={`${idPrefix}-spread`} checked={value.spread === 'yes'} onChange={() => set({ spread: 'yes' })} /> {t('yes')}</label>
        </div>
      </fieldset>
      {value.spread === 'yes' ? (
        <div className={s.field}>
          <label htmlFor={`${idPrefix}-months`}>{t('months')}</label>
          <input id={`${idPrefix}-months`} className={s.input} type="number" inputMode="numeric" min={MIN_MONTHS} max={MAX_MONTHS} step={1} value={value.months} onChange={(e) => set({ months: e.target.value })} aria-invalid={error ? true : undefined} aria-describedby={`${idPrefix}-months-h`} />
          <span id={`${idPrefix}-months-h`} className={s.sub}>{t('monthsHint', { a: MIN_MONTHS, b: MAX_MONTHS })}</span>
          {error ? <span className={s.fieldError} role="alert">{error}</span> : null}
        </div>) : null}
    </div>
  )
}

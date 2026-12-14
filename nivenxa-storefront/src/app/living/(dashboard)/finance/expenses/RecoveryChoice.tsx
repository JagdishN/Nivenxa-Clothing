'use client'
import s from '@/app/living/_ui/ui.module.scss'
import { callFinance } from '@/lib/living/api/clientFinance'
import { MIN_MONTHS, MAX_MONTHS, monthLabel, cycleNotice, beforeBillingNote, currentLabel, type CycleInfo, type RecoveryValue } from '@/lib/living/cycleLogic'

// Which billing cycle recovery starts in, and whether it is spread over several months. The publication state comes from the database view (never asked of the administrator): when the current cycle is
// unpublished the administrator chooses current or next; when it is published only the information is shown. The database re-checks both at save time.
export { DEFAULT_RECOVERY, monthLabel, resolvePlan, MIN_MONTHS, MAX_MONTHS } from '@/lib/living/cycleLogic'
export type { CycleInfo, RecoveryValue } from '@/lib/living/cycleLogic'

/** Loads the cycle options of an expense from the database (package 6c). */
export async function loadCycle(apartmentId: string, expenseDate: string): Promise<{ ok: true; data: CycleInfo } | { ok: false; message: string }> {
  const r = await callFinance<CycleInfo>(`apartments/${apartmentId}/ops/expense/cycle-options`, { expenseDate })
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.message }
}

export default function RecoveryChoice({ cycle, value, onChange, error, idPrefix = 'rc' }: { cycle: CycleInfo; value: RecoveryValue; onChange: (v: RecoveryValue) => void; error?: string | null; idPrefix?: string }) {
  const set = (p: Partial<RecoveryValue>) => onChange({ ...value, ...p })
  return (
    <div>
      {beforeBillingNote(cycle) ? <p className={s.infoBox} role="note">{beforeBillingNote(cycle)}</p> : null}
      {cycleNotice(cycle)
        ? <p className={s.infoBox} role="note">{cycleNotice(cycle)}</p>
        : (
          <fieldset className={s.radioGroup}>
            <legend>Include expense in:</legend>
            <div className={s.radioRow}>
              <label className={s.check}><input type="radio" name={`${idPrefix}-cycle`} checked={value.cycle === 'current'} onChange={() => set({ cycle: 'current' })} /> {currentLabel(cycle)}</label>
              <label className={s.check}><input type="radio" name={`${idPrefix}-cycle`} checked={value.cycle === 'next'} onChange={() => set({ cycle: 'next' })} /> Next billing cycle ({monthLabel(cycle.next_month)})</label>
            </div>
          </fieldset>)}
      <fieldset className={s.radioGroup}>
        <legend>Spread across multiple months?</legend>
        <div className={s.radioRow}>
          <label className={s.check}><input type="radio" name={`${idPrefix}-spread`} checked={value.spread === 'no'} onChange={() => set({ spread: 'no' })} /> No</label>
          <label className={s.check}><input type="radio" name={`${idPrefix}-spread`} checked={value.spread === 'yes'} onChange={() => set({ spread: 'yes' })} /> Yes</label>
        </div>
      </fieldset>
      {value.spread === 'yes' ? (
        <div className={s.field}>
          <label htmlFor={`${idPrefix}-months`}>Number of months</label>
          <input id={`${idPrefix}-months`} className={s.input} type="number" inputMode="numeric" min={MIN_MONTHS} max={MAX_MONTHS} step={1} value={value.months} onChange={(e) => set({ months: e.target.value })} aria-invalid={error ? true : undefined} aria-describedby={`${idPrefix}-months-h`} />
          <span id={`${idPrefix}-months-h`} className={s.sub}>Whole months, {MIN_MONTHS} to {MAX_MONTHS}. The amount is shared equally; any rounding difference is placed so the instalments add up exactly.</span>
          {error ? <span className={s.fieldError} role="alert">{error}</span> : null}
        </div>) : null}
    </div>
  )
}

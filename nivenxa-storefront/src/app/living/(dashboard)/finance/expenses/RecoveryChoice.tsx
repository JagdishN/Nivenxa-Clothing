'use client'
import s from '../ui.module.scss'

// Which billing cycle recovery starts in, and whether it is spread over several months. The publication state comes from the database view (never asked of the administrator): when the current cycle is
// unpublished the administrator chooses current or next; when it is published only the information is shown. The database re-checks both at save time.
export interface CycleInfo { current_month: string; current_published: boolean; next_month: string; first_open_month: string }
export interface RecoveryValue { cycle: 'current' | 'next'; spread: 'no' | 'yes'; months: string }
export const DEFAULT_RECOVERY: RecoveryValue = { cycle: 'current', spread: 'no', months: '2' }
export const MIN_MONTHS = 2, MAX_MONTHS = 24

export const monthLabel = (m: string): string => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** The plan to send, or the inline problem. Pure, so it is unit-testable. */
export function resolvePlan(cycle: CycleInfo, v: RecoveryValue): { ok: true; firstCycle: string; months: number } | { ok: false; field: 'months'; message: string } {
  const firstCycle = cycle.current_published || v.cycle === 'next' ? cycle.next_month : cycle.first_open_month
  if (v.spread === 'no') return { ok: true, firstCycle: firstCycle.slice(0, 10), months: 1 }
  const raw = v.months.trim()
  if (!/^\d+$/.test(raw)) return { ok: false, field: 'months', message: `Enter a whole number of months from ${MIN_MONTHS} to ${MAX_MONTHS}.` }
  const n = Number(raw)
  if (n < MIN_MONTHS || n > MAX_MONTHS) return { ok: false, field: 'months', message: `The number of months must be from ${MIN_MONTHS} to ${MAX_MONTHS}.` }
  return { ok: true, firstCycle: firstCycle.slice(0, 10), months: n }
}

export default function RecoveryChoice({ cycle, value, onChange, error, idPrefix = 'rc' }: { cycle: CycleInfo; value: RecoveryValue; onChange: (v: RecoveryValue) => void; error?: string | null; idPrefix?: string }) {
  const set = (p: Partial<RecoveryValue>) => onChange({ ...value, ...p })
  return (
    <div>
      {cycle.current_published
        ? <p className={s.infoBox} role="note">This expense will be included in the next billing cycle — {monthLabel(cycle.next_month)}, as the current cycle has already been published.</p>
        : (
          <fieldset className={s.radioGroup}>
            <legend>Include expense in:</legend>
            <div className={s.radioRow}>
              <label className={s.check}><input type="radio" name={`${idPrefix}-cycle`} checked={value.cycle === 'current'} onChange={() => set({ cycle: 'current' })} /> Current billing cycle ({monthLabel(cycle.first_open_month)})</label>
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

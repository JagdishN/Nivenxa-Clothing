'use client'
import { buttonClass } from '@/app/living/_ui/Button'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import RecoveryChoice, { DEFAULT_RECOVERY, loadCycle, monthLabel, resolvePlan, type CycleInfo, type RecoveryValue } from './RecoveryChoice'
import s from '@/app/living/_ui/ui.module.scss'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'

export interface PlanRow { expense_id: string; first_cycle: string; months: number }
type Next = { kind: 'plan'; plan: { firstCycle: string; months: number } } | { kind: 'schedule' }

/** Recovery plan of one expense: shows the saved plan, lets a manager set one (cycle, spread), and creates the schedule from it once the expense is recognised. The database re-checks publication at every step; if a cycle was
 *  published meanwhile the user is asked before recovery moves to the next open cycle. */
export default function RecoveryPlanPanel({ today, apartmentId, expenseId, expenseDate, plan, status, decision, scheduleMissing }: { today: string; apartmentId: string; expenseId: string; expenseDate: string; plan: PlanRow | null; status: string; decision: string; scheduleMissing: boolean }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(EXPENSE), lang = useLang(), errText = useErrorText()
  const ml = (m: string) => monthLabel(m, lang)
  const [rc, setRc] = useState<RecoveryValue>(DEFAULT_RECOVERY), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [pending, setPending] = useState<Next | null>(null), [shiftMonth, setShiftMonth] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)
  const [cycle, setCycle] = useState<CycleInfo | null>(null)
  useEffect(() => { let live = true; void loadCycle(apartmentId, expenseDate).then((r) => { if (live && r.ok) setCycle(r.data) }); return () => { live = false } }, [apartmentId, expenseDate])
  if (decision !== 'recover' || status === 'rejected' || status === 'voided') return null

  async function run(next: Next, confirmShift: boolean) {
    setBusy(true); setErr(null)
    const r = next.kind === 'plan'
      ? await callFinance(`apartments/${apartmentId}/ops/expense/plan-recovery`, { expenseId, firstCycle: next.plan.firstCycle, months: next.plan.months, ...(confirmShift ? { confirmShift: true } : {}) })
      : await callFinance(`expenses/${expenseId}/schedule-recovery`, confirmShift ? { confirmShift: true } : {})
    setBusy(false)
    if (r.ok) { dlg.current?.close(); notify('ok', next.kind === 'plan' ? t('planSaved') : t('scheduleMade')); router.refresh(); return }
    if (r.reason === 'cycle_published') {
      const v = await loadCycle(apartmentId, expenseDate)
      setShiftMonth(v.ok ? v.data.default_month : (cycle?.next_month ?? '')); setPending(next); openModal(dlg.current); return
    }
    const m = errText(r); setErr(m); notify('bad', m)
  }

  return (
    <div style={{ marginTop: '1rem' }}>
      <h3 style={{ marginBottom: '0.25rem' }}>{t('recoveryFromFlats')}</h3>
      {plan ? <p>{plan.months === 1 ? t('planOne', { m: ml(plan.first_cycle) }) : t('planMany', { n: plan.months, m: ml(plan.first_cycle) })} <StatusBadge tone={scheduleMissing ? 'warn' : 'ok'}>{scheduleMissing ? t('scheduleMissing') : t('planned')}</StatusBadge></p> : <p className={s.sub}>{t('noPlan')}</p>}
      {!plan && cycle ? (
        <>
          <RecoveryChoice today={today} idPrefix={`plan-${expenseId}`} cycle={cycle} value={rc} onChange={setRc} error={err} />
          <div className={s.actions}><button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => { const p = resolvePlan(cycle, rc, lang); if (!p.ok) { setErr(p.message); return } void run({ kind: 'plan', plan: p }, false) }}>{t('savePlan')}</button></div><p className={s.sub}>{t('planEffect')}</p>
        </>) : null}
      {plan && status === 'recognised' && scheduleMissing ? <div className={s.actions}><button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void run({ kind: 'schedule' }, false)}>{t('makeSchedule')}</button><span className={s.sub}>{t('schedNote')}</span></div> : null}
      {plan && status !== 'recognised' ? <p className={s.sub}>{t('scheduleAfter')}</p> : null}
      {err && (plan || !cycle) ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-labelledby={`shift-${expenseId}`} onCancel={(e) => { if (busy) e.preventDefault(); else setPending(null) }}>
        <h2 id={`shift-${expenseId}`}>{t('cyclePublished')}</h2>
        <p>{t('shiftLead', { month: shiftMonth ? ml(shiftMonth) : t('nextCycle') })}</p>
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} data-initial-focus disabled={busy} onClick={() => { dlg.current?.close(); setPending(null) }}>{t('dontContinue')}</button><button type="button" className={buttonClass('primary')} aria-disabled={busy || undefined} onClick={(e) => { if (!busy && isDeliberate(e) && pending) void run(pending, true) }}>{t('startIn', { month: shiftMonth ? ml(shiftMonth) : t('nextCycle') })}</button></div>
      </dialog>
    </div>
  )
}

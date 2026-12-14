'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import RecoveryChoice, { DEFAULT_RECOVERY, loadCycle, monthLabel, resolvePlan, type CycleInfo, type RecoveryValue } from './RecoveryChoice'
import s from '@/app/living/_ui/ui.module.scss'

export interface PlanRow { expense_id: string; first_cycle: string; months: number }
type Next = { kind: 'plan'; plan: { firstCycle: string; months: number } } | { kind: 'schedule' }

/** Recovery plan of one expense: shows the saved plan, lets a manager set one (cycle, spread), and creates the schedule from it once the expense is recognised. The database re-checks publication at every step; if a cycle was
 *  published meanwhile the user is asked before recovery moves to the next open cycle. */
export default function RecoveryPlanPanel({ apartmentId, expenseId, expenseDate, plan, status, decision, scheduleMissing }: { apartmentId: string; expenseId: string; expenseDate: string; plan: PlanRow | null; status: string; decision: string; scheduleMissing: boolean }) {
  const router = useRouter(); const { notify } = useToast()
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
    if (r.ok) { dlg.current?.close(); notify('ok', next.kind === 'plan' ? 'Recovery plan saved.' : 'Recovery schedule created.'); router.refresh(); return }
    if (r.reason === 'cycle_published') {
      const v = await loadCycle(apartmentId, expenseDate)
      setShiftMonth(v.ok ? v.data.default_month : (cycle?.next_month ?? '')); setPending(next); dlg.current?.showModal(); return
    }
    setErr(r.message); notify('bad', r.message)
  }

  return (
    <div style={{ marginTop: '1rem' }}>
      <h3 style={{ marginBottom: '0.25rem' }}>Recovery from flats</h3>
      {plan ? <p>Plan: {plan.months === 1 ? 'recover in one billing cycle' : `${plan.months} equal monthly instalments`}, starting {monthLabel(plan.first_cycle)}. <StatusBadge tone={scheduleMissing ? 'warn' : 'ok'}>{scheduleMissing ? 'Schedule not created yet' : 'Planned'}</StatusBadge></p> : <p className={s.sub}>No plan saved yet.</p>}
      {!plan && cycle ? (
        <>
          <RecoveryChoice idPrefix={`plan-${expenseId}`} cycle={cycle} value={rc} onChange={setRc} error={err} />
          <div className={s.actions}><button type="button" className={s.btn} disabled={busy} onClick={() => { const p = resolvePlan(cycle, rc); if (!p.ok) { setErr(p.message); return } void run({ kind: 'plan', plan: p }, false) }}>Save recovery plan</button></div>
        </>) : null}
      {plan && status === 'recognised' && scheduleMissing ? <div className={s.actions}><button type="button" className={s.btn} disabled={busy} onClick={() => void run({ kind: 'schedule' }, false)}>Create recovery schedule</button><span className={s.sub}>A schedule posts nothing; flats are billed when each month is published.</span></div> : null}
      {plan && status !== 'recognised' ? <p className={s.sub}>The schedule can be created after the expense is recognised.</p> : null}
      {err && (plan || !cycle) ? <p className={s.fieldError} role="alert">{err}</p> : null}
      <dialog ref={dlg} className={s.dialog} aria-labelledby={`shift-${expenseId}`} onCancel={() => setPending(null)}>
        <h2 id={`shift-${expenseId}`}>That billing cycle has been published</h2>
        <p>Published bills are never changed. Recovery can begin in {shiftMonth ? monthLabel(shiftMonth) : 'the next open cycle'} instead.</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => { dlg.current?.close(); setPending(null) }}>Do not continue</button><button type="button" className={s.btn} disabled={busy} onClick={() => pending && void run(pending, true)}>Start in {shiftMonth ? monthLabel(shiftMonth) : 'the next cycle'}</button></div>
      </dialog>
    </div>
  )
}

'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

// Interactive parts of the Monthly Billing workspace. Nothing here decides a financial figure or whether something may be published: every action is one database operation through the versioned API,
// and the database refuses what is not allowed.

/** Saves progress on a preparation step (save and resume). Completing is refused by the database while the step still has blocking items. */
export function StepMark({ apartmentId, month, step, marked, stale, blockers }: { apartmentId: string; month: string; step: string; marked: string | null; stale: boolean; blockers: number }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false)
  async function set(status: 'in_progress' | 'complete' | 'reset') {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/step`, { month, step, status }); setBusy(false)
    if (r.ok) { notify('ok', status === 'complete' ? 'Step marked complete.' : status === 'reset' ? 'Step reopened.' : 'Progress saved.'); router.refresh() } else notify('bad', r.explanation ? `${r.message} ${r.explanation}` : r.message)
  }
  return (
    <div className={s.actions} aria-label="Step progress">
      {marked === 'complete' && !stale ? <StatusBadge tone="ok">Marked complete</StatusBadge> : null}
      {stale ? <StatusBadge tone="warn">Something changed after you marked this complete</StatusBadge> : null}
      <button type="button" className={s.btn} disabled={busy || blockers > 0} onClick={() => void set('complete')}>{marked === 'complete' && stale ? 'Confirm it is still complete' : 'Mark step complete'}</button>
      {blockers > 0 ? <span className={s.sub}>Resolve the {blockers} item{blockers === 1 ? '' : 's'} above first.</span> : null}
      {marked === 'complete' ? <button type="button" className={s.btnQuiet} disabled={busy} onClick={() => void set('reset')}>Reopen</button> : <button type="button" className={s.btnQuiet} disabled={busy || marked === 'in_progress'} onClick={() => void set('in_progress')}>Save progress</button>}
    </div>
  )
}

/** Calculates what is out of date. When the calculation is stale it is regenerated once on arrival, so nobody has to go back to an earlier step only to refresh dependent figures. */
export function CalculateControl({ apartmentId, month, state, canCalculate, why }: { apartmentId: string; month: string; state: 'fresh' | 'stale' | 'none' | 'published'; canCalculate: boolean; why: string | null }) {
  const router = useRouter(); const { notify } = useToast(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const auto = useRef(false)
  async function run(automatic: boolean) {
    setBusy(true); const r = await callFinance(`apartments/${apartmentId}/ops/billing/calculate`, { month, kind: 'all' }); setBusy(false)
    if (r.ok) { setMsg({ ok: true, text: automatic ? 'An input changed after the last calculation, so the bills were recalculated.' : 'Calculated.' }); notify('ok', automatic ? 'Inputs changed: bills recalculated.' : 'Bills calculated.'); router.refresh() } else { const t = r.explanation ? `${r.message} ${r.explanation}` : r.message; setMsg({ ok: false, text: t }); notify('bad', t) }
  }
  useEffect(() => { if (state === 'stale' && canCalculate && !auto.current) { auto.current = true; void run(true) } }, [state, canCalculate]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={s.actions}>
      <button type="button" className={state === 'fresh' ? s.btnQuiet : s.btn} disabled={busy || !canCalculate || state === 'published'} onClick={() => void run(false)}>{busy ? 'Working…' : state === 'fresh' ? 'Recalculate' : 'Calculate the bills'}</button>
      {!canCalculate && why ? <span className={s.sub}>{why}</span> : null}
      {msg ? <span role="status"><StatusBadge tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</StatusBadge></span> : null}
    </div>
  )
}

export interface PublishSummary { apartment: string; monthLabel: string; flats: number; maintenance: number; recovery: number; water: number; newCharges: number; previousDues: number; netPayable: number; creditsAvailable: number; reimbursementPending: number; faultAdjustments: number }
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n)
/** One Publish action for the combined month. The confirmation states what will be created; new charges are shown apart from dues that already exist. Notices go out afterwards in a separate request: if that fails nothing published is affected. */
export function PublishMonth({ apartmentId, month, summary, enabled, why }: { apartmentId: string; month: string; summary: PublishSummary; enabled: boolean; why: string | null }) {
  const router = useRouter(); const { notify } = useToast(); const dlg = useRef<HTMLDialogElement>(null); const [key] = useState(newIdempotencyKey); const [busy, setBusy] = useState(false); const [res, setRes] = useState<{ ok: boolean; text: string } | null>(null)
  async function go() {
    setBusy(true); setRes(null)
    const r = await callFinance<{ maintenance_total: number; water_total: number; flats: number; replayed: boolean }>(`apartments/${apartmentId}/ops/billing/publish-month`, { month }, key)
    dlg.current?.close()
    if (!r.ok) { const t = r.explanation ? `${r.message} ${r.explanation}` : r.message; setRes({ ok: false, text: t }); notify('bad', t); setBusy(false); return }
    setRes({ ok: true, text: `Published for ${r.data.flats} flats.` }); notify('ok', 'The month was published.')
    // notices are a separate step on purpose: a failure here leaves the publication untouched
    const n = await callFinance(`apartments/${apartmentId}/ops/notification/generate`, {})
    if (!n.ok) notify('info', 'The bills are published, but the resident notices could not be created yet. Use "Create missing notices" on the Notifications page.')
    setBusy(false); router.refresh()
  }
  return (
    <div>
      <div className={s.actions}>
        <button type="button" className={s.btn} disabled={!enabled || busy} onClick={() => dlg.current?.showModal()}>{busy ? 'Publishing…' : 'Publish the month'}</button>
        {!enabled && why ? <span className={s.sub}>{why}</span> : null}
        {res ? <span role="status"><StatusBadge tone={res.ok ? 'ok' : 'bad'}>{res.text}</StatusBadge></span> : null}
      </div>
      <dialog ref={dlg} className={s.dialog} aria-label="Confirm publication">
        <h2 style={{ marginTop: 0 }}>Publish {summary.monthLabel}?</h2>
        <p className={s.sub}>{summary.apartment} · {summary.flats} flats</p>
        <table className={s.table}><caption className={s.sr}>What publication will create</caption><tbody>
          <tr><th scope="row">Maintenance (regular charges)</th><td className={s.num}>{money(summary.maintenance)}</td></tr>
          <tr><th scope="row">Expense recovery instalments</th><td className={s.num}>{money(summary.recovery)}</td></tr>
          <tr><th scope="row">Water</th><td className={s.num}>{money(summary.water)}</td></tr>
          <tr><th scope="row"><strong>Total new charges</strong></th><td className={s.num}><strong>{money(summary.newCharges)}</strong></td></tr>
          <tr><th scope="row">Dues already outstanding from earlier months</th><td className={s.num}>{money(summary.previousDues)}</td></tr>
          <tr><th scope="row"><strong>Total net payable by flats</strong></th><td className={s.num}><strong>{money(summary.netPayable)}</strong></td></tr>
        </tbody></table>
        <p className={s.sub}>Advances ({money(summary.creditsAvailable)}) and pending reimbursements ({money(summary.reimbursementPending)}) are not applied by publication; they are applied afterwards with their own actions. Broken-meter estimate and escalation charges ({money(summary.faultAdjustments)} on the flats listed) are posted separately after publication.</p>
        <p>Published bills cannot be edited. Later corrections are authorised adjustments, supplementary bills or reversals.</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={s.btn} disabled={busy} onClick={() => void go()}>Publish now</button></div>
      </dialog>
    </div>
  )
}

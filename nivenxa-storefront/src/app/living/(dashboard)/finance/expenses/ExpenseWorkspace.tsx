'use client'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { holdWhileBusy, isDeliberate, openModal, useConfirmFocus } from '@/app/living/_ui/modal'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { EmptyState, Money, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import { useToast } from '@/app/living/_ui/Toast'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { COMMON } from '@/app/living/_ui/text/common'
import { expenseCategoryName } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import ExpenseEntry from './ExpenseEntry'
import ExpenseDocuments, { type DocumentRow } from './ExpenseDocuments'
import RecoveryPlanPanel, { type PlanRow } from './RecoveryPlanPanel'
import ExpenseCorrection from './ExpenseCorrection'
import ClaimReview, { type ClaimReviewRow } from './ClaimReview'
import s from '@/app/living/_ui/ui.module.scss'

// The expenses list shows ONE page read in the database (the page decides the page, status and search; see page.tsx). Opening an expense or starting a new one
// opens a side drawer that scrolls on its own, so the list, the menu and the main actions stay where they are. Every action is one database operation.
export interface ExpenseRow {
  expense_id: string; expense_date: string; recognition_date: string; category_code: string; description: string; vendor_name: string | null; amount: number | string
  status: string; payment_status?: string; paid_amount?: number | string; outstanding?: number | string; recovery_decision?: string; recovered_amount?: number | string; recovery_pending?: number | string
  recovery_schedule_missing?: boolean
}
export interface PolicyRow { policy_id: string; mode: string; threshold: string | number | null; reason: string; set_at: string; is_current: boolean }
export interface ApprovalRow { expense_id: string; approver: string; decision: string; policy_mode: string; threshold: string | number | null; required_approvals: number; approval_no: number | null; note: string | null; decided_at: string }
export interface CategoryRow { code: string; name: string; default_treatment: string }
export interface PaymentRow { id: string; expense_id: string; kind: string; amount: string | number; paid_date: string; status: string; reversal_txn_id: string | null }
export interface ScheduleRow { id: string; expense_id: string; total_amount: string | number; allocation_method: string; status: string }
export interface InstalmentRow { id: string; schedule_id: string; seq: number; cycle_month: string; amount: string | number; kind: string; status: string }
export interface CorrectionRow { original_expense_id: string; replacement_expense_id: string; reason: string; corrected_at: string }
export interface Lookups { claimReviews?: ClaimReviewRow[]; plans: PlanRow[]; documents: DocumentRow[]; corrections: CorrectionRow[]; categories: CategoryRow[]; vendors: { id: string; name: string }[]; flats: { id: string; flat_no: string }[]; payments: PaymentRow[]; schedules: ScheduleRow[]; instalments: InstalmentRow[] }
type TE = ReturnType<typeof useT<typeof EXPENSE>>
const STATUS_TONE: Record<string, Tone> = { draft: 'neutral', submitted: 'warn', returned: 'warn', approved: 'warn', recognised: 'ok', rejected: 'bad', voided: 'bad' }
const PAY_TONE: Record<string, Tone> = { paid: 'ok', partially_paid: 'warn', unpaid: 'bad', not_applicable: 'neutral' }
const num = (v: unknown) => Number(v ?? 0)
const key = <K extends string>(p: string, v: string | undefined, known: readonly K[]) => (known.includes(v as K) ? (`${p}${v}` as `${string}`) : null)
const statusText = (t: TE, st: string) => { const k = key('s_', st, ['draft', 'submitted', 'returned', 'approved', 'recognised', 'rejected', 'voided'] as const); return k ? t(k as keyof typeof EXPENSE) : st }
const payText = (t: TE, p: string | undefined) => { const k = key('p_', p, ['paid', 'partially_paid', 'unpaid'] as const); return k ? t(k as keyof typeof EXPENSE) : '' }
// the view's outstanding is amount minus recorded payments; an expense paid at the time (bank, cash, reserve) is already settled, so nothing is owed on it
const owed = (r: ExpenseRow) => (r.payment_status === 'paid' ? 0 : num(r.outstanding))
type Pending = { action: 'reject' | 'void'; expenseId: string } | null

/** A side drawer controlled from React state: opened as a modal dialog while `open` is true; Escape or Close calls onClose. */
function SideDrawer({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const d = useRef<HTMLDialogElement>(null); const c = useT(COMMON)
  useEffect(() => { const el = d.current; if (!el) return; if (open && !el.open) openModal(el); if (!open && el.open) el.close() }, [open])
  // React passes a nested dialog's close event up to this one: only the drawer's own close may close it (not the Return, Review or document dialogs inside)
  return <dialog ref={d} className={s.drawer} aria-label={title} onClose={(e) => { if (e.target === e.currentTarget) onClose() }}>
    <div className={s.drawerHead}><h2>{title}</h2><button type="button" className={s.btnQuiet} onClick={onClose}>{c('close')}</button></div>
    <div className={s.drawerBody}>{open ? children : null}</div></dialog>
}

export default function ExpenseWorkspace({ apartmentId, isManager, isAdmin, rows, pinned = null, filtered, policies, approvals, lookups, today }: { today: string; apartmentId: string; isManager: boolean; isAdmin: boolean; rows: ExpenseRow[]; pinned?: ExpenseRow | null; filtered: boolean; policies: PolicyRow[]; approvals: ApprovalRow[]; lookups: Lookups }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(EXPENSE), c = useT(COMMON), lang = useLang(), errText = useErrorText()
  const [sel, setSel] = useState<string | null>(pinned?.expense_id ?? null), [creating, setCreating] = useState(false)
  // the outcome of the last action on the open expense, shown INSIDE the drawer (a modal drawer hides the page's toasts and makes them inert for screen readers)
  const [note, setNote] = useState<{ id: string; tone: Tone; text: string } | null>(null)
  const [refreshing, startRefresh] = useTransition()
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)
  // The drawer shows the expense from the current page, or, once an action has moved it out of the filtered page, the fresh row the server read for ?open=<id>.
  // Never a remembered copy: if this person may no longer read it, neither source has it and the drawer closes.
  const current = rows.find((r) => r.expense_id === sel) ?? (pinned && pinned.expense_id === sel ? pinned : null)
  const offList = !!current && !rows.some((r) => r.expense_id === current.expense_id)
  function openExpense(id: string | null) {
    setSel(id); setNote(null)
    const u = new URL(window.location.href); if (id) u.searchParams.set('open', id); else u.searchParams.delete('open')
    window.history.replaceState(null, '', u.pathname + u.search) // the server render after an action reads the open expense from here
  }

  async function act(expenseId: string, action: string, body: Record<string, unknown> = {}) {
    setBusy(true); setMsg(null)
    const r = await callFinance(`expenses/${expenseId}/${action}`, body, action === 'pay' ? newIdempotencyKey() : undefined)
    setBusy(false)
    const done = action === 'decide-recovery' ? 'done_decide' : `done_${action}`
    if (r.ok) { const text = done in EXPENSE ? t(done as keyof typeof EXPENSE) : t('done_decide'); setMsg(null); notify('ok', text); if (expenseId === sel) setNote({ id: expenseId, tone: 'ok', text }); startRefresh(() => router.refresh()) }
    else { const m = errText(r); setMsg({ tone: 'bad', text: m }); notify('bad', m); if (expenseId === sel) setNote({ id: expenseId, tone: 'bad', text: m }) }
    return r.ok
  }
  function ask(action: 'reject' | 'void', expenseId: string) { setPending({ action, expenseId }); setReason(''); openModal(dlg.current) }

  return (
    <>
      {isManager ? <PolicyPanel apartmentId={apartmentId} isAdmin={isAdmin} policies={policies} /> : null}
      {isManager ? <div className={s.toolbar}><button type="button" className={s.btn} aria-haspopup="dialog" onClick={() => { setCreating(true); openExpense(null) }}>{t('newExpense')}</button></div> : null}
      {msg ? <div className={s.notice} role="status"><StatusBadge tone={msg.tone}>{msg.text}</StatusBadge></div> : null}
      {rows.length === 0 ? <EmptyState title={filtered ? t('noMatch') : t('none')} hint={filtered ? t('noMatchHint') : isManager ? t('noneHint') : undefined} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}>
          <caption className={s.sr}>{t('title')}</caption>
          <thead><tr><th scope="col">{t('date')}</th><th scope="col">{t('description')}</th><th scope="col">{t('status')}</th><th scope="col" className={s.num}>{t('amount')}</th>{isManager ? <th scope="col" className={s.num}>{t('outstanding')}</th> : <th scope="col">{t('payment')}</th>}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.expense_id}>
              <td data-label={t('date')}>{r.expense_date}</td>
              <td data-label={t('description')}>{isManager ? <button type="button" className={s.linkBtn} aria-haspopup="dialog" onClick={() => { openExpense(r.expense_id); setCreating(false) }} aria-label={t('open', { what: r.description })}>{r.description}</button> : r.description}<div className={s.sub}>{expenseCategoryName(r.category_code, r.category_code, lang)}{r.vendor_name ? ` · ${r.vendor_name}` : ''}</div></td>
              <td data-label={t('status')}><StatusBadge tone={STATUS_TONE[r.status] ?? 'neutral'}>{statusText(t, r.status)}</StatusBadge></td>
              <td data-label={t('amount')} className={s.num}><Money value={r.amount} /></td>
              {isManager ? <td data-label={t('outstanding')} className={s.num}><Money value={owed(r)} /></td> : <td data-label={t('payment')}>{payText(t, r.payment_status) ? <StatusBadge tone={PAY_TONE[r.payment_status ?? ''] ?? 'neutral'}>{payText(t, r.payment_status)}</StatusBadge> : null}</td>}
            </tr>))}</tbody>
        </table></div>)}
      <SideDrawer open={creating} title={t('newExpense')} onClose={() => setCreating(false)}>
        <ExpenseEntry today={today} apartmentId={apartmentId} lookups={lookups} onDone={() => { setCreating(false); router.refresh() }} onCancel={() => setCreating(false)} />
      </SideDrawer>
      <SideDrawer open={!!current} title={current?.description ?? t('details')} onClose={() => openExpense(null)}>
        {current && note?.id === current.expense_id ? <div className={s.notice} role={note.tone === 'bad' ? 'alert' : 'status'}><StatusBadge tone={note.tone}>{note.text}</StatusBadge></div> : null}
        {current && refreshing ? <p className={s.sub} role="status">{c('working')}</p> : null}
        {current && offList && !refreshing ? <p className={s.sub}>{t('notInList')}</p> : null}
        {current ? <DetailPanel key={current.expense_id + ':' + current.status} review={(lookups.claimReviews ?? []).find((x) => x.expense_id === current.expense_id) ?? null} flatNo={(id) => lookups.flats.find((f) => f.id === id)?.flat_no ?? ''} today={today} r={current} busy={busy || refreshing} act={act} ask={ask} approvals={approvals.filter((a) => a.expense_id === current.expense_id)} payments={lookups.payments.filter((p) => p.expense_id === current.expense_id)} instalments={lookups.schedules.filter((sc) => sc.expense_id === current.expense_id).flatMap((sc) => lookups.instalments.filter((i) => i.schedule_id === sc.id))} apartmentId={apartmentId} plan={lookups.plans.find((p) => p.expense_id === current.expense_id) ?? null} docs={lookups.documents.filter((d) => d.expense_id === current.expense_id)} corrections={lookups.corrections.filter((c) => c.original_expense_id === current.expense_id || c.replacement_expense_id === current.expense_id)} /> : null}
      </SideDrawer>
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-labelledby="exp-dlg-title" aria-describedby="exp-dlg-effect" onCancel={holdWhileBusy(busy)}>
        <h2 id="exp-dlg-title">{pending?.action === 'void' ? t('voidTitle') : t('rejectTitle')}</h2>
        <p id="exp-dlg-effect">{pending?.action === 'void' ? t('voidEffect') : t('rejectEffect')}</p>
        <div className={s.field}><label htmlFor="exp-reason">{t('reasonLen')}</label><textarea id="exp-reason" data-initial-focus className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className={s.actions}>
          <button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>{t('cancel')}</button>
          <button type="button" className={s.btnDanger} disabled={busy || reason.trim().length < 3} onClick={async (e) => { if (isDeliberate(e) && pending && await act(pending.expenseId, pending.action, { reason })) dlg.current?.close() }}>{t('confirm')}</button>
        </div>
      </dialog>
    </>
  )
}

function DetailPanel({ review, flatNo, today, r, busy, act, ask, approvals, payments, instalments, apartmentId, plan, docs, corrections }: { review: ClaimReviewRow | null; flatNo: (id: string | null) => string; today: string; plan: PlanRow | null; docs: DocumentRow[]; corrections: CorrectionRow[]; r: ExpenseRow; approvals: ApprovalRow[]; payments: PaymentRow[]; instalments: InstalmentRow[]; apartmentId: string; busy: boolean; act: (id: string, action: string, body?: Record<string, unknown>) => Promise<boolean>; ask: (a: 'reject' | 'void', id: string) => void }) {
  const on = useDayOf(), t = useT(EXPENSE), c = useT(COMMON)
  const [amount, setAmount] = useState(''), [confirmPay, setConfirmPay] = useState(false), [confirmRec, setConfirmRec] = useState(false)
  const recBox = useConfirmFocus(confirmRec), payBox = useConfirmFocus(confirmPay)   // CR-06: focus moves to the effect before Confirm can be pressed
  const rec = r.recovery_decision ?? 'undecided', pay = r.payment_status ?? 'not_applicable'
  const polName = (m: string) => (m in { single: 1, maker_checker: 1, threshold: 1 } ? t(`pol_${m}` as 'pol_single') : t('pol_legacy'))
  return (
    <div aria-label={t('details')}>
      <p><StatusBadge tone={STATUS_TONE[r.status] ?? 'neutral'}>{statusText(t, r.status)}</StatusBadge> {payText(t, pay) ? <StatusBadge tone={PAY_TONE[pay]}>{payText(t, pay)}</StatusBadge> : null}</p>
      <dl>
        <dt>{t('amount')}</dt><dd><Money value={r.amount} /></dd>
        <dt>{t('paidSoFar')}</dt><dd><Money value={r.paid_amount} /></dd>
        <dt>{t('recovered')}</dt><dd>{t('recoveredOf', { a: formatCurrency(num(r.recovered_amount)), b: formatCurrency(num(r.recovered_amount) + num(r.recovery_pending)) })}</dd>
        <dt>{t('treatment')}</dt><dd>{t(`r_${rec in { none: 1, recover: 1 } ? rec : 'undecided'}` as 'r_none')}</dd>
      </dl>
      {approvals.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>{t('approvalRecord')}</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{approvals.map((a, i) => <li key={i}>{a.decision === 'approve' ? t('approvalN', { n: a.approval_no ?? 1, of: a.required_approvals }) : t('rejected')} · {on(a.decided_at)} · {polName(a.policy_mode)}{a.note ? ` · ${a.note}` : ''}</li>)}</ul></div> : null}
      {r.status === 'submitted' && approvals.some((a) => a.decision === 'approve') ? <p className={s.sub}>{t('moreApprovals', { n: Math.max(0, (approvals[0]?.required_approvals ?? 1) - approvals.filter((a) => a.decision === 'approve').length) })}</p> : null}
      {payments.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>{t('payHistory')}</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{payments.map((p) => <li key={p.id}>{p.paid_date} · <Money value={p.amount} /> · {p.kind.includes('reimbursement') ? (p.kind === 'direct_reimbursement' ? t('directReimb') : t('billReimb')) : t('vendorPay')} · <StatusBadge tone={p.status === 'posted' ? 'ok' : 'bad'}>{p.status === 'posted' ? t('p_paid') : t('reversed')}</StatusBadge>
        {p.status === 'posted' ? <OpForm compact needsKey path={`apartments/${apartmentId}/ops/expense/reverse-payment`} submit={t('reversePay')} fixed={{ paymentId: p.id, date: today }} effect={t('reversePayEffect')} fields={[{ name: 'reason', label: t('reverseWhy'), required: true }]} /> : null}</li>)}</ul></div> : null}
      {instalments.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>{t('schedule')}</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{[...instalments].sort((a, b) => a.seq - b.seq).map((i) => <li key={i.id}>{i.cycle_month.slice(0, 7)} · <Money value={i.amount} /> · <StatusBadge tone={i.status === 'published' ? 'ok' : i.status === 'cancelled' ? 'bad' : 'warn'}>{i.status === 'published' ? t('i_published') : i.status === 'cancelled' ? t('i_cancelled') : t('i_scheduled')}</StatusBadge></li>)}</ul></div> : null}
      <div className={s.actions}>
        {r.status === 'draft' ? <button type="button" className={s.btn} disabled={busy} onClick={() => act(r.expense_id, 'submit')}>{t('submit')}</button> : null}
        {rec === 'undecided' && r.status !== 'rejected' && r.status !== 'voided' ? <>
          <button type="button" className={s.btnQuiet} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'none' })}>{t('bearIt')}</button>
          <button type="button" className={s.btnQuiet} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'recover' })}>{t('recoverIt')}</button></> : null}
        {review ? <ClaimReview row={review} flatNo={flatNo} busy={busy} act={act} /> : null}
        {r.status === 'submitted' ? <><button type="button" className={s.btn} disabled={busy || rec === 'undecided' || (review !== null && (review.review_needed || !(review.decision?.may_decide ?? false)))} onClick={() => act(r.expense_id, 'approve')}>{t('approve')}</button><button type="button" className={s.btnDanger} disabled={busy} onClick={() => ask('reject', r.expense_id)}>{t('reject')}</button></> : null}
        {r.status === 'approved' && !confirmRec ? <button type="button" className={s.btn} disabled={busy} onClick={() => setConfirmRec(true)}>{t('recognise')}</button> : null}
        {r.status === 'recognised' ? <button type="button" className={s.btnDanger} disabled={busy} onClick={() => ask('void', r.expense_id)}>{t('void')}</button> : null}
      </div>
      {r.status === 'approved' && confirmRec ? <div className={s.confirmBox} ref={recBox} tabIndex={-1} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0' }}>{t('recognisedEffect')}</p>
        <div className={s.actions}><button type="button" className={s.btn} disabled={busy} onClick={async (e) => { if (isDeliberate(e) && await act(r.expense_id, 'recognise')) setConfirmRec(false) }}>{c('confirmGo')}</button><button type="button" className={s.btnQuiet} onClick={() => setConfirmRec(false)}>{c('goBack')}</button></div></div> : null}
      {r.status === 'submitted' && rec === 'undecided' ? <p className={s.sub}>{t('decideFirst')}</p> : null}
      {r.status === 'recognised' && owed(r) > 0 ? (
        <div className={s.field} style={{ marginTop: '1rem' }}><label htmlFor="pay-amt">{t('recordPay', { amount: formatCurrency(owed(r)) })}</label>
          <input id="pay-amt" className={s.input} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setConfirmPay(false) }} />
          {confirmPay ? <div className={s.confirmBox} ref={payBox} tabIndex={-1} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{t('payEffect', { amount: formatCurrency(Number(amount)) })}</p></div> : null}
          <div className={s.actions}>
            <button type="button" className={s.btn} disabled={busy || !(Number(amount) > 0) || Number(amount) > owed(r)} onClick={async (e) => { if (!confirmPay) { setConfirmPay(true); return } if (!isDeliberate(e)) return; if (await act(r.expense_id, 'pay', { amount: Number(amount) })) { setAmount(''); setConfirmPay(false) } }}>{confirmPay ? c('confirmGo') : t('recordPayBtn')}</button>
            {confirmPay ? <button type="button" className={s.btnQuiet} onClick={() => setConfirmPay(false)}>{c('goBack')}</button> : null}</div></div>) : null}
      <RecoveryPlanPanel today={today} apartmentId={apartmentId} expenseId={r.expense_id} expenseDate={r.expense_date} plan={plan} status={r.status} decision={rec} scheduleMissing={!!r.recovery_schedule_missing} />
      <ExpenseDocuments apartmentId={apartmentId} expenseId={r.expense_id} docs={docs} canEdit={r.status !== 'rejected' && r.status !== 'voided'} />
      {corrections.map((x) => <p key={x.replacement_expense_id} className={s.sub}>{x.original_expense_id === r.expense_id ? t('correctedNote') : t('replacesNote')} {t('reasonWas', { reason: x.reason, date: on(x.corrected_at) })}</p>)}
      {r.status === 'recognised' ? <div className={s.actions}><ExpenseCorrection apartmentId={apartmentId} expenseId={r.expense_id} amount={num(r.amount)} description={r.description} /></div> : null}
    </div>
  )
}

function PolicyPanel({ apartmentId, isAdmin, policies }: { apartmentId: string; isAdmin: boolean; policies: PolicyRow[] }) {
  const on = useDayOf(), t = useT(EXPENSE)
  const cur = policies.find((p) => p.is_current)
  const [open, setOpen] = useState(false)
  const polName = (m: string | undefined) => (m && m in { single: 1, maker_checker: 1, threshold: 1 } ? t(`pol_${m}` as 'pol_single') : t('pol_legacy'))
  return (
    <section className={s.panel} aria-label={t('policy')} style={{ marginBottom: '1rem' }}>
      <p style={{ margin: 0 }}><strong>{t('policy')}:</strong> {polName(cur?.mode)}{cur?.mode === 'threshold' && cur.threshold !== null ? ` (${t('threshold', { amount: formatCurrency(num(cur.threshold)) })})` : ''}</p>
      {isAdmin ? <div className={s.actions}><button type="button" className={s.btnQuiet} aria-expanded={open} onClick={() => setOpen(!open)}>{t('changePolicy')}</button></div> : null}
      {open && isAdmin ? <OpForm compact path={`apartments/${apartmentId}/ops/approval/set-policy`} submit={t('polSave')} effect={t('polEffect')} fields={[
        { name: 'mode', label: t('polMode'), type: 'select', required: true, options: [{ value: 'single', label: t('pol_single') }, { value: 'maker_checker', label: t('pol_maker_checker') }, { value: 'threshold', label: t('pol_threshold') }] },
        { name: 'threshold', label: t('polAmount'), type: 'number' }, { name: 'reason', label: t('polReason'), required: true, hint: t('polHint') }]} /> : null}
      {policies.length > 1 ? <details><summary>{t('polHistory')}</summary><ul>{policies.map((p) => <li key={p.policy_id}>{on(p.set_at)} · {polName(p.mode)}{p.threshold ? ` (${formatCurrency(num(p.threshold))})` : ''} · {p.reason}</li>)}</ul></details> : null}
    </section>
  )
}

'use client'
import { useDayOf } from '@/app/living/_ui/ZoneContext'
import { holdWhileBusy, isDeliberate, openModal, useConfirmFocus } from '@/app/living/_ui/modal'
import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { Money, StatusBadge, type StatusMark, type Tone } from '@/app/living/_ui/ui'
import { Empty } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import Icon from '@/app/living/_ui/Icon'
import { buttonClass } from '@/app/living/_ui/Button'
import { panelStyles } from '@/app/living/_ui/SidePanel'
import { dayText, monthText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import { useToast } from '@/app/living/_ui/Toast'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { COMMON } from '@/app/living/_ui/text/common'
import { expenseCategoryName } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import ExpenseDocuments, { type DocumentRow } from './ExpenseDocuments'
import RecoveryPlanPanel, { type PlanRow } from './RecoveryPlanPanel'
import ExpenseCorrection from './ExpenseCorrection'
import ClaimReview, { type ClaimReviewRow } from './ClaimReview'
import s from '@/app/living/_ui/ui.module.scss'
import e from './Expenses.module.scss'

// The expenses list shows ONE page read in the database (the page decides the page, status and search; see page.tsx). Opening an expense opens a side panel that scrolls on its own,
// so the list, the menu and the main actions stay where they are. Every action is one database operation.
// Look (Prompt E): the shared table (Date, Expense with its heading and vendor under it, Status, Amount, Still to pay); the details in the shared side panel, the title and one line
// under it at the top, the main actions fixed at its bottom (Approve and Reject side by side), the rest scrolling. Every action, confirmation and value sent is as before.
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
const STATUS_TONE: Record<string, Tone> = { draft: 'neutral', submitted: 'wait', returned: 'warn', approved: 'ok', recognised: 'ok', rejected: 'bad', voided: 'bad' }
const STATUS_MARK: Record<string, StatusMark | undefined> = { draft: 'draft' }
const PAY_TONE: Record<string, Tone> = { paid: 'ok', partially_paid: 'warn', unpaid: 'bad', not_applicable: 'neutral' }
const num = (v: unknown) => Number(v ?? 0)
const key = <K extends string>(p: string, v: string | undefined, known: readonly K[]) => (known.includes(v as K) ? (`${p}${v}` as `${string}`) : null)
const statusText = (t: TE, st: string) => { const k = key('s_', st, ['draft', 'submitted', 'returned', 'approved', 'recognised', 'rejected', 'voided'] as const); return k ? t(k as keyof typeof EXPENSE) : st }
const payText = (t: TE, p: string | undefined) => { const k = key('p_', p, ['paid', 'partially_paid', 'unpaid'] as const); return k ? t(k as keyof typeof EXPENSE) : '' }
// the view's outstanding is amount minus recorded payments; an expense paid at the time (bank, cash, reserve) is already settled, so nothing is owed on it
const owed = (r: ExpenseRow) => (r.payment_status === 'paid' ? 0 : num(r.outstanding))
type Pending = { action: 'reject' | 'void'; expenseId: string } | null
const Status = ({ t, st }: { t: TE; st: string }) => <StatusBadge tone={STATUS_TONE[st] ?? 'neutral'} mark={STATUS_MARK[st]}>{statusText(t, st)}</StatusBadge>

/** The details panel, opened from React state: the shared side panel (title and one line at the top, × to close, the body scrolling). Escape or × calls onClose. */
function DetailsPanel({ open, title, sub, onClose, children }: { open: boolean; title: string; sub?: string; onClose: () => void; children: React.ReactNode }) {
  const d = useRef<HTMLDialogElement>(null); const c = useT(COMMON)
  useEffect(() => { const el = d.current; if (!el) return; if (open && !el.open) openModal(el); if (!open && el.open) el.close() }, [open])
  // React passes a nested dialog's close event up to this one: only the panel's own close may close it (not the Return, Review or document dialogs inside)
  return <dialog ref={d} className={panelStyles.panel} aria-label={title} onClose={(ev) => { if (ev.target === ev.currentTarget) onClose() }} onClick={(ev) => { if (ev.target === d.current) onClose() }}>
    <div className={panelStyles.head}><div className={panelStyles.titles}><h2>{title}</h2>{sub ? <p>{sub}</p> : null}</div><button type="button" className={panelStyles.close} aria-label={c('close')} onClick={onClose}><Icon name="close" /></button></div>
    <div className={panelStyles.body}>{open ? children : null}</div></dialog>
}

export default function ExpenseWorkspace({ apartmentId, isManager, rows, pinned = null, filtered, approvals, lookups, today }: { today: string; apartmentId: string; isManager: boolean; rows: ExpenseRow[]; pinned?: ExpenseRow | null; filtered: boolean; approvals: ApprovalRow[]; lookups: Lookups }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(EXPENSE), c = useT(COMMON), lang = useLang(), errText = useErrorText()
  const [sel, setSel] = useState<string | null>(pinned?.expense_id ?? null)
  // the outcome of the last action on the open expense, shown INSIDE the panel (a modal panel hides the page's toasts and makes them inert for screen readers)
  const [note, setNote] = useState<{ id: string; tone: Tone; text: string } | null>(null)
  const [refreshing, startRefresh] = useTransition()
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)
  // The panel shows the expense from the current page, or, once an action has moved it out of the filtered page, the fresh row the server read for ?open=<id>.
  // Never a remembered copy: if this person may no longer read it, neither source has it and the panel closes.
  const current = rows.find((r) => r.expense_id === sel) ?? (pinned && pinned.expense_id === sel ? pinned : null)
  const offList = !!current && !rows.some((r) => r.expense_id === current.expense_id)
  const cat = (r: ExpenseRow) => expenseCategoryName(r.category_code, r.category_code, lang)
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
      {msg ? <div className={s.notice} role="status"><StatusBadge tone={msg.tone}>{msg.text}</StatusBadge></div> : null}
      <Table plain caption={t('title')} rows={rows} rowKey={(r) => r.expense_id}
        empty={<Empty icon="wallet" title={filtered ? t('noMatch') : t('none')} text={filtered ? t('noMatchHint') : isManager ? t('noneHint') : t('leadR')} />}
        columns={[
          { key: 'date', label: t('date'), render: (r) => <span className={e.date}>{dayText(r.expense_date, lang)}</span> },
          { key: 'expense', label: t('expense'), part: 'name', render: (r) => <div className={e.what}>
            {isManager ? <button type="button" className={e.title} aria-haspopup="dialog" onClick={() => openExpense(r.expense_id)} aria-label={t('open', { what: r.description })}>{r.description}</button> : <span className={e.plainTitle}>{r.description}</span>}
            <span className={e.sub}>{cat(r)}{r.vendor_name ? ` · ${r.vendor_name}` : ''}</span></div> },
          { key: 'status', label: t('status'), part: 'status', render: (r) => <Status t={t} st={r.status} /> },
          { key: 'amount', label: t('amount'), numeric: true, part: 'amount', render: (r) => <Money value={r.amount} /> },
          isManager
            ? { key: 'owed', label: t('outstanding'), numeric: true, render: (r) => <span className={owed(r) > 0 ? e.owe : e.zero}><Money value={owed(r)} /></span> }
            : { key: 'payment', label: t('payment'), render: (r) => (payText(t, r.payment_status) ? <StatusBadge tone={PAY_TONE[r.payment_status ?? ''] ?? 'neutral'}>{payText(t, r.payment_status)}</StatusBadge> : null) },
        ]} />
      <DetailsPanel open={!!current} title={current?.description ?? t('details')} sub={current ? [dayText(current.expense_date, lang), cat(current), current.vendor_name].filter(Boolean).join(' · ') : undefined} onClose={() => openExpense(null)}>
        {current && note?.id === current.expense_id ? <div className={s.notice} role={note.tone === 'bad' ? 'alert' : 'status'}><StatusBadge tone={note.tone}>{note.text}</StatusBadge></div> : null}
        {current && refreshing ? <p className={e.sub} role="status">{c('working')}</p> : null}
        {current && offList && !refreshing ? <p className={e.sub}>{t('notInList')}</p> : null}
        {current ? <DetailPanel key={current.expense_id + ':' + current.status} review={(lookups.claimReviews ?? []).find((x) => x.expense_id === current.expense_id) ?? null} flatNo={(id) => lookups.flats.find((f) => f.id === id)?.flat_no ?? ''} today={today} r={current} busy={busy || refreshing} act={act} ask={ask} approvals={approvals.filter((a) => a.expense_id === current.expense_id)} payments={lookups.payments.filter((p) => p.expense_id === current.expense_id)} instalments={lookups.schedules.filter((sc) => sc.expense_id === current.expense_id).flatMap((sc) => lookups.instalments.filter((i) => i.schedule_id === sc.id))} apartmentId={apartmentId} plan={lookups.plans.find((p) => p.expense_id === current.expense_id) ?? null} docs={lookups.documents.filter((d) => d.expense_id === current.expense_id)} corrections={lookups.corrections.filter((x) => x.original_expense_id === current.expense_id || x.replacement_expense_id === current.expense_id)} /> : null}
      </DetailsPanel>
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-labelledby="exp-dlg-title" aria-describedby="exp-dlg-effect" onCancel={holdWhileBusy(busy)}>
        <h2 id="exp-dlg-title">{pending?.action === 'void' ? t('voidTitle') : t('rejectTitle')}</h2>
        <p id="exp-dlg-effect">{pending?.action === 'void' ? t('voidEffect') : t('rejectEffect')}</p>
        <div className={s.field}><label htmlFor="exp-reason">{t('reasonLen')}</label><textarea id="exp-reason" data-initial-focus className={s.textarea} value={reason} aria-describedby="exp-reason-h" onChange={(ev) => setReason(ev.target.value)} /><span id="exp-reason-h" className={e.sub}>{t('reasonExample')}</span></div>
        <div className={s.actions}>
          <button type="button" className={buttonClass('secondary')} onClick={() => dlg.current?.close()}>{t('cancel')}</button>
          <button type="button" className={buttonClass('danger')} disabled={busy || reason.trim().length < 3} onClick={async (ev) => { if (isDeliberate(ev) && pending && await act(pending.expenseId, pending.action, { reason })) dlg.current?.close() }}>{t('confirm')}</button>
        </div>
      </dialog>
    </>
  )
}

function DetailPanel({ review, flatNo, today, r, busy, act, ask, approvals, payments, instalments, apartmentId, plan, docs, corrections }: { review: ClaimReviewRow | null; flatNo: (id: string | null) => string; today: string; plan: PlanRow | null; docs: DocumentRow[]; corrections: CorrectionRow[]; r: ExpenseRow; approvals: ApprovalRow[]; payments: PaymentRow[]; instalments: InstalmentRow[]; apartmentId: string; busy: boolean; act: (id: string, action: string, body?: Record<string, unknown>) => Promise<boolean>; ask: (a: 'reject' | 'void', id: string) => void }) {
  const on = useDayOf(), t = useT(EXPENSE), c = useT(COMMON), lang = useLang()
  const [amount, setAmount] = useState(''), [confirmPay, setConfirmPay] = useState(false), [confirmRec, setConfirmRec] = useState(false)
  const recBox = useConfirmFocus(confirmRec), payBox = useConfirmFocus(confirmPay)   // CR-06: focus moves to the effect before Confirm can be pressed
  const rec = r.recovery_decision ?? 'undecided', pay = r.payment_status ?? 'not_applicable'
  const polName = (m: string) => (m in { single: 1, maker_checker: 1, threshold: 1 } ? t(`pol_${m}` as 'pol_single') : t('pol_legacy'))
  const left = Math.max(0, (approvals[0]?.required_approvals ?? 1) - approvals.filter((a) => a.decision === 'approve').length)
  const deciding = rec === 'undecided' && r.status !== 'rejected' && r.status !== 'voided'
  // the main actions, at the bottom of the panel: at most one primary, Reject beside Approve
  const foot = [
    r.status === 'draft' ? <button key="submit" type="button" className={buttonClass('primary')} disabled={busy} onClick={() => act(r.expense_id, 'submit')}>{t('submit')}</button> : null,
    r.status === 'submitted' ? <button key="reject" type="button" className={buttonClass('danger')} aria-haspopup="dialog" disabled={busy} onClick={() => ask('reject', r.expense_id)}>{t('reject')}</button> : null,
    r.status === 'submitted' ? <button key="approve" type="button" className={buttonClass('primary')} disabled={busy || rec === 'undecided' || (review !== null && (review.review_needed || !(review.decision?.may_decide ?? false)))} onClick={() => act(r.expense_id, 'approve')}>{t('approve')}</button> : null,
    r.status === 'approved' && !confirmRec ? <button key="rec" type="button" className={buttonClass('primary')} disabled={busy} onClick={() => setConfirmRec(true)}>{t('recognise')}</button> : null,
    r.status === 'recognised' ? <ExpenseCorrection key="correct" apartmentId={apartmentId} expenseId={r.expense_id} amount={num(r.amount)} description={r.description} /> : null,
    r.status === 'recognised' ? <button key="void" type="button" className={buttonClass('danger')} aria-haspopup="dialog" disabled={busy} onClick={() => ask('void', r.expense_id)}>{t('void')}</button> : null,
  ].filter(Boolean)
  return (
    <div className={e.detail} aria-label={t('details')}>
      <p className={e.badges}><Status t={t} st={r.status} /> {payText(t, pay) ? <StatusBadge tone={PAY_TONE[pay]}>{payText(t, pay)}</StatusBadge> : null}</p>
      <dl className={e.facts}>
        <div><dt>{t('amount')}</dt><dd><Money value={r.amount} /></dd></div>
        <div><dt>{t('paidSoFar')}</dt><dd><Money value={r.paid_amount} /></dd></div>
        <div><dt>{t('recovered')}</dt><dd>{t('recoveredOf', { a: formatCurrency(num(r.recovered_amount)), b: formatCurrency(num(r.recovered_amount) + num(r.recovery_pending)) })}</dd></div>
        <div><dt>{t('treatment')}</dt><dd>{t(`r_${rec in { none: 1, recover: 1 } ? rec : 'undecided'}` as 'r_none')}</dd></div>
      </dl>
      {deciding ? <section className={e.part} aria-label={t('whoBears')}><h3>{t('whoBears')}</h3>
        <div className={e.row}><button type="button" className={buttonClass('secondary')} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'none' })}>{t('bearIt')}</button>
          <button type="button" className={buttonClass('secondary')} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'recover' })}>{t('recoverIt')}</button></div>
        {r.status === 'submitted' ? <p className={e.sub}>{t('decideFirst')}</p> : null}</section> : null}
      {review ? <ClaimReview row={review} flatNo={flatNo} busy={busy} act={act} /> : null}
      {approvals.length > 0 ? <section className={e.part}><h3>{t('approvalRecord')}</h3><ul className={e.lines}>{approvals.map((a, i) => <li key={i}>{a.decision === 'approve' ? t('approvalN', { n: a.approval_no ?? 1, of: a.required_approvals }) : t('rejected')} · {on(a.decided_at)} · {polName(a.policy_mode)}{a.note ? ` · ${a.note}` : ''}</li>)}</ul></section> : null}
      {r.status === 'submitted' && approvals.some((a) => a.decision === 'approve') ? <p className={e.sub}>{left === 1 ? t('moreApprovals1') : t('moreApprovals', { n: left })}</p> : null}
      {r.status === 'approved' && confirmRec ? <div className={s.confirmBox} ref={recBox} tabIndex={-1} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0' }}>{t('recognisedEffect')}</p>
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} onClick={() => setConfirmRec(false)}>{c('goBack')}</button><button type="button" className={buttonClass('primary')} disabled={busy} onClick={async (ev) => { if (isDeliberate(ev) && await act(r.expense_id, 'recognise')) setConfirmRec(false) }}>{c('confirmGo')}</button></div></div> : null}
      {r.status === 'recognised' && owed(r) > 0 ? (
        <section className={e.part}><h3>{t('recordPayBtn')}</h3>
          <div className={s.field}><label htmlFor="pay-amt">{t('recordPay', { amount: formatCurrency(owed(r)) })}</label>
            <span className={panelStyles.prefixed}><span aria-hidden="true">₹</span><input id="pay-amt" className={s.input} inputMode="decimal" value={amount} onChange={(ev) => { setAmount(ev.target.value); setConfirmPay(false) }} /></span>
            {confirmPay ? <div className={s.confirmBox} ref={payBox} tabIndex={-1} role="group" aria-label={c('confirmEffect')}><p style={{ margin: 0 }}><strong>{c('confirmEffect')}</strong></p><p style={{ margin: '0.35rem 0 0' }}>{t('payEffect', { amount: formatCurrency(Number(amount)) })}</p></div> : null}
            <div className={s.actions}>
              {confirmPay ? <button type="button" className={buttonClass('secondary')} onClick={() => setConfirmPay(false)}>{c('goBack')}</button> : null}
              <button type="button" className={buttonClass('primary')} disabled={busy || !(Number(amount) > 0) || Number(amount) > owed(r)} onClick={async (ev) => { if (!confirmPay) { setConfirmPay(true); return } if (!isDeliberate(ev)) return; if (await act(r.expense_id, 'pay', { amount: Number(amount) })) { setAmount(''); setConfirmPay(false) } }}>{confirmPay ? c('confirmGo') : t('recordPayBtn')}</button>
            </div></div></section>) : null}
      {payments.length > 0 ? <section className={e.part}><h3>{t('payHistory')}</h3><ul className={e.lines}>{payments.map((p) => <li key={p.id}>{dayText(p.paid_date, lang)} · <Money value={p.amount} /> · {p.kind.includes('reimbursement') ? (p.kind === 'direct_reimbursement' ? t('directReimb') : t('billReimb')) : t('vendorPay')} · <StatusBadge tone={p.status === 'posted' ? 'ok' : 'bad'}>{p.status === 'posted' ? t('p_paid') : t('reversed')}</StatusBadge>
        {p.status === 'posted' ? <OpForm compact needsKey path={`apartments/${apartmentId}/ops/expense/reverse-payment`} submit={t('reversePay')} fixed={{ paymentId: p.id, date: today }} effect={t('reversePayEffect')} fields={[{ name: 'reason', label: t('reverseWhy'), required: true }]} /> : null}</li>)}</ul></section> : null}
      {instalments.length > 0 ? <section className={e.part}><h3>{t('schedule')}</h3><ul className={e.lines}>{[...instalments].sort((a, b) => a.seq - b.seq).map((i) => <li key={i.id}>{monthText(i.cycle_month, lang, true)} · <Money value={i.amount} /> · <StatusBadge tone={i.status === 'published' ? 'ok' : i.status === 'cancelled' ? 'bad' : 'wait'}>{i.status === 'published' ? t('i_published') : i.status === 'cancelled' ? t('i_cancelled') : t('i_scheduled')}</StatusBadge></li>)}</ul></section> : null}
      <RecoveryPlanPanel today={today} apartmentId={apartmentId} expenseId={r.expense_id} expenseDate={r.expense_date} plan={plan} status={r.status} decision={rec} scheduleMissing={!!r.recovery_schedule_missing} />
      <ExpenseDocuments apartmentId={apartmentId} expenseId={r.expense_id} docs={docs} canEdit={r.status !== 'rejected' && r.status !== 'voided'} />
      {corrections.map((x) => <p key={x.replacement_expense_id} className={e.sub}>{x.original_expense_id === r.expense_id ? t('correctedNote') : t('replacesNote')} {t('reasonWas', { reason: x.reason, date: on(x.corrected_at) })}</p>)}
      {foot.length > 0 ? <div className={panelStyles.foot}>{foot}</div> : null}
    </div>
  )
}

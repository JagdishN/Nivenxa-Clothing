'use client'
import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { EmptyState, Money, StatCard, StatusBadge, type Tone } from '../ui'
import OpForm from '../OpForm'
import { useToast } from '../Toast'
import ExpenseEntry from './ExpenseEntry'
import ExpenseDocuments, { type DocumentRow } from './ExpenseDocuments'
import RecoveryPlanPanel, { type PlanRow } from './RecoveryPlanPanel'
import ExpenseCorrection from './ExpenseCorrection'
import type { CycleInfo } from './RecoveryChoice'
import s from '../ui.module.scss'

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
export interface ReimbursementRow { expense_id: string; flat_id: string; description: string; recognition_date: string; amount: string | number; reimbursed: string | number; outstanding: string | number; status: string }
export interface CorrectionRow { original_expense_id: string; replacement_expense_id: string; reason: string; corrected_at: string }
export interface Lookups { cycle: CycleInfo | null; plans: PlanRow[]; documents: DocumentRow[]; corrections: CorrectionRow[]; categories: CategoryRow[]; vendors: { id: string; name: string }[]; flats: { id: string; flat_no: string }[]; payments: PaymentRow[]; schedules: ScheduleRow[]; instalments: InstalmentRow[]; reimbursements: ReimbursementRow[] }
const POLICY_TEXT: Record<string, string> = { single: 'One authorised approver (the submitter may approve their own expense)', maker_checker: 'Independent approval: the approver must be a different person from the submitter', threshold: 'One approval up to the threshold; two independent approvals above it', legacy: 'Standard: the submitter cannot approve their own expense unless they are the only person who can approve' }
const PAGE = 20
const STATUS_TONE: Record<string, Tone> = { draft: 'neutral', submitted: 'warn', approved: 'warn', recognised: 'ok', rejected: 'bad', voided: 'bad' }
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', recognised: 'Recognised', rejected: 'Rejected', voided: 'Voided' }
const PAY_LABEL: Record<string, string> = { paid: 'Paid', partially_paid: 'Part paid', unpaid: 'Unpaid', not_applicable: '' }
const PAY_TONE: Record<string, Tone> = { paid: 'ok', partially_paid: 'warn', unpaid: 'bad', not_applicable: 'neutral' }
const REC_LABEL: Record<string, string> = { undecided: 'Recovery: not decided', none: 'Recovery: none (apartment bears it)', recover: 'Recovery: from flats' }
const num = (v: unknown) => Number(v ?? 0)
// the view's outstanding is amount minus recorded payments; an expense paid at the time (bank, cash, reserve) is already settled, so nothing is owed on it
const owed = (r: ExpenseRow) => (r.payment_status === 'paid' ? 0 : num(r.outstanding))
const DONE: Record<string, string> = { submit: 'Expense submitted for approval.', approve: 'Expense approved.', reject: 'Expense rejected.', recognise: 'Expense recognised.', void: 'Expense voided. Its ledger entry was reversed.', pay: 'Payment recorded.', 'decide-recovery': 'Recovery treatment recorded.', 'schedule-recovery': 'Recovery schedule created.' }

type Pending = { action: 'reject' | 'void'; expenseId: string } | null

export default function ExpenseWorkspace({ apartmentId, isManager, isAdmin, rows, policies, approvals, lookups }: { apartmentId: string; isManager: boolean; isAdmin: boolean; rows: ExpenseRow[]; policies: PolicyRow[]; approvals: ApprovalRow[]; lookups: Lookups }) {
  const router = useRouter(); const { notify } = useToast()
  const [status, setStatus] = useState('all'), [q, setQ] = useState(''), [page, setPage] = useState(0)
  const [sel, setSel] = useState<string | null>(null), [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)

  const filtered = useMemo(() => rows.filter((r) => (status === 'all' || r.status === status) && (!q.trim() || `${r.description} ${r.vendor_name ?? ''} ${r.category_code}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, status, q])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE)), cur = Math.min(page, pages - 1), shown = filtered.slice(cur * PAGE, cur * PAGE + PAGE)
  const recognised = rows.filter((r) => r.status === 'recognised')
  const totals = { spent: recognised.reduce((a, r) => a + num(r.amount), 0), unpaid: recognised.reduce((a, r) => a + owed(r), 0), toRecover: recognised.reduce((a, r) => a + num(r.recovery_pending), 0), waiting: rows.filter((r) => r.status === 'submitted' || r.status === 'approved').length }
  const current = rows.find((r) => r.expense_id === sel) ?? null

  async function act(expenseId: string, action: string, body: Record<string, unknown> = {}) {
    setBusy(true); setMsg(null)
    const r = await callFinance(`expenses/${expenseId}/${action}`, body, action === 'pay' ? newIdempotencyKey() : undefined)
    setBusy(false)
    if (r.ok) { setMsg(null); notify('ok', DONE[action] ?? 'Done.'); router.refresh() } else { setMsg({ tone: 'bad', text: r.message }); notify('bad', r.message) }
    return r.ok
  }
  function ask(action: 'reject' | 'void', expenseId: string) { setPending({ action, expenseId }); setReason(''); dlg.current?.showModal() }

  return (
    <>
      {isManager ? <PolicyPanel apartmentId={apartmentId} isAdmin={isAdmin} policies={policies} /> : null}
      <div className={s.cards}>
        <StatCard label="Recognised expenditure" value={<Money value={totals.spent} />} />
        <StatCard label="Unpaid to vendors" value={<Money value={totals.unpaid} />} />
        {isManager ? <StatCard label="Still to recover from flats" value={<Money value={totals.toRecover} />} /> : null}
        {isManager ? <StatCard label="Waiting for a decision" value={totals.waiting} /> : null}
      </div>
      {lookups.reimbursements.length > 0 ? <section aria-label="Reimbursements" style={{ marginBottom: '1rem' }}><h2>{isManager ? 'Reimbursements owed to residents' : 'My reimbursements'}</h2><div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Reimbursements</caption><thead><tr><th>Expense</th><th>Flat</th><th className={s.num}>Paid by resident</th><th className={s.num}>Reimbursed</th><th className={s.num}>Still owed</th></tr></thead><tbody>{lookups.reimbursements.map((x) => <tr key={x.expense_id}><td>{x.description}<div className={s.sub}>{x.recognition_date}</div></td><td>{lookups.flats.find((fl) => fl.id === x.flat_id)?.flat_no ?? ''}</td><td className={s.num}><Money value={x.amount} /></td><td className={s.num}><Money value={x.reimbursed} /></td><td className={s.num}><Money value={x.outstanding} /> {Number(x.outstanding) > 0 ? <StatusBadge tone="warn">Owed</StatusBadge> : <StatusBadge tone="ok">Settled</StatusBadge>}</td></tr>)}</tbody></table></div></section> : null}
      <div className={s.toolbar}>
        <label className={s.sr} htmlFor="exp-q">Search expenses</label>
        <input id="exp-q" className={s.input} placeholder="Search description, vendor or category" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
        <label className={s.sr} htmlFor="exp-st">Filter by status</label>
        <select id="exp-st" className={s.select} value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}>
          <option value="all">All statuses</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {isManager ? <button className={s.btn} onClick={() => { setCreating(true); setSel(null) }}>New expense</button> : null}
      </div>
      {msg ? <div className={s.notice} role="status"><StatusBadge tone={msg.tone}>{msg.text}</StatusBadge></div> : null}
      <div className={`${s.layout} ${(current || creating) ? s.withPanel : ''}`}>
        <div>
          {shown.length === 0 ? <EmptyState title={rows.length === 0 ? 'No expenses yet' : 'No expenses match'} hint={rows.length === 0 && isManager ? 'Use New expense to add the first one.' : 'Try a different search or status.'} /> : (
            <div className={s.tableWrap}><table className={s.table}>
              <caption className={s.sr}>Expenses</caption>
              <thead><tr><th>Date</th><th>Description</th><th>Status</th><th className={s.num}>Amount</th>{isManager ? <th className={s.num}>Outstanding</th> : <th>Payment</th>}</tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={r.expense_id}>
                  <td>{r.expense_date}</td>
                  <td>{isManager ? <button className={s.linkBtn} onClick={() => { setSel(r.expense_id); setCreating(false) }} aria-label={`Open ${r.description}`}>{r.description}</button> : r.description}<div className={s.sub}>{r.category_code}{r.vendor_name ? ` · ${r.vendor_name}` : ''}</div></td>
                  <td><StatusBadge tone={STATUS_TONE[r.status] ?? 'neutral'}>{STATUS_LABEL[r.status] ?? r.status}</StatusBadge></td>
                  <td className={s.num}><Money value={r.amount} /></td>
                  {isManager ? <td className={s.num}><Money value={owed(r)} /></td> : <td>{r.payment_status && PAY_LABEL[r.payment_status] ? <StatusBadge tone={PAY_TONE[r.payment_status]}>{PAY_LABEL[r.payment_status]}</StatusBadge> : null}</td>}
                </tr>))}</tbody>
            </table></div>)}
          {pages > 1 ? <div className={s.toolbar} style={{ marginTop: '0.75rem' }}>
            <button className={s.btnQuiet} disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</button>
            <span aria-live="polite">Page {cur + 1} of {pages}</span>
            <button className={s.btnQuiet} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</button></div> : null}
        </div>
        {creating ? <ExpenseEntry apartmentId={apartmentId} lookups={lookups} cycle={lookups.cycle} onDone={() => { setCreating(false); router.refresh() }} onCancel={() => setCreating(false)} /> : null}
        {current ? <DetailPanel r={current} busy={busy} act={act} ask={ask} approvals={approvals.filter((a) => a.expense_id === current.expense_id)} payments={lookups.payments.filter((p) => p.expense_id === current.expense_id)} instalments={lookups.schedules.filter((sc) => sc.expense_id === current.expense_id).flatMap((sc) => lookups.instalments.filter((i) => i.schedule_id === sc.id))} apartmentId={apartmentId} plan={lookups.plans.find((p) => p.expense_id === current.expense_id) ?? null} cycle={lookups.cycle} docs={lookups.documents.filter((d) => d.expense_id === current.expense_id)} corrections={lookups.corrections.filter((c) => c.original_expense_id === current.expense_id || c.replacement_expense_id === current.expense_id)} onClose={() => setSel(null)} /> : null}
      </div>
      <dialog ref={dlg} className={s.dialog} aria-labelledby="exp-dlg-title">
        <h2 id="exp-dlg-title">{pending?.action === 'void' ? 'Void this expense' : 'Reject this expense'}</h2>
        <div className={s.field}><label htmlFor="exp-reason">Reason (3 to 500 characters)</label><textarea id="exp-reason" className={s.textarea} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <div className={s.actions}>
          <button className={s.btnQuiet} onClick={() => dlg.current?.close()}>Cancel</button>
          <button className={s.btnDanger} disabled={busy || reason.trim().length < 3} onClick={async () => { if (pending && await act(pending.expenseId, pending.action, { reason })) dlg.current?.close() }}>Confirm</button>
        </div>
      </dialog>
    </>
  )
}

function DetailPanel({ r, busy, act, ask, approvals, payments, instalments, apartmentId, plan, cycle, docs, corrections, onClose }: { plan: PlanRow | null; cycle: CycleInfo | null; docs: DocumentRow[]; corrections: CorrectionRow[]; r: ExpenseRow; approvals: ApprovalRow[]; payments: PaymentRow[]; instalments: InstalmentRow[]; apartmentId: string; busy: boolean; act: (id: string, a: string, b?: Record<string, unknown>) => Promise<boolean>; ask: (a: 'reject' | 'void', id: string) => void; onClose: () => void }) {
  const [amount, setAmount] = useState('')
  const rec = r.recovery_decision ?? 'undecided', pay = r.payment_status ?? 'not_applicable'
  return (
    <aside className={s.panel} aria-label="Expense details">
      <div className={s.header}><h2 className={s.title} style={{ fontSize: '1.1rem' }}>{r.description}</h2><button className={s.btnQuiet} onClick={onClose} aria-label="Close details">Close</button></div>
      <p><StatusBadge tone={STATUS_TONE[r.status] ?? 'neutral'}>{STATUS_LABEL[r.status] ?? r.status}</StatusBadge> {PAY_LABEL[pay] ? <StatusBadge tone={PAY_TONE[pay]}>{PAY_LABEL[pay]}</StatusBadge> : null}</p>
      <dl>
        <dt>Amount</dt><dd><Money value={r.amount} /></dd>
        <dt>Paid so far</dt><dd><Money value={r.paid_amount} /></dd>
        <dt>Recovered from flats</dt><dd><Money value={r.recovered_amount} /> of <Money value={num(r.recovered_amount) + num(r.recovery_pending)} /></dd>
        <dt>Treatment</dt><dd>{REC_LABEL[rec] ?? rec}</dd>
      </dl>
      {approvals.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>Approval record</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{approvals.map((a, i) => <li key={i}>{a.decision === 'approve' ? `Approval ${a.approval_no} of ${a.required_approvals}` : 'Rejected'} · {a.decided_at.slice(0, 10)} · {POLICY_TEXT[a.policy_mode]?.split(':')[0].split(' (')[0] ?? a.policy_mode}{a.note ? ` · ${a.note}` : ''}</li>)}</ul></div> : null}
      {r.status === 'submitted' && approvals.some((a) => a.decision === 'approve') ? <p className={s.sub}>Waiting for {Math.max(0, (approvals[0]?.required_approvals ?? 1) - approvals.filter((a) => a.decision === 'approve').length)} more approval from a different person.</p> : null}
      {payments.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>Payment history</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{payments.map((p) => <li key={p.id}>{p.paid_date} · <Money value={p.amount} /> · {p.kind.includes('reimbursement') ? (p.kind === 'direct_reimbursement' ? 'direct reimbursement to resident' : 'reimbursement adjusted against bills') : 'vendor payment'} · <StatusBadge tone={p.status === 'posted' ? 'ok' : 'bad'}>{p.status === 'posted' ? 'Paid' : 'Reversed'}</StatusBadge>{p.status === 'posted' ? <OpForm compact needsKey path={`apartments/${apartmentId}/ops/expense/reverse-payment`} submit="Reverse this payment" fixed={{ paymentId: p.id, date: new Date().toISOString().slice(0, 10) }} fields={[{ name: 'reason', label: 'Reason for reversing', required: true }]} /> : null}</li>)}</ul></div> : null}
      {instalments.length > 0 ? <div><h3 style={{ marginBottom: '0.25rem' }}>Recovery schedule</h3><ul style={{ paddingLeft: '1.1rem', margin: 0 }}>{instalments.sort((a, b) => a.seq - b.seq).map((i) => <li key={i.id}>{i.cycle_month.slice(0, 7)} · <Money value={i.amount} /> · <StatusBadge tone={i.status === 'published' ? 'ok' : i.status === 'cancelled' ? 'bad' : 'warn'}>{i.status === 'published' ? 'Billed' : i.status === 'cancelled' ? 'Cancelled' : 'Scheduled'}</StatusBadge>{i.kind !== 'scheduled' ? ` · ${i.kind}` : ''}</li>)}</ul></div> : null}
      <div className={s.actions}>
        {(r.status === 'draft') ? <button className={s.btn} disabled={busy} onClick={() => act(r.expense_id, 'submit')}>Submit for approval</button> : null}
        {rec === 'undecided' && r.status !== 'rejected' && r.status !== 'voided' ? <>
          <button className={s.btnQuiet} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'none' })}>Apartment bears it</button>
          <button className={s.btnQuiet} disabled={busy} onClick={() => act(r.expense_id, 'decide-recovery', { decision: 'recover' })}>Recover from flats</button></> : null}
        {r.status === 'submitted' ? <><button className={s.btn} disabled={busy || rec === 'undecided'} onClick={() => act(r.expense_id, 'approve')}>Approve</button><button className={s.btnDanger} disabled={busy} onClick={() => ask('reject', r.expense_id)}>Reject</button></> : null}
        {r.status === 'approved' ? <button className={s.btn} disabled={busy} onClick={() => act(r.expense_id, 'recognise')}>Recognise expense</button> : null}
        {r.status === 'recognised' ? <button className={s.btnDanger} disabled={busy} onClick={() => ask('void', r.expense_id)}>Void</button> : null}
      </div>
      {r.status === 'submitted' && rec === 'undecided' ? <p className={s.sub}>Decide the recovery treatment first; approval needs it.</p> : null}
      {r.status === 'recognised' && owed(r) > 0 ? (
        <div className={s.field} style={{ marginTop: '1rem' }}><label htmlFor="pay-amt">Record a payment (outstanding <Money value={owed(r)} />)</label>
          <input id="pay-amt" className={s.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button className={s.btn} disabled={busy || !(Number(amount) > 0) || Number(amount) > owed(r)} onClick={async () => { if (await act(r.expense_id, 'pay', { amount: Number(amount) })) setAmount('') }}>Record payment</button></div>) : null}
      <RecoveryPlanPanel apartmentId={apartmentId} expenseId={r.expense_id} plan={plan} cycle={cycle} status={r.status} decision={rec} scheduleMissing={!!r.recovery_schedule_missing} />
      <ExpenseDocuments apartmentId={apartmentId} expenseId={r.expense_id} docs={docs} canEdit={r.status !== 'rejected' && r.status !== 'voided'} />
      {corrections.map((c) => <p key={c.replacement_expense_id} className={s.sub}>{c.original_expense_id === r.expense_id ? 'This expense was corrected: it is voided and replaced by a new draft.' : 'This expense replaces a voided one.'} Reason: {c.reason} ({c.corrected_at.slice(0, 10)})</p>)}
      {r.status === 'recognised' ? <div className={s.actions}><ExpenseCorrection apartmentId={apartmentId} expenseId={r.expense_id} amount={num(r.amount)} description={r.description} /></div> : null}
    </aside>
  )
}

function PolicyPanel({ apartmentId, isAdmin, policies }: { apartmentId: string; isAdmin: boolean; policies: PolicyRow[] }) {
  const cur = policies.find((p) => p.is_current)
  const [open, setOpen] = useState(false)
  return (
    <section className={s.panel} aria-label="Approval policy" style={{ marginBottom: '1rem' }}>
      <p style={{ margin: 0 }}><strong>Approval policy:</strong> {cur ? POLICY_TEXT[cur.mode] : POLICY_TEXT.legacy}{cur?.mode === 'threshold' ? `. Threshold ${cur.threshold}` : ''}</p>
      {isAdmin ? <div className={s.actions}><button type="button" className={s.btnQuiet} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide policy settings' : 'Change policy'}</button></div> : null}
      {open && isAdmin ? <OpForm compact path={`apartments/${apartmentId}/ops/approval/set-policy`} submit="Save policy" fields={[
        { name: 'mode', label: 'Policy', type: 'select', required: true, options: [{ value: 'single', label: 'One authorised approver' }, { value: 'maker_checker', label: 'Independent approval (maker-checker)' }, { value: 'threshold', label: 'Two approvals above an amount' }] },
        { name: 'threshold', label: 'Amount above which two approvals are needed (threshold policy)', type: 'number' }, { name: 'reason', label: 'Reason for the change', required: true, hint: 'New policies apply to expenses submitted from now on; expenses already submitted keep their policy.' }]} /> : null}
      {policies.length > 1 ? <details><summary>Policy history</summary><ul>{policies.map((p) => <li key={p.policy_id}>{p.set_at.slice(0, 10)} · {p.mode}{p.threshold ? ` (${p.threshold})` : ''} · {p.reason}</li>)}</ul></details> : null}
    </section>
  )
}

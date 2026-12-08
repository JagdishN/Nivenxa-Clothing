'use client'
import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey } from '@/lib/living/api/clientFinance'
import { EmptyState, Money, StatCard, StatusBadge, type Tone } from '../ui'
import OpForm from '../OpForm'
import s from '../ui.module.scss'

export interface ExpenseRow {
  expense_id: string; expense_date: string; recognition_date: string; category_code: string; description: string; vendor_name: string | null; amount: number | string
  status: string; payment_status?: string; paid_amount?: number | string; outstanding?: number | string; recovery_decision?: string; recovered_amount?: number | string; recovery_pending?: number | string
  recovery_schedule_missing?: boolean
}
export interface PolicyRow { policy_id: string; mode: string; threshold: string | number | null; reason: string; set_at: string; is_current: boolean }
export interface ApprovalRow { expense_id: string; approver: string; decision: string; policy_mode: string; threshold: string | number | null; required_approvals: number; approval_no: number | null; note: string | null; decided_at: string }
const POLICY_TEXT: Record<string, string> = { single: 'One authorised approver (the submitter may approve their own expense)', maker_checker: 'Independent approval: the approver must be a different person from the submitter', threshold: 'One approval up to the threshold; two independent approvals above it', legacy: 'Standard: the submitter cannot approve their own expense unless they are the only person who can approve' }
const PAGE = 20
const STATUS_TONE: Record<string, Tone> = { draft: 'neutral', submitted: 'warn', approved: 'warn', recognised: 'ok', rejected: 'bad', voided: 'bad' }
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved', recognised: 'Recognised', rejected: 'Rejected', voided: 'Voided' }
const PAY_LABEL: Record<string, string> = { paid: 'Paid', partially_paid: 'Part paid', unpaid: 'Unpaid', not_applicable: '' }
const PAY_TONE: Record<string, Tone> = { paid: 'ok', partially_paid: 'warn', unpaid: 'bad', not_applicable: 'neutral' }
const REC_LABEL: Record<string, string> = { undecided: 'Recovery: not decided', none: 'Recovery: none (apartment bears it)', recover: 'Recovery: from flats' }
const num = (v: unknown) => Number(v ?? 0)

type Pending = { action: 'reject' | 'void'; expenseId: string } | null

export default function ExpenseWorkspace({ apartmentId, isManager, isAdmin, rows, policies, approvals }: { apartmentId: string; isManager: boolean; isAdmin: boolean; rows: ExpenseRow[]; policies: PolicyRow[]; approvals: ApprovalRow[] }) {
  const router = useRouter()
  const [status, setStatus] = useState('all'), [q, setQ] = useState(''), [page, setPage] = useState(0)
  const [sel, setSel] = useState<string | null>(null), [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null)
  const [pending, setPending] = useState<Pending>(null), [reason, setReason] = useState('')
  const dlg = useRef<HTMLDialogElement>(null)

  const filtered = useMemo(() => rows.filter((r) => (status === 'all' || r.status === status) && (!q.trim() || `${r.description} ${r.vendor_name ?? ''} ${r.category_code}`.toLowerCase().includes(q.trim().toLowerCase()))), [rows, status, q])
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE)), cur = Math.min(page, pages - 1), shown = filtered.slice(cur * PAGE, cur * PAGE + PAGE)
  const recognised = rows.filter((r) => r.status === 'recognised')
  const totals = { spent: recognised.reduce((a, r) => a + num(r.amount), 0), unpaid: recognised.reduce((a, r) => a + num(r.outstanding), 0), toRecover: recognised.reduce((a, r) => a + num(r.recovery_pending), 0), waiting: rows.filter((r) => r.status === 'submitted' || r.status === 'approved').length }
  const current = rows.find((r) => r.expense_id === sel) ?? null

  async function act(expenseId: string, action: string, body: Record<string, unknown> = {}) {
    setBusy(true); setMsg(null)
    const r = await callFinance(`expenses/${expenseId}/${action}`, body, action === 'pay' ? newIdempotencyKey() : undefined)
    setBusy(false)
    if (r.ok) { setMsg({ tone: 'ok', text: 'Done.' }); router.refresh() } else setMsg({ tone: 'bad', text: r.message })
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
                  {isManager ? <td className={s.num}><Money value={r.outstanding} /></td> : <td>{r.payment_status && PAY_LABEL[r.payment_status] ? <StatusBadge tone={PAY_TONE[r.payment_status]}>{PAY_LABEL[r.payment_status]}</StatusBadge> : null}</td>}
                </tr>))}</tbody>
            </table></div>)}
          {pages > 1 ? <div className={s.toolbar} style={{ marginTop: '0.75rem' }}>
            <button className={s.btnQuiet} disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</button>
            <span aria-live="polite">Page {cur + 1} of {pages}</span>
            <button className={s.btnQuiet} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</button></div> : null}
        </div>
        {creating ? <CreatePanel apartmentId={apartmentId} onDone={() => { setCreating(false); router.refresh() }} onCancel={() => setCreating(false)} /> : null}
        {current ? <DetailPanel r={current} busy={busy} act={act} ask={ask} approvals={approvals.filter((a) => a.expense_id === current.expense_id)} onClose={() => setSel(null)} /> : null}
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

function DetailPanel({ r, busy, act, ask, approvals, onClose }: { r: ExpenseRow; approvals: ApprovalRow[]; busy: boolean; act: (id: string, a: string, b?: Record<string, unknown>) => Promise<boolean>; ask: (a: 'reject' | 'void', id: string) => void; onClose: () => void }) {
  const [amount, setAmount] = useState(''), [months, setMonths] = useState('')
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
      {r.status === 'recognised' && num(r.outstanding) > 0 ? (
        <div className={s.field} style={{ marginTop: '1rem' }}><label htmlFor="pay-amt">Record a payment (outstanding <Money value={r.outstanding} />)</label>
          <input id="pay-amt" className={s.input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <button className={s.btn} disabled={busy || !(Number(amount) > 0) || Number(amount) > num(r.outstanding)} onClick={async () => { if (await act(r.expense_id, 'pay', { amount: Number(amount) })) setAmount('') }}>Record payment</button></div>) : null}
      {r.status === 'recognised' && r.recovery_schedule_missing ? (
        <div className={s.field} style={{ marginTop: '1rem' }}><label htmlFor="rec-months">Recovery schedule: number of monthly instalments</label>
          <input id="rec-months" className={s.input} inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
          <button className={s.btn} disabled={busy || !(Number(months) >= 1)} onClick={() => act(r.expense_id, 'schedule-recovery', { months: Number(months) })}>Create schedule</button>
          <span className={s.sub}>A schedule posts nothing; flats are billed when each month is published.</span></div>) : null}
    </aside>
  )
}

function Field({ id, label, err, children }: { id: string; label: string; err: { field?: string; message: string } | null; children: React.ReactNode }) {
  return <div className={s.field}><label htmlFor={id}>{label}</label>{children}{err?.field === id ? <span className={s.fieldError} role="alert">{err.message}</span> : null}</div>
}

function CreatePanel({ apartmentId, onDone, onCancel }: { apartmentId: string; onDone: () => void; onCancel: () => void }) {
  const today = new Date().toISOString().slice(0, 10)
  const [f, setF] = useState({ category: 'LIFT', description: '', amount: '', expenseDate: today, funding: 'bank', vendorName: '' })
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null), [busy, setBusy] = useState(false)
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  async function submit() {
    setBusy(true); setErr(null)
    const r = await callFinance<{ id: string }>(`apartments/${apartmentId}/expenses`, { category: f.category.trim().toUpperCase(), description: f.description, amount: Number(f.amount), expenseDate: f.expenseDate, recognitionDate: f.expenseDate, funding: f.funding, ...(f.vendorName ? { vendorName: f.vendorName } : {}) })
    setBusy(false)
    if (r.ok) onDone(); else setErr({ field: r.field, message: r.message })
  }
  return (
    <aside className={s.panel} aria-label="New expense">
      <h2 className={s.title} style={{ fontSize: '1.1rem' }}>New expense</h2>
      <Field err={err} id="category" label="Category code"><input id="category" className={s.input} value={f.category} onChange={set('category')} /></Field>
      <Field err={err} id="description" label="Description"><input id="description" className={s.input} value={f.description} onChange={set('description')} /></Field>
      <Field err={err} id="amount" label="Amount"><input id="amount" className={s.input} inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
      <Field err={err} id="expenseDate" label="Expense date"><input id="expenseDate" className={s.input} type="date" value={f.expenseDate} onChange={set('expenseDate')} /></Field>
      <Field err={err} id="funding" label="How it was paid"><select id="funding" className={s.select} value={f.funding} onChange={set('funding')}><option value="bank">Paid from bank</option><option value="cash">Paid in cash</option><option value="reserve">Paid from reserve</option></select></Field>
      <Field err={err} id="vendorName" label="Vendor name (optional)"><input id="vendorName" className={s.input} value={f.vendorName} onChange={set('vendorName')} /></Field>
      {err && !err.field ? <p className={s.fieldError} role="alert">{err.message}</p> : null}
      <p className={s.sub}>Unpaid vendor invoices and resident-funded expenses are entered from the vendor and resident screens.</p>
      <div className={s.actions}><button className={s.btnQuiet} onClick={onCancel}>Cancel</button><button className={s.btn} disabled={busy} onClick={submit}>Save draft</button></div>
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

import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, Money, PageHeader, StatusBadge } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import { Tabs, monthParam } from '../shared'
import RecordPayment, { type OpenBill } from './RecordPayment'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Payments workspace: record (managers), history with allocation, advances and reimbursements. Managers see every flat; a resident sees only their own flat (the database decides, not this page).
// Money never moves from this page without a manager-confirmed record; there is no payment-app launch or screenshot path.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const BASE = '/living/finance/payments'

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership } = await requireMembership()
  const isManager = membership.role === 'admin' || membership.role === 'treasurer'
  const tabs = isManager ? [{ id: 'record', label: 'Record payment' }, { id: 'history', label: 'History' }, { id: 'advances', label: 'Advances and reimbursements' }] : [{ id: 'history', label: 'My payments' }, { id: 'advances', label: 'My advance and reimbursements' }]
  const tab = tabs.some((t) => t.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month)
  const get = async (v: FinanceViewName) => { const r = await readView(supabase, v, apartment.id); return r.ok ? (r.value as Row[]) : null }
  const [bills, payments, allocations, advances, reimbursements] = await Promise.all([get('bills'), get('paymentHistory'), get('allocationHistory'), get('advances'), get('reimbursements')])
  if (bills === null || payments === null) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Payments" /><ErrorState title="The payments ledger is not available for this apartment yet." hint="Your existing payment records are unaffected. Ask your administrator when the new ledger will be enabled." /></div>
  const { data: flats } = await supabase.from('living_flats').select('id, flat_no').eq('apartment_id', apartment.id).order('flat_no', { ascending: true }).limit(500)
  const flatList = (flats ?? []) as unknown as { id: string; flat_no: string }[]
  const flatNo = (id: unknown) => flatList.find((f) => f.id === id)?.flat_no ?? ''
  const A = `apartments/${apartment.id}/ops`
  const events = (allocations ?? []) as Row[]
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Payments" sub={isManager ? 'Confirmed payments, allocation to bills, advances and reimbursements.' : 'Your payments, advance and reimbursements.'} />
      <Tabs base={BASE} month={month} active={tab} tabs={tabs} />

      {tab === 'record' && isManager ? <RecordPayment apartmentId={apartment.id} flats={flatList} bills={bills as unknown as OpenBill[]} /> : null}

      {tab === 'history' ? (payments.length === 0 ? <EmptyState title="No payments recorded yet" /> : (
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Payments</caption><thead><tr><th>Date</th><th>Flat</th><th>Method</th><th className={s.num}>Amount</th><th className={s.num}>Allocated</th><th className={s.num}>Unallocated</th><th>Status</th></tr></thead>
          <tbody>{payments.map((p) => { const ev = events.filter((e) => e.payment_id === p.payment_id); return (
            <tr key={String(p.payment_id)}>
              <td>{String(p.paid_date)}</td><td>{p.flat_no}</td><td>{String(p.method).replace('_', ' ')}{isManager && p.reference ? <div className={s.sub}>{p.reference}</div> : null}</td>
              <td className={s.num}><Money value={p.amount} /></td><td className={s.num}><Money value={p.allocated} /></td><td className={s.num}><Money value={p.unallocated} /></td>
              <td><StatusBadge tone={p.status === 'posted' ? 'ok' : 'bad'}>{p.status === 'posted' ? 'Received' : 'Reversed'}</StatusBadge>
                {ev.length > 0 ? <details><summary>Allocation history ({ev.length})</summary><ul style={{ paddingLeft: '1rem' }}>{ev.map((e, i) => <li key={i}>{String(e.created_at).slice(0, 10)} · {e.kind === 'release' ? 'released' : 'allocated'} <Money value={e.amount} />{e.reason ? ` · ${e.reason}` : ''}</li>)}</ul></details> : null}
                {isManager && p.status === 'posted' ? <OpForm compact needsKey path={`${A}/payment/reverse`} submit="Reverse payment" fixed={{ paymentId: p.payment_id, date: new Date().toISOString().slice(0, 10) }} fields={[{ name: 'reason', label: 'Reason for reversing', required: true }]} /> : null}</td>
            </tr>) })}</tbody></table></div>)) : null}

      {tab === 'advances' ? <div className={s.layout}>
        <div>
          <h2>Advances held</h2>
          {(advances ?? []).length === 0 ? <EmptyState title="No advance balances" hint="An advance arises when a payment is more than the bills it was allocated to." /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Advances</caption><thead><tr><th>Flat</th><th className={s.num}>Advance held</th></tr></thead><tbody>{(advances ?? []).map((a) => <tr key={String(a.flat_id)}><td>{flatNo(a.flat_id)}</td><td className={s.num}><Money value={a.advance_balance} /></td></tr>)}</tbody></table></div>)}
          <h2>Reimbursements owed to residents</h2>
          {(reimbursements ?? []).length === 0 ? <EmptyState title="No resident-funded expenses" /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Reimbursements</caption><thead><tr><th>Expense</th><th>Flat</th><th className={s.num}>Paid by resident</th><th className={s.num}>Reimbursed</th><th className={s.num}>Still owed</th></tr></thead>
              <tbody>{(reimbursements ?? []).map((x) => <tr key={String(x.expense_id)}><td>{x.description}</td><td>{flatNo(x.flat_id)}</td><td className={s.num}><Money value={x.amount} /></td><td className={s.num}><Money value={x.reimbursed} /></td><td className={s.num}><Money value={x.outstanding} /> {Number(x.outstanding) > 0 ? <StatusBadge tone="warn">Owed</StatusBadge> : <StatusBadge tone="ok">Settled</StatusBadge>}</td></tr>)}</tbody></table></div>)}
          <p className={s.sub}>An advance (money a resident paid ahead) and a reimbursement (money the apartment owes a resident) are different things and are never netted against each other automatically.</p>
        </div>
        {isManager ? <div>
          <OpForm title="Refund an advance" path={`${A}/advance/refund`} needsKey submit="Refund advance" fixed={{ date: new Date().toISOString().slice(0, 10) }} fields={[{ name: 'flatId', label: 'Flat', type: 'select', required: true, options: flatList.map((f) => ({ value: f.id, label: f.flat_no })) }, { name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'from', label: 'Paid from', type: 'select', required: true, initial: 'BANK', options: [{ value: 'BANK', label: 'Bank' }, { value: 'CASH', label: 'Cash' }] }]} />
          <OpForm title="Use an advance for bills due" path={`${A}/advance/apply`} needsKey submit="Apply advance" fixed={{ date: new Date().toISOString().slice(0, 10) }} fields={[{ name: 'flatId', label: 'Flat', type: 'select', required: true, options: flatList.map((f) => ({ value: f.id, label: f.flat_no })) }, { name: 'amount', label: 'Amount', type: 'number', required: true }]} />
          <OpForm title="Settle a reimbursement against the flat's bills" path={`${A}/reimbursement/apply-to-bill`} needsKey submit="Adjust against bills" fixed={{ date: new Date().toISOString().slice(0, 10) }} fields={[{ name: 'expenseId', label: 'Resident-funded expense', type: 'select', required: true, options: (reimbursements ?? []).filter((x) => Number(x.outstanding) > 0).map((x) => ({ value: String(x.expense_id), label: `${flatNo(x.flat_id)} · ${x.description}` })) }, { name: 'amount', label: 'Amount to adjust', type: 'number', required: true }]} />
          <p className={s.sub}>To pay a reimbursement directly to the resident, record the payment on the expense in the Expenses workspace.</p>
        </div> : null}
      </div> : null}
    </div>
  )
}

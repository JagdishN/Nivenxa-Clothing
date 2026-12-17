import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, Money, PageHeader, StatCard } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Flat financial ledger. Managers choose a flat; a resident sees only their own (the database decides, the page never filters by role). Shows far more than billed and paid: charges by kind, payments,
// advances paid, used and refunded, what the resident spent for the apartment, reimbursements received or applied to bills, adjustments and reversals, with running balances.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
const TYPE: Record<string, string> = {
  maintenance_charge: 'Maintenance bill', water_charge: 'Water bill', recovery_charge: 'Expense recovery instalment', opening_balance: 'Opening balance', adjustment_debit: 'Adjustment (charge)', adjustment_credit: 'Adjustment (credit)',
  payment: 'Payment received', advance_applied: 'Advance applied to bills', reimbursement_applied: 'Reimbursement applied to bills', reversal: 'Reversal',
  advance_paid: 'Advance paid', advance_utilised: 'Advance used', advance_refunded: 'Advance refunded', advance_adjustment: 'Advance adjustment',
  spent_on_behalf: 'Spent for the apartment', reimbursement_paid: 'Reimbursement received',
}
const SECTIONS = [
  { head: 'receivable', title: 'Bills and payments', up: 'Charged', down: 'Paid or credited', bal: 'Still owed' },
  { head: 'advance', title: 'Advances', up: 'Paid in', down: 'Used or refunded', bal: 'Advance balance' },
  { head: 'reimbursement', title: 'Spent for the apartment', up: 'Spent', down: 'Reimbursed or applied to bills', bal: 'Still to be reimbursed' },
]

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership } = await requireMembership()
  const manager = membership.role === 'admin' || membership.role === 'treasurer'
  const pv = await readView(supabase, 'flatPosition', apartment.id, {}, { all: true, order: 'flat_no' })
  if (!pv.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Flat ledger" /><ErrorState title="The flat ledger is not available for this apartment yet." hint="Ask your administrator when the new ledger will be enabled." /></div>
  const positions = pv.value as Row[]
  const want = typeof sp.flat === 'string' && /^[0-9a-f-]{36}$/i.test(sp.flat) ? sp.flat : null
  const pos = positions.find((p) => String(p.flat_id) === want) ?? positions[0]
  if (!pos) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Flat ledger" /><EmptyState title="No flat to show" hint={manager ? 'Add flats in Apartment Setup.' : 'Your account is not linked to a flat yet.'} /></div>
  const lv = await readView(supabase, 'flatLedger', apartment.id, { flat_id: String(pos.flat_id) }, { all: true, order: 'entry_id' })
  const lines = ((lv.ok ? lv.value : []) as Row[]).sort((a, b) => String(a.txn_date).localeCompare(String(b.txn_date)) || String(a.posted_at).localeCompare(String(b.posted_at)) || num(a.entry_id) - num(b.entry_id))
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export/flat-ledger?flat=${pos.flat_id}`
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={`Flat ${pos.flat_no} ledger`} sub="Everything that has been charged to, paid by, or owed to this flat, in date order.">
        <div className={s.actions}><a className={s.btnQuiet} href={`${exportBase}&format=xlsx`} download>Excel</a><a className={s.btnQuiet} href={`${exportBase}&format=pdf`} download>PDF</a></div>
      </PageHeader>
      {manager && positions.length > 1 ? <nav aria-label="Flats" className={s.toolbar}>{positions.map((p) => <Link key={String(p.flat_id)} prefetch={false} href={`/living/finance/ledger?flat=${p.flat_id}`} aria-current={p.flat_id === pos.flat_id ? 'page' : undefined} className={p.flat_id === pos.flat_id ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>{p.flat_no}</Link>)}</nav> : null}
      <div className={s.cards}>
        <StatCard label="Still owed" value={<Money value={pos.outstanding} />} />
        <StatCard label="Advance held" value={<Money value={pos.advance_balance} />} />
        <StatCard label="To be reimbursed" value={<Money value={pos.pending_reimbursement} />} />
      </div>
      <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Summary for flat {String(pos.flat_no)}</caption><thead><tr><th scope="col">Summary</th><th className={s.num} scope="col">Amount</th></tr></thead><tbody>
        {[['Maintenance charged', pos.maintenance_charged], ['Water charged', pos.water_charged], ['Expense recovery charged', pos.recovery_charged], ['Other charges and opening balance', pos.other_charges], ['Payments received', pos.payments_received], ['Advance applied to bills', pos.advance_applied_to_bills], ['Reimbursement applied to bills', pos.reimbursement_applied_to_bills],
          ['Spent for the apartment', pos.spent_on_behalf], ['Reimbursements received', pos.reimbursements_received], ['Advances paid', pos.advances_paid], ['Advances used', pos.advances_utilised], ['Advances refunded', pos.advances_refunded]].map(([k, v]) => <tr key={String(k)}><th scope="row">{k}</th><td className={s.num}><Money value={v} /></td></tr>)}</tbody></table></div>
      {SECTIONS.map((sec) => { const rows = lines.filter((l) => l.head === sec.head); return (
        <section key={sec.head} aria-label={sec.title}><h2>{sec.title}</h2>
          {rows.length === 0 ? <EmptyState title="Nothing recorded" /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>{sec.title}</caption><thead><tr><th>Date</th><th>What</th><th className={s.num}>{sec.up}</th><th className={s.num}>{sec.down}</th><th className={s.num}>{sec.bal}</th></tr></thead>
              <tbody>{rows.map((l) => { const up = sec.head === 'receivable' ? l.side === 'debit' : l.side === 'credit'; return <tr key={String(l.entry_id)}><td>{String(l.txn_date).slice(0, 10)}</td><td>{TYPE[String(l.line_type)] ?? String(l.line_type)}{l.description ? <div className={s.sub}>{String(l.description)}</div> : null}</td><td className={s.num}>{up ? <Money value={l.amount} /> : ''}</td><td className={s.num}>{up ? '' : <Money value={l.amount} />}</td><td className={s.num}><Money value={l.running_balance} /></td></tr> })}</tbody></table></div>)}
        </section>) })}
      <p className={s.sub}>Published bills cannot be edited. A correction appears here as its own line (an adjustment or a reversal), never as a change to an old line.</p>
    </div>
  )
}

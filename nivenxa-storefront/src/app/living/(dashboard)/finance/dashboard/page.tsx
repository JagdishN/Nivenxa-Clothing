import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import { monthKey, monthParam } from '../shared'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Apartment financial dashboard (management). Billed, collected and outstanding amounts, actual expenditure, cash, liabilities to vendors and residents, advances, recovery and funds are kept apart
// on purpose: they are different things. Every number is read from the database view biz_v_apartment_dashboard (itself built from the ledger and the other financial views); this page computes nothing.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null | unknown>
const num = (x: unknown) => Number(x ?? 0)

export default async function DashboardPage() {
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const dv = await readView(supabase, 'apartmentDashboard', apartment.id)
  const d = dv.ok ? (dv.value as Row[])[0] : undefined
  if (!dv.ok || !d) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Financial dashboard" /><ErrorState title="The financial dashboard is not available for this apartment yet." hint="Ask your administrator when the new ledger will be enabled." /></div>
  const month = monthParam(undefined)
  const wsr = await runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null)
  const ws = wsr.ok ? (wsr.value as { steps: { step: string; blockers: number }[]; can_publish: boolean; maintenance: { calculation: string } }) : null
  const blockers = ws ? ws.steps.reduce((a, x) => a + x.blockers, 0) : null
  const funds = (d.funds as { fund: string; kind: string; balance: number }[]) ?? []
  const mh = (d.meter_health ?? null) as Record<string, number> | null
  const pending = num(d.pending_expense_approvals) + num(d.pending_change_requests)
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export`
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Financial dashboard" sub={`${apartment.name ?? 'Apartment'} · as of ${String(d.today)}`}>
        <div className={s.actions}><Link className={s.btnQuiet} href={`${exportBase}/dashboard?format=xlsx`}>Excel</Link><Link className={s.btnQuiet} href={`${exportBase}/dashboard?format=pdf`}>PDF</Link></div>
      </PageHeader>

      <section aria-labelledby="h-attn"><h2 id="h-attn">Needs attention</h2>
        <div className={s.cards}>
          <StatCard label={`Billing for ${monthKey(month)}`} value={blockers === null ? '—' : <Link href={`/living/finance/billing?month=${monthKey(month)}`}>{ws?.maintenance.calculation === 'published' ? 'Published' : blockers > 0 ? `${blockers} to fix` : ws?.can_publish ? 'Ready to publish' : 'In preparation'}</Link>} />
          <StatCard label="Waiting for a decision" value={<Link href="/living/finance/expenses">{pending === 0 ? 'Nothing waiting' : `${pending} item${pending === 1 ? '' : 's'}`}</Link>} />
          <StatCard label="Overdue dues" value={<>{num(d.overdue_bills) > 0 ? <StatusBadge tone="bad">{String(d.overdue_bills)} overdue</StatusBadge> : <StatusBadge tone="ok">None</StatusBadge>} <Money value={d.overdue_outstanding} /></>} />
          <StatCard label="Water meters" value={mh ? <Link href="/living/finance/water?tab=faults">{num(mh.faults_overdue) > 0 ? `${mh.faults_overdue} overdue` : num(mh.faults_reported) + num(mh.faults_confirmed) > 0 ? `${num(mh.faults_reported) + num(mh.faults_confirmed)} faulty` : 'All in order'}</Link> : '—'} />
        </div>
      </section>

      <section aria-labelledby="h-cash"><h2 id="h-cash">Cash and funds</h2>
        <div className={s.cards}><StatCard label="Bank balance" value={<Money value={d.bank_balance} />} /><StatCard label="Cash in hand" value={<Money value={d.cash_balance} />} />
          {funds.map((f) => <StatCard key={f.fund} label={`${f.fund.charAt(0)}${f.fund.slice(1).toLowerCase()} fund`} value={<Money value={f.balance} />} />)}</div>
        <p className={s.sub}>Fund balances are the bank and cash held for each fund; they are not additional money.</p>
      </section>

      <section aria-labelledby="h-bill"><h2 id="h-bill">Billing and collection</h2>
        <div className={s.cards}><StatCard label="Billed this month" value={<Money value={d.current_billed} />} /><StatCard label="Collected on this month's bills" value={<Money value={d.current_collected} />} /><StatCard label="Still to collect this month" value={<Money value={d.current_outstanding} />} /><StatCard label="Dues from earlier months" value={<Money value={d.previous_outstanding} />} /></div>
      </section>

      <section aria-labelledby="h-fin"><h2 id="h-fin">Income and spending</h2>
        <div className={s.cards}><StatCard label="Income billed to date" value={<Money value={d.income_total} />} /><StatCard label="Actual expenditure to date" value={<Money value={d.expenditure_total} />} /></div>
        <p className={s.sub}>Expenditure counts what the apartment has recognised as spent, whether or not it has been paid yet. Cash is what is actually in the bank and cash accounts.</p>
      </section>

      <section aria-labelledby="h-liab"><h2 id="h-liab">What the apartment owes</h2>
        <div className={s.cards}><StatCard label="Vendors" value={<Money value={d.vendor_liabilities} />} /><StatCard label="Residents to be reimbursed" value={<Money value={d.reimbursement_liabilities} />} /><StatCard label="Advances held for residents" value={<Money value={d.resident_advances} />} /></div>
      </section>

      <section aria-labelledby="h-rec"><h2 id="h-rec">Expense recovery</h2>
        <div className={s.cards}><StatCard label="Recovered through bills" value={<Money value={d.recovery_billed} />} /><StatCard label="Scheduled, not yet billed" value={<Money value={d.recovery_scheduled} />} /><StatCard label="Marked for recovery, no schedule yet" value={<Money value={d.recovery_unscheduled} />} /></div>
      </section>
      {funds.length === 0 && num(d.bank_balance) === 0 ? <EmptyState title="No money has been recorded yet" /> : null}
    </div>
  )
}

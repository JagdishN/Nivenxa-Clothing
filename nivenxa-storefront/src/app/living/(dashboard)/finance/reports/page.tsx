import { requireMembership } from '@/lib/living/auth'
import { PageHeader, ErrorState } from '@/app/living/_ui/ui'
import ReportClient from '../ReportClient'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Historical financial reports for management: monthly, quarterly, half-yearly, calendar or financial year, or a custom range, with the previous period and a drill-down to the transactions.
export const dynamic = 'force-dynamic'
export default async function ReportsPage() {
  const { apartment, membership } = await requireMembership()
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Financial reports" /><ErrorState title="Financial reports are for the apartment's managers." /></div>
  return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Financial reports" sub="Opening and closing balances, billed, collected, outstanding, spent, cash, liabilities and advances for any period." /><ReportClient apartmentId={apartment.id} /></div>
}

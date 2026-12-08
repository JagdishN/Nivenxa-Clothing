import { requireMembership } from '@/lib/living/auth'
import { ErrorState, PageHeader } from '../ui'
import ExpenseWorkspace, { type ExpenseRow } from './ExpenseWorkspace'
import s from '../ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Expenses on the NEW ledger (relational, proposed migration 3). Read through the caller's own client: the database decides what this person may see (managers: every expense with its
// workflow state; residents: recognised common expenditure only). Writes go through the versioned API, never from this page. If the migration is not applied the page says so; it never falls back
// to the legacy JSON tables and never computes a financial figure itself.
export const dynamic = 'force-dynamic'
export default async function LedgerExpensesPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const isManager = membership.role === 'admin' || membership.role === 'treasurer'
  const view = isManager ? 'biz_v_expense_management' : 'biz_v_common_expenditure'
  const { data, error } = await supabase.from(view).select('*').eq('apartment_id', apartment.id).order('expense_date', { ascending: false }).limit(500)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Expenses" sub={isManager ? 'Recognition, payment and recovery are separate steps.' : 'Common expenditure recognised for your apartment.'} />
      {error
        ? <ErrorState title="The financial ledger is not available for this apartment yet." hint="Your existing expenses are unaffected. Ask your administrator when the new ledger will be enabled." />
        : <ExpenseWorkspace apartmentId={apartment.id} isManager={isManager} rows={(data ?? []) as ExpenseRow[]} />}
    </div>
  )
}

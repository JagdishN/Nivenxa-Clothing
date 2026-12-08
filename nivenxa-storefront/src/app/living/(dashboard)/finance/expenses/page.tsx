import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { ErrorState, PageHeader } from '../ui'
import type { CycleInfo } from './RecoveryChoice'
import type { PlanRow } from './RecoveryPlanPanel'
import type { DocumentRow } from './ExpenseDocuments'
import ExpenseWorkspace, { type ApprovalRow, type CategoryRow, type ExpenseRow, type InstalmentRow, type PaymentRow, type PolicyRow, type ReimbursementRow, type ScheduleRow, type CorrectionRow } from './ExpenseWorkspace'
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
  const loadView = async (v: 'approvalPolicy' | 'expenseApprovals') => { if (!isManager) return []; const r = await readView(supabase, v, apartment.id); return r.ok ? (r.value as Record<string, unknown>[]) : [] }
  const loadAny = async (v: 'expensePayments' | 'recoverySchedules' | 'recoveryInstalments' | 'reimbursements' | 'expenseCycle' | 'recoveryPlans' | 'expenseCorrections') => { if (!isManager && v !== 'reimbursements') return []; const r = await readView(supabase, v, apartment.id); return r.ok ? (r.value as Record<string, unknown>[]) : [] }
  // package 6b views: if it is not applied the screen still works without the new panels (no cycle information means the recovery choice is simply not offered)
  const loadDocs = async () => { const r = await readView(supabase, 'expenseDocuments', apartment.id); return r.ok ? (r.value as Record<string, unknown>[]) : [] }
  const [policies, approvals, payments, schedules, instalments, reimbursements, cycles, plans, corrections, documents] = await Promise.all([loadView('approvalPolicy'), loadView('expenseApprovals'), loadAny('expensePayments'), loadAny('recoverySchedules'), loadAny('recoveryInstalments'), loadAny('reimbursements'), loadAny('expenseCycle'), loadAny('recoveryPlans'), loadAny('expenseCorrections'), loadDocs()])
  const { data: cats } = await supabase.from('biz_expense_categories').select('code, name, default_treatment').order('name', { ascending: true }).limit(200)
  const { data: vendors } = isManager ? await supabase.from('fnd_parties').select('id, name').eq('apartment_id', apartment.id).order('name', { ascending: true }).limit(200) : { data: [] }
  const { data: flats } = await supabase.from('living_flats').select('id, flat_no').eq('apartment_id', apartment.id).order('flat_no', { ascending: true }).limit(500)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Expenses" sub={isManager ? 'Recognition, payment and recovery are separate steps.' : 'Common expenditure recognised for your apartment.'} />
      {error
        ? <ErrorState title="The financial ledger is not available for this apartment yet." hint="Your existing expenses are unaffected. Ask your administrator when the new ledger will be enabled." />
        : <ExpenseWorkspace apartmentId={apartment.id} isManager={isManager} isAdmin={membership.role === 'admin'} rows={(data ?? []) as ExpenseRow[]} policies={policies as unknown as PolicyRow[]} approvals={approvals as unknown as ApprovalRow[]} lookups={{ cycle: (cycles[0] as unknown as CycleInfo | undefined) ?? null, plans: plans as unknown as PlanRow[], documents: documents as unknown as DocumentRow[], corrections: corrections as unknown as CorrectionRow[], categories: (cats ?? []) as unknown as CategoryRow[], vendors: (vendors ?? []) as unknown as { id: string; name: string }[], flats: (flats ?? []) as unknown as { id: string; flat_no: string }[], payments: payments as unknown as PaymentRow[], schedules: schedules as unknown as ScheduleRow[], instalments: instalments as unknown as InstalmentRow[], reimbursements: reimbursements as unknown as ReimbursementRow[] }} />}
    </div>
  )
}

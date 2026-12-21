import Link from 'next/link'
import { readView, readViewPage } from '@/lib/living/api/finance'
import { ErrorState, Money, PageHeader, StatCard } from '@/app/living/_ui/ui'
import { translator } from '@/app/living/_ui/i18n'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { Pager, moneyCtx, pageParam, str } from '../_money/kit'
import type { PlanRow } from './RecoveryPlanPanel'
import type { DocumentRow } from './ExpenseDocuments'
import type { ClaimReviewRow } from './ClaimReview'
import ExpenseWorkspace, { type ApprovalRow, type CategoryRow, type ExpenseRow, type InstalmentRow, type PaymentRow, type PolicyRow, type ScheduleRow, type CorrectionRow } from './ExpenseWorkspace'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Expenses on the relational ledger. The list is read ONE PAGE at a time in the database (status filter and description search are applied there too), so an apartment with
// thousands of expenses never loads them all into the browser. The totals at the top are summed from the database view over all rows, not from the page shown.
// Managers see every expense with its workflow state; residents see recorded common expenditure only. Writes go through the versioned API; this page computes no financial figure of its own.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/expenses'
const SIZE = 25
const STATUSES = ['draft', 'submitted', 'returned', 'approved', 'recognised', 'rejected', 'voided'] as const

export default async function LedgerExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership, isManager, lang, t: tm, flats, today } = await moneyCtx()
  const t = translator(EXPENSE, lang)
  const view = isManager ? 'expenseManagement' : 'expenditure'
  const page = pageParam(sp.page)
  const status = isManager && (STATUSES as readonly string[]).includes(str(sp.status)) ? str(sp.status) : ''
  const q = str(sp.q).slice(0, 60)
  const [list, all] = await Promise.all([
    readViewPage(supabase, view, apartment.id, { order: 'expense_date', page, size: SIZE, filters: status ? { status } : {}, search: q ? { column: 'description', text: q } : undefined }),
    readView(supabase, view, apartment.id, {}, { all: true, order: 'expense_date' }),
  ])
  const allRows = (all.ok ? all.value : []) as ExpenseRow[]
  const n = (v: unknown) => Number(v ?? 0) || 0
  const sum = (f: (r: ExpenseRow) => number) => allRows.reduce((a, r) => a + f(r), 0)
  const spent = sum((r) => (r.status === 'recognised' ? n(r.amount) : 0))
  const unpaid = sum((r) => (r.status === 'recognised' && r.payment_status !== 'paid' ? n(r.outstanding) : 0))
  const toRecover = sum((r) => n(r.recovery_pending))
  const waiting = allRows.filter((r) => r.status === 'submitted').length

  const loadM = async (v: 'approvalPolicy' | 'expenseApprovals' | 'expensePayments' | 'recoverySchedules' | 'recoveryInstalments' | 'recoveryPlans' | 'expenseCorrections' | 'expenseDocuments') => { if (!isManager && v !== 'expenseDocuments') return []; const r = await readView(supabase, v, apartment.id); return r.ok ? (r.value as Record<string, unknown>[]) : [] }
  const [policies, approvals, payments, schedules, instalments, plans, corrections, documents] = await Promise.all([loadM('approvalPolicy'), loadM('expenseApprovals'), loadM('expensePayments'), loadM('recoverySchedules'), loadM('recoveryInstalments'), loadM('recoveryPlans'), loadM('expenseCorrections'), loadM('expenseDocuments')])
  // package 7l: the review of resident claims (who may decide, similar claims, the earlier claim); absent before 7l, so the page works without it
  const claimReviews = isManager ? await readView(supabase, 'expenseClaimReview', apartment.id).then((r) => (r.ok ? r.value : [])) : []
  const { data: cats } = await supabase.from('biz_expense_categories').select('code, name, default_treatment').order('name', { ascending: true }).limit(200)
  const { data: vendors } = isManager ? await supabase.from('fnd_parties').select('id, name').eq('apartment_id', apartment.id).order('name', { ascending: true }).limit(500) : { data: [] }
  const filtered = !!(status || q)
  // The expense open in the side drawer (?open=<id>, set by the workspace). It is taken from the rows this person may already read (the same view, their own session),
  // so an action that moves it out of the filtered page keeps the drawer on its fresh, authoritative state, and a lost permission closes the drawer.
  const openId = isManager ? str(sp.open) : ''
  const pinned = openId ? allRows.find((r) => r.expense_id === openId) ?? null : null
  const clearHref = BASE

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'expenses')} sub={isManager ? t('leadM') : t('leadR')} />
      {!list.ok ? <ErrorState title={t('notAvailable')} /> : <>
        <div className={s.cards}>
          <StatCard label={t('spent')} value={<Money value={spent} />} />
          {isManager ? <><StatCard label={t('unpaid')} value={<Money value={unpaid} />} /><StatCard label={t('toRecover')} value={<Money value={toRecover} />} /><StatCard label={t('waiting')} value={waiting} /></> : null}
        </div>
        <form className={s.filterBar} method="get" action={BASE} role="search" aria-label={t('search')}>
          <div className={s.field}><label htmlFor="e-q">{t('search')}</label><input id="e-q" name="q" type="search" className={s.input} defaultValue={q} maxLength={60} /></div>
          {isManager ? <div className={s.field}><label htmlFor="e-st">{t('statusFilter')}</label><select id="e-st" name="status" className={s.select} defaultValue={status}><option value="">{t('allStatuses')}</option>{STATUSES.map((k) => <option key={k} value={k}>{t(`s_${k}`)}</option>)}</select></div> : null}
          <button type="submit" className={s.btnQuiet}>{t('show')}</button>{filtered ? <Link className={s.btnQuiet} href={clearHref}>{t('clear')}</Link> : null}
        </form>
        <ExpenseWorkspace today={today} apartmentId={apartment.id} isManager={isManager} isAdmin={membership.role === 'admin'} rows={list.value.rows as ExpenseRow[]} pinned={pinned} filtered={filtered}
          policies={policies as unknown as PolicyRow[]} approvals={approvals as unknown as ApprovalRow[]}
          lookups={{ claimReviews: claimReviews as unknown as ClaimReviewRow[], plans: plans as unknown as PlanRow[], documents: documents as unknown as DocumentRow[], corrections: corrections as unknown as CorrectionRow[], categories: (cats ?? []) as unknown as CategoryRow[], vendors: (vendors ?? []) as unknown as { id: string; name: string }[], flats, payments: payments as unknown as PaymentRow[], schedules: schedules as unknown as ScheduleRow[], instalments: instalments as unknown as InstalmentRow[] }} />
        <Pager base={BASE} params={{ status, q }} page={page} more={list.value.more} t={tm} />
        {isManager ? <p className={s.sub}><Link href="/living/finance/credits?tab=owed">{t('owedLink')}</Link> · <Link href="/living/finance/claims">{t('myClaimsLink')}</Link></p> : null}
      </>}
    </div>
  )
}

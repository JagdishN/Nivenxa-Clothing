import { readView, readViewPage } from '@/lib/living/api/finance'
import { ErrorState } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Choices from '@/app/living/_ui/Choices'
import { translator } from '@/app/living/_ui/i18n'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { formatCurrency } from '@/lib/living/format'
import { Pager, moneyCtx, pageParam, str } from '../_money/kit'
import { Figure, Figures } from '../reports/Figure'
import type { PlanRow } from './RecoveryPlanPanel'
import type { DocumentRow } from './ExpenseDocuments'
import type { ClaimReviewRow } from './ClaimReview'
import ExpenseWorkspace, { type ApprovalRow, type CategoryRow, type ExpenseRow, type InstalmentRow, type PaymentRow, type PolicyRow, type ScheduleRow, type CorrectionRow } from './ExpenseWorkspace'
import ExpenseTop from './ExpenseTop'
import l from '@/app/living/_ui/Lists.module.scss'
import e from './Expenses.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Expenses on the relational ledger. The list is read ONE PAGE at a time in the database (status filter and description search are applied there too), so an apartment with
// thousands of expenses never loads them all into the browser. The totals at the top are summed from the database view over all rows, not from the page shown.
// Managers see every expense with its workflow state; residents see recorded common expenditure only. Writes go through the versioned API; this page computes no financial figure of its own.
// Layout (Prompt E, owner design "Expenses · list", 23 Dec): the find box, the approval rule and New expense in one row; four figure cards; one card with the status tabs (the same
// ?status= addresses as the old dropdown, each with its count) and the list. The addresses, their parameters (status, q, page, open) and every action are as before.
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
  const waitingRows = allRows.filter((r) => r.status === 'submitted'), waiting = waitingRows.length
  // the lines under the figures only count the rows each figure already adds up; no amount is worked out here
  const unpaidCount = allRows.filter((r) => r.status === 'recognised' && r.payment_status !== 'paid' && n(r.outstanding) > 0).length
  const recoverCount = allRows.filter((r) => n(r.recovery_pending) > 0).length
  const many = (k: number) => (k === 1 ? t('nExpenses1') : t('nExpenses', { n: k }))

  const loadM = async (v: 'approvalPolicy' | 'expenseApprovals' | 'expensePayments' | 'recoverySchedules' | 'recoveryInstalments' | 'recoveryPlans' | 'expenseCorrections' | 'expenseDocuments') => { if (!isManager && v !== 'expenseDocuments') return []; const r = await readView(supabase, v, apartment.id); return r.ok ? (r.value as Record<string, unknown>[]) : [] }
  const [policies, approvals, payments, schedules, instalments, plans, corrections, documents] = await Promise.all([loadM('approvalPolicy'), loadM('expenseApprovals'), loadM('expensePayments'), loadM('recoverySchedules'), loadM('recoveryInstalments'), loadM('recoveryPlans'), loadM('expenseCorrections'), loadM('expenseDocuments')])
  // package 7l: the review of resident claims (who may decide, similar claims, the earlier claim); absent before 7l, so the page works without it
  const claimReviews = isManager ? await readView(supabase, 'expenseClaimReview', apartment.id).then((r) => (r.ok ? r.value : [])) : []
  const { data: cats } = await supabase.from('biz_expense_categories').select('code, name, default_treatment').order('name', { ascending: true }).limit(200)
  const { data: vendors } = isManager ? await supabase.from('fnd_parties').select('id, name').eq('apartment_id', apartment.id).order('name', { ascending: true }).limit(500) : { data: [] }
  const filtered = !!(status || q)
  // The expense open in the side panel (?open=<id>, set by the workspace). It is taken from the rows this person may already read (the same view, their own session),
  // so an action that moves it out of the filtered page keeps the panel on its fresh, authoritative state, and a lost permission closes the panel.
  const openId = isManager ? str(sp.open) : ''
  const pinned = openId ? allRows.find((r) => r.expense_id === openId) ?? null : null

  // the approval rule in force, in a few words ("one approver"), as the row shows it
  const cur = (policies as unknown as PolicyRow[]).find((p) => p.is_current)
  const rule = cur?.mode === 'maker_checker' ? t('rs_maker_checker') : cur?.mode === 'threshold' ? t('rs_threshold', { amount: formatCurrency(n(cur.threshold)) }) : t('rs_single')
  // the status tabs: All and every status that has an expense (and the chosen one), each with its count; the find box applies to the counts as it does to the list
  const words = q.toLocaleLowerCase()
  const found = words ? allRows.filter((r) => (r.description ?? '').toLocaleLowerCase().includes(words)) : allRows
  const href = (st: string) => `${BASE}?${new URLSearchParams({ ...(st ? { status: st } : {}), ...(q ? { q } : {}) }).toString()}`.replace(/\?$/, '')
  const tabName = (st: string) => (st === 'submitted' ? t('tab_submitted') : st === 'returned' ? t('tab_returned') : t(`s_${st}` as 's_draft'))
  const tabs = [{ id: '', label: t('allStatuses'), badge: found.length, href: href('') },
    ...STATUSES.filter((st) => st === status || found.some((r) => r.status === st)).map((st) => ({ id: st, label: tabName(st), badge: found.filter((r) => r.status === st).length, href: href(st) }))]

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'expenses')} helpInHead help={<p>{isManager ? t('leadM') : t('leadR')}</p>} />
      {!list.ok ? <ErrorState title={t('notAvailable')} /> : <>
        <ExpenseTop apartmentId={apartment.id} isManager={isManager} isAdmin={membership.role === 'admin'} q={q} status={status} rule={rule} today={today}
          policies={policies as unknown as PolicyRow[]} lookups={{ categories: (cats ?? []) as unknown as CategoryRow[], vendors: (vendors ?? []) as unknown as { id: string; name: string }[], flats }} />
        {isManager ? (
          <Figures pairs label={t('figures')}>
            <Figure icon="chart" tone="neutral" label={t('spentAs')} value={spent} line={t('spentLine')} />
            <Figure icon="alert" tone="due" label={t('unpaid')} value={unpaid} line={unpaidCount ? many(unpaidCount) : t('nothingUnpaid')} />
            <Figure icon="history" tone="neutral" label={t('toRecover')} value={toRecover} line={recoverCount ? many(recoverCount) : t('nothingToRecover')} />
            <Figure icon="bell" tone="wait" count label={t('waiting')} value={waiting} line={waiting === 1 ? waitingRows[0].description : waiting ? many(waiting) : t('nothingWaiting')} />
          </Figures>
        ) : (
          <Figures pairs label={t('figures')}><Figure icon="chart" tone="neutral" label={t('spentAs')} value={spent} line={t('spentLine')} /></Figures>
        )}
        <Card>
          {isManager ? <div className={l.cardTabs}><Choices look="tabs" max={8} label={t('statusFilter')} caption={t('statusFilter')} active={status} options={tabs} /></div> : null}
          <div className={e.list}>
            <ExpenseWorkspace today={today} apartmentId={apartment.id} isManager={isManager} rows={list.value.rows as ExpenseRow[]} pinned={pinned} filtered={filtered}
              approvals={approvals as unknown as ApprovalRow[]}
              lookups={{ claimReviews: claimReviews as unknown as ClaimReviewRow[], plans: plans as unknown as PlanRow[], documents: documents as unknown as DocumentRow[], corrections: corrections as unknown as CorrectionRow[], categories: (cats ?? []) as unknown as CategoryRow[], vendors: (vendors ?? []) as unknown as { id: string; name: string }[], flats, payments: payments as unknown as PaymentRow[], schedules: schedules as unknown as ScheduleRow[], instalments: instalments as unknown as InstalmentRow[] }} />
            <Pager base={BASE} params={{ status, q }} page={page} more={list.value.more} t={tm} />
          </div>
        </Card>
      </>}
    </Kit>
  )
}

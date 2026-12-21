import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import { monthKey, monthParam } from '../shared'
import { getLang } from '@/lib/living/i18n'
import { HOME } from '@/app/living/_ui/text/home'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Apartment financial dashboard (management). Billed, collected and outstanding amounts, actual expenditure, cash, liabilities to vendors and residents, advances, recovery and funds are kept apart
// on purpose: they are different things. Every number is read from the database view biz_v_apartment_dashboard (itself built from the ledger and the other financial views); this page computes nothing.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null | unknown>
const num = (x: unknown) => Number(x ?? 0)

export default async function DashboardPage() {
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(), t = translator(HOME, lang)
  const dv = await readView(supabase, 'apartmentDashboard', apartment.id)
  const d = dv.ok ? (dv.value as Row[])[0] : undefined
  if (!dv.ok || !d) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'dashboard')} /><ErrorState title={t('notReady')} hint={t('notReadyHint')} /></div>
  const month = monthParam(undefined, today)
  const wsr = await runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null)
  const ws = wsr.ok ? (wsr.value as { steps: { step: string; blockers: number }[]; can_publish: boolean; maintenance: { calculation: string } }) : null
  const blockers = ws ? ws.steps.reduce((a, x) => a + x.blockers, 0) : null
  const funds = (d.funds as { fund: string; kind: string; balance: number }[]) ?? []
  const mh = (d.meter_health ?? null) as Record<string, number> | null
  const pending = num(d.pending_expense_approvals) + num(d.pending_change_requests)
  const monthName = new Date(`${month}T00:00:00`).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' })
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export`
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'dashboard')} sub={t('asOf', { date: new Date(`${String(d.today).slice(0, 10)}T00:00:00`).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric' }) })}>
        <div className={s.actions}><a className={s.btnQuiet} href={`${exportBase}/dashboard?format=xlsx`} download>Excel</a><a className={s.btnQuiet} href={`${exportBase}/dashboard?format=pdf`} download>PDF</a></div>
      </PageHeader>

      <section aria-labelledby="h-attn"><h2 id="h-attn">{t('attention')}</h2>
        <div className={s.cards}>
          <StatCard label={t('billingFor', { month: monthName })} value={blockers === null ? '—' : <Link href={`/living/finance/billing?month=${monthKey(month)}`}>{ws?.maintenance.calculation === 'published' ? t('published') : blockers > 0 ? t('toFix', { n: blockers }) : ws?.can_publish ? t('readyToPublish') : t('inPreparation')}</Link>} />
          <StatCard label={t('waitingDecision')} value={<Link href="/living/finance/expenses">{pending === 0 ? t('nothingWaiting') : t('itemsN', { n: pending })}</Link>} />
          <StatCard label={t('overdueDues')} value={<>{num(d.overdue_bills) > 0 ? <StatusBadge tone="bad">{t('overdueBadge', { n: num(d.overdue_bills) })}</StatusBadge> : <StatusBadge tone="ok">{t('none')}</StatusBadge>} <Money value={d.overdue_outstanding} /></>} />
          <StatCard label={t('waterMeters')} value={mh ? <Link href="/living/finance/water?tab=faults">{num(mh.faults_overdue) > 0 ? t('metersOverdue', { n: num(mh.faults_overdue) }) : num(mh.faults_reported) + num(mh.faults_confirmed) > 0 ? t('metersFaulty', { n: num(mh.faults_reported) + num(mh.faults_confirmed) }) : t('metersOk')}</Link> : '—'} />
        </div>
      </section>

      <section aria-labelledby="h-cash"><h2 id="h-cash">{t('cashFunds')}</h2>
        <div className={s.cards}><StatCard label={t('bank')} value={<Money value={d.bank_balance} />} /><StatCard label={t('cash')} value={<Money value={d.cash_balance} />} />
          {funds.map((f) => <StatCard key={f.fund} label={t('fundName', { fund: `${f.fund.charAt(0)}${f.fund.slice(1).toLowerCase()}` })} value={<Money value={f.balance} />} />)}</div>
        <p className={s.sub}>{t('fundsNote')}</p>
      </section>

      <section aria-labelledby="h-bill"><h2 id="h-bill">{t('billingCollection')}</h2>
        <div className={s.cards}><StatCard label={t('billedMonth')} value={<Money value={d.current_billed} />} /><StatCard label={t('collectedMonth')} value={<Money value={d.current_collected} />} /><StatCard label={t('stillToCollect')} value={<Money value={d.current_outstanding} />} /><StatCard label={t('earlierDues')} value={<Money value={d.previous_outstanding} />} /></div>
      </section>

      <section aria-labelledby="h-fin"><h2 id="h-fin">{t('incomeSpending')}</h2>
        <div className={s.cards}><StatCard label={t('incomeToDate')} value={<Money value={d.income_total} />} /><StatCard label={t('spentToDate')} value={<Money value={d.expenditure_total} />} /></div>
        <p className={s.sub}>{t('spendNote')}</p>
      </section>

      <section aria-labelledby="h-liab"><h2 id="h-liab">{t('aptOwes')}</h2>
        <div className={s.cards}><StatCard label={t('vendors')} value={<Money value={d.vendor_liabilities} />} /><StatCard label={t('reimbursements')} value={<Money value={d.reimbursement_liabilities} />} /><StatCard label={t('advancesHeld')} value={<Money value={d.resident_advances} />} /></div>
      </section>

      <section aria-labelledby="h-rec"><h2 id="h-rec">{t('recovery')}</h2>
        <div className={s.cards}><StatCard label={t('recBilled')} value={<Money value={d.recovery_billed} />} /><StatCard label={t('recScheduled')} value={<Money value={d.recovery_scheduled} />} /><StatCard label={t('recUnscheduled')} value={<Money value={d.recovery_unscheduled} />} /></div>
      </section>
      {funds.length === 0 && num(d.bank_balance) === 0 ? <EmptyState title={t('noMoneyYet')} /> : null}
    </div>
  )
}

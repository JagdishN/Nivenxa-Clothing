import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { regionalFor } from '@/lib/living/api/exports'
import { getApartmentRegion } from '@/lib/living/region'
import { financialYear } from '@/lib/living/zoneDates'
import { Card, ErrorState, Meter, Money, StatusBadge } from '@/app/living/_ui/ui'
import { monthKey, monthParam } from '../shared'
import { getLang } from '@/lib/living/i18n'
import { HOME } from '@/app/living/_ui/text/home'
import { EXPENSE_CATEGORY } from '@/app/living/_ui/text/messages'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'
import { BarList, ColumnChart } from '../reports/Charts'
import Download from '../reports/Download'
import { CardLink, Figure, Figures } from '../reports/Figure'
import g from './Glance.module.scss'

// Money at a glance (management; owner design "Reports · Money at a glance", 23 Dec): four figure cards, then Billed and collected, Spending by heading and Needs attention, in one window on a laptop.
// Billed, collected and outstanding amounts, actual expenditure, cash, liabilities to vendors and residents and advances are kept apart on purpose: they are different things.
// The figures are read from the database view biz_v_apartment_dashboard; the six months and this financial year from the stable database function biz_financial_report (report/financial, as Detailed
// reports uses it) and spending by heading from biz_v_report_spending. The page only adds figures the database gave it (bank and cash; vendors and residents; months of this year) and works out nothing else.
// Expense recovery is in Detailed reports (Statement), with the bank, cash and fund balances.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null | unknown>
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- the report is an opaque database result
const num = (x: unknown) => Number(x ?? 0) || 0
const has = <D extends object>(d: D, k: string): k is Extract<keyof D, string> => k in d

export default async function DashboardPage() {
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(), t = translator(HOME, lang), te = translator(EXPENSE_CATEGORY, lang)
  const dv = await readView(supabase, 'apartmentDashboard', apartment.id)
  const d = dv.ok ? (dv.value as Row[])[0] : undefined
  if (!dv.ok || !d) return <Kit><PageTop title={navTitle(lang, 'dashboard')} /><ErrorState title={t('notReady')} hint={t('notReadyHint')} /></Kit>
  const month = monthParam(undefined, today)
  // the six months up to this one, and this financial year of the apartment's own settings (as Detailed reports uses it)
  const region = await getApartmentRegion(supabase, apartment.id, today)
  const fy = financialYear(today, region.fyStartMonth ?? 1, region.fyStartDay ?? 1)
  const m = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); m.setUTCMonth(m.getUTCMonth() - 5)
  const six = m.toISOString().slice(0, 10), from = six < fy.start ? six : fy.start
  const [wsr, rep, spend, cats, regional] = await Promise.all([
    runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null),
    runOperation(supabase, 'apartment', apartment.id, 'report/financial', { granularity: 'monthly', from, to: today, compare: false }, null),
    readView(supabase, 'reportSpending', apartment.id, {}, { all: true, order: 'month' }),
    readView(supabase, 'expenseCategories', apartment.id),
    regionalFor(supabase, apartment.id),
  ])
  const fmt = { locale: LOCALE[lang], currency: regional.currency }
  const ws = wsr.ok ? (wsr.value as { steps: { step: string; blockers: number }[]; can_publish: boolean; maintenance: { calculation: string } }) : null
  const blockers = ws ? ws.steps.reduce((a, x) => a + x.blockers, 0) : null
  const funds = (d.funds as { fund: string; kind: string; balance: number }[]) ?? []
  const operating = funds.find((f) => f.fund === 'OPERATING')
  const mh = (d.meter_health ?? null) as Record<string, number> | null
  const pending = num(d.pending_expense_approvals) + num(d.pending_change_requests)
  const monthName = new Date(`${month}T00:00:00`).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' })
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export`
  const money = (v: unknown) => new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency, maximumFractionDigits: 0 }).format(num(v))

  // the report's months: the last six for the chart, those of this financial year for the year's figures
  const periods: J[] = rep.ok ? (((rep.value as J).periods ?? []) as J[]) : []
  const st = (p: J) => (p.statement ?? {}) as J
  const last6 = periods.filter((p) => String(p.from) >= six)
  const thisYear = periods.filter((p) => String(p.from) >= fy.start)
  const spentYear = thisYear.reduce((a, p) => a + num(st(p).expenditure?.operating), 0), billedYear = thisYear.reduce((a, p) => a + num(st(p).billing?.billed_total), 0)
  const short = (p: J) => new Date(`${String(p.from).slice(0, 10)}T00:00:00Z`).toLocaleDateString(LOCALE[lang], { month: 'short', timeZone: 'UTC' })

  // spending by heading for this financial year, the six largest
  const catRows = cats.ok ? (cats.value as Row[]) : []
  const catName = (code: unknown) => {
    const k = catRows.find((x) => x.code === code), key = String(code ?? '')
    return k && !k.system ? String(k.name ?? code) : has(EXPENSE_CATEGORY, key) ? te(key) : String(k?.name ?? code ?? '')
  }
  const byHead = new Map<string, { name: string; value: number }>()
  for (const r of (spend.ok ? (spend.value as Row[]) : []).filter((x) => x.kind === 'operating' && String(x.month ?? '').slice(0, 10) >= fy.start.slice(0, 7) + '-01' && String(x.month ?? '').slice(0, 10) <= today)) {
    const k = String(r.category_code ?? ''), cur = byHead.get(k) ?? { name: catName(r.category_code), value: 0 }
    cur.value += num(r.amount); byHead.set(k, cur)
  }
  const top = [...byHead.values()].filter((h) => h.value > 0).sort((a, b) => b.value - a.value).slice(0, 6)

  const billed = num(d.current_billed), collected = num(d.current_collected)
  const pct = billed > 0 ? Math.round((collected / billed) * 100) : null
  const owes = num(d.vendor_liabilities) + num(d.reimbursement_liabilities)
  const none = <StatusBadge tone="ok">{t('none')}</StatusBadge>
  const items = (n: number) => n === 1 ? t('itemsOne') : t('itemsN', { n })
  const detailed = <CardLink href="/living/finance/reports">{t('detailedLink')}</CardLink>
  const faulty = mh ? num(mh.faults_reported) + num(mh.faults_confirmed) : 0
  const asOf = new Date(`${String(d.today).slice(0, 10)}T00:00:00`).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <Kit>
      {/* the row below the tabs holds only Download; the date of the figures is in the page help beside the title (owner review of 10a, 23 Dec) */}
      <PageTop title={navTitle(lang, 'dashboard')} helpInHead help={<><p>{t('asOf', { date: asOf })}</p><p>{t('fundsNote')}</p><p>{t('spendNote')}</p></>}>
        <Download label={t('downloadLabel')} formats={[{ id: 'xlsx', label: t('downloadExcel'), href: `${exportBase}/dashboard?format=xlsx` }, { id: 'pdf', label: t('downloadPdf'), href: `${exportBase}/dashboard?format=pdf` }]} />
      </PageTop>

      <Figures label={t('figuresLabel')}>
        <Figure icon="bank" label={t('gBank')} value={num(d.bank_balance) + num(d.cash_balance)} tone="held" line={operating ? t('gBankLine', { amount: money(operating.balance) }) : undefined} />
        <Figure icon="receipt" label={t('gDues')} value={num(d.current_outstanding) + num(d.previous_outstanding)} tone="due" line={t('gDuesLine', { current: money(d.current_outstanding), earlier: money(d.previous_outstanding) })} />
        <Figure icon="alert" label={t('gOwes')} value={owes} tone="due" line={t('gOwesLine', { vendors: money(d.vendor_liabilities), residents: money(d.reimbursement_liabilities) })} />
        <Figure icon="wallet" label={t('gSpent')} value={spentYear} tone="neutral" line={t('gSpentLine', { amount: money(billedYear) })} />
      </Figures>

      {/* three cards 16 px apart, each as tall as the tallest one's content; every heading is the shared card header with its link on the right */}
      <div className={g.row}>
        <Card icon={['billing', 'chart']} title={t('cBilled')} line={t('cBilledLine')} actions={detailed}>
          {rep.ok && last6.length ? <>
            <ColumnChart bare titled title={t('cBilled')} note={t('cBilledLine')} height={92} labelRoom={36} labels={last6.map(short)} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('chartMonth')}
              series={[{ name: t('sBilled'), values: last6.map((p) => num(st(p).billing?.billed_total)) }, { name: t('sCollected'), values: last6.map((p) => num(st(p).collections?.net)) }]} />
            <div className={g.meter}>{billed > 0 ? <Meter pct={pct} label={t('collectedShare', { collected: money(collected), billed: money(billed), pct: pct ?? 0 })} /> : <p className={g.muted}>{t('noBillsMonth')}</p>}</div>
          </> : <p className={g.muted}>{t('notReadyHint')}</p>}
        </Card>

        <Card icon={['money', 'wallet']} title={t('cSpend')} line={t('cSpendLine')} actions={detailed}>
          {!spend.ok ? <p className={g.muted}>{t('spendMissing')}</p>
            : top.length === 0 ? <p className={g.muted}>{t('noSpend')}</p>
            : <BarList bare titled title={t('cSpend')} note={t('cSpendLine')} rows={top} rowHeight={26} amountRight fmt={fmt} tableLabel={t('asTable')} nameLabel={t('colHeading')} valueLabel={t('colAmount')} />}
        </Card>

        <Card icon={['attention', 'alert']} title={t('attention')}>
          <ul className={g.list}>
            <li><Link className={g.name} href={`/living/finance/billing?month=${monthKey(month)}`}>{t('billingFor', { month: monthName })}</Link>
              <span>{blockers === null ? '—' : blockers > 0 ? <CardLink href={`/living/finance/billing?month=${monthKey(month)}`}>{t('toFix', { n: blockers })}</CardLink>
                : <span className={g.state}>{ws?.maintenance.calculation === 'published' ? t('published') : ws?.can_publish ? t('readyToPublish') : t('inPreparation')}{' '}{none}</span>}</span></li>
            <li><Link className={g.name} href="/living/finance/expenses">{t('waitingDecision')}</Link>
              <span>{pending > 0 ? <CardLink href="/living/finance/expenses">{items(pending)}</CardLink> : none}</span></li>
            <li><span className={g.name}>{t('overdueDues')}</span>
              <span>{num(d.overdue_bills) > 0 ? <span className={g.state}><CardLink href="/living/billing">{num(d.overdue_bills) === 1 ? t('overdueOne') : t('overdueBadge', { n: num(d.overdue_bills) })}</CardLink><span className={g.due}><Money value={d.overdue_outstanding} /></span></span> : none}</span></li>
            <li><Link className={g.name} href="/living/finance/water?tab=faults">{t('waterMeters')}</Link>
              <span>{!mh ? '—' : num(mh.faults_overdue) > 0 ? <CardLink href="/living/finance/water?tab=faults">{t('metersOverdue', { n: num(mh.faults_overdue) })}</CardLink>
                : faulty > 0 ? <CardLink href="/living/finance/water?tab=faults">{t('metersFaulty', { n: faulty })}</CardLink> : none}</span></li>
          </ul>
          <div className={g.owes}>
            <h3>{t('aptOwes')}</h3>
            <p><span>{t('owesRepay')}</span><span className={owes > 0 ? g.due : undefined}><Money value={owes} /></span></p>
            <p><span>{t('advancesHeld')}</span><span className={num(d.resident_advances) > 0 ? g.advance : undefined}><Money value={d.resident_advances} /></span></p>
          </div>
        </Card>
      </div>
    </Kit>
  )
}

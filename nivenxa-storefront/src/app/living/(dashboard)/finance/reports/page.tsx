import { getApartmentRegion } from '@/lib/living/region'
import { dayBefore, dayInZone, financialYear } from '@/lib/living/zoneDates'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Card, EmptyState, ErrorState, Money, Notice, PermissionState } from '@/app/living/_ui/ui'
import Table from '@/app/living/_ui/Table'
import PickField from '@/app/living/_ui/PickField'
import Icon from '@/app/living/_ui/Icon'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import { REPORT } from '@/app/living/_ui/text/report'
import { EXPENSE_CATEGORY, FUND, INCOME_CATEGORY } from '@/app/living/_ui/text/messages'
import { runOperation } from '@/lib/living/api/operations'
import { regionalFor } from '@/lib/living/api/exports'
import { moneyCtx, num, pageParam, str, Pager, type Row } from '../_money/kit'
import { BarList, ColumnChart, LineChart } from './Charts'
import { buildDuesAgeing, DUE_BANDS, type DuesLine } from '@/lib/living/duesAgeing'
import s from '@/app/living/_ui/ui.module.scss'
import { systemLabel } from '@/lib/living/systemText'
import c from './reports.module.scss'
import { navTitle } from '@/app/living/_ui/nav'
import Choices from '@/app/living/_ui/Choices'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { ViewRow } from '@/app/living/_ui/Views'
import { readView } from '@/lib/living/api/finance'
import Download from './Download'
import { Figure, Figures, type FigureTone } from './Figure'
import RangeFields, { type MonthChoice, type Preset } from './RangeFields'
import type { IconName } from '@/app/living/_ui/Icon'

// Financial reports (Group C). Every figure is the database's: the statement and the period series come from biz_financial_report, the entries behind a figure
// from biz_financial_report_lines, spending by heading from biz_v_report_spending (package 7i; the page works without it) and water from
// biz_v_water_consumption_recovery; with package 7j, the entries behind a figure filtered by flat, block, heading and status (biz_report_entries), the record an entry came
// from (biz_report_source) and the approved budget against actual spending (biz_report_budget), all refused by the database to anyone but a manager. The page only lays figures out, sums view rows for the range, and keeps cash, billing, amounts owed, recognised income
// and spending, liabilities and entries that moved no money apart. Everything is chosen in the address, so any view can be linked to and reloaded.
export const dynamic = 'force-dynamic'
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- the statement is an opaque database result laid out as a table
const BASE = '/living/finance/reports'
const GRAN = ['monthly', 'quarterly', 'half_yearly', 'annual', 'financial_year', 'custom'] as const
const METRICS = ['billed', 'collections', 'expenditure', 'cash_receipts', 'cash_payments', 'advances_received', 'other_income'] as const
const VIEWS = ['overview', 'statement', 'details', 'dues', 'budget'] as const
const STATUSES = ['all', 'active', 'reversed'] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, CODE = /^[A-Z][A-Z0-9_]{1,40}$/
const EXPENSE_METRICS = ['expenditure', 'cash_payments'], INCOME_METRICS = ['other_income']
const DATE = /^\d{4}-\d{2}-\d{2}$/
const SIZE = 50
const has = <D extends object>(d: D, k: string): k is Extract<keyof D, string> => k in d

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, get, lang, supabase, apartment, t: tm, today } = await moneyCtx()
  const t = translator(REPORT, lang), tf = translator(FUND, lang), te = translator(EXPENSE_CATEGORY, lang), ti = translator(INCOME_CATEGORY, lang)
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'financialReports')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>

  // ── the range, from the address ──
  // the financial year of the apartment's own settings, as the report itself uses it (RV-13). Without settings there is no financial year, and the report says so; the form then starts at this year.
  const region = await getApartmentRegion(supabase, apartment.id, today)
  const fy = financialYear(today, region.fyStartMonth ?? 1, region.fyStartDay ?? 1), fyStart = fy.start
  const g = (GRAN as readonly string[]).includes(str(sp.g)) ? str(sp.g) : 'monthly'
  const from = DATE.test(str(sp.from)) ? str(sp.from) : fyStart, to = DATE.test(str(sp.to)) ? str(sp.to) : today
  const cmp = str(sp.cmp) !== '0'
  const view = str(sp.view) === 'source' ? 'source' : (VIEWS as readonly string[]).includes(str(sp.view)) ? str(sp.view) : 'overview'
  // filters (package 7j): only well-formed values reach the database, which refuses a flat or block of another apartment
  const flat = UUID.test(str(sp.flat)) ? str(sp.flat) : '', block = UUID.test(str(sp.block)) ? str(sp.block) : '', cat = CODE.test(str(sp.cat)) ? str(sp.cat) : ''
  const st = (STATUSES as readonly string[]).includes(str(sp.st)) ? str(sp.st) : 'all', txn = UUID.test(str(sp.txn)) ? str(sp.txn) : ''
  const fq: Record<string, string> = { ...(flat ? { flat } : {}), ...(block ? { block } : {}), ...(cat ? { cat } : {}), ...(st !== 'all' ? { st } : {}) }
  const metric = (METRICS as readonly string[]).includes(str(sp.metric)) ? str(sp.metric) : ''
  const page = pageParam(sp.page)
  const keep = (extra: Record<string, string> = {}) => `${BASE}?${new URLSearchParams({ g, from, to, cmp: cmp ? '1' : '0', view, ...extra }).toString()}`
  const regional = await regionalFor(supabase, apartment.id)
  const fmt = { locale: LOCALE[lang], currency: regional.currency }

  const rep = await runOperation(supabase, 'apartment', apartment.id, 'report/financial', { granularity: g, from, to, compare: cmp }, null)   // a stable (read-only) database function
  const periods: J[] = rep.ok ? ((rep.value as J).periods ?? []) : []
  const mon = (d: string, long = false) => new Date(d + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' })
  const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  const label = (p: J, mark = true) => {
    const f = String(p.from), e = String(p.to)
    const text = g === 'custom' ? `${day(f)} – ${day(e)}` : f.slice(0, 7) === e.slice(0, 7) ? mon(f) : `${mon(f)} – ${mon(e)}`
    return mark && p.partial ? `${text} ${t('toDate')}` : text
  }

  // the months the From and To lists offer: three financial years back up to this month; the first day of each month for From, its last day (today for this month) for To.
  // A value from the address that is not in the list (a financial year that starts on another day) is kept as its own choice, so the form sends what it showed.
  const monthStarts: MonthChoice[] = [], monthEnds: MonthChoice[] = []
  for (let d = new Date(`${fy.previous.slice(0, 7)}-01T00:00:00Z`), stop = `${today.slice(0, 7)}-01`, n = 0; n < 60; n++) {
    d.setUTCFullYear(d.getUTCFullYear() - (n === 0 ? 2 : 0))
    const start = d.toISOString().slice(0, 10); if (start > stop) break
    const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + 1); e.setUTCDate(0)
    const end = e.toISOString().slice(0, 10), current = start === stop
    monthStarts.push({ value: start, label: mon(start) }); monthEnds.push({ value: current ? today : end, label: mon(start) })   // short names (Dec 2026): the This month end is today, and the help says a period that has not ended is marked to date
    d.setUTCMonth(d.getUTCMonth() + 1)
  }
  // the choices of the Period field (owner review 10c): each is only a From and To pair from the values above (the month list, the financial year and today) and one of the
  // existing Show by values (monthly, quarterly); nothing new is worked out
  const at = (n: number) => monthStarts.length > n ? { from: monthStarts[monthStarts.length - 1 - n].value, to: monthEnds[monthEnds.length - 1 - n].value } : null
  const thisYear = { from: fyStart, to: today }, lastYear = { from: fy.previous, to: dayBefore(fyStart) }
  const presets: Preset[] = [
    { id: 'this_month', label: t('rThisMonth'), g: 'monthly', ...(at(0) ?? thisYear) },
    ...(at(1) ? [{ id: 'last_month', label: t('rLastMonth'), g: 'monthly', ...at(1)! }] : []),
    ...(at(5) ? [{ id: 'last_6', label: t('rLast6M'), g: 'monthly', from: at(5)!.from, to: today }] : []),
    { id: 'fy_this_m', label: t('rFyThisM'), g: 'monthly', ...thisYear },
    { id: 'fy_this_q', label: t('rFyThisQ'), g: 'quarterly', ...thisYear },
    { id: 'fy_last_m', label: t('rFyLastM'), g: 'monthly', ...lastYear },
    { id: 'fy_last_q', label: t('rFyLastQ'), g: 'quarterly', ...lastYear },
  ]
  if (!monthStarts.some((x) => x.value === from)) monthStarts.push({ value: from, label: day(from) })
  if (!monthEnds.some((x) => x.value === to)) monthEnds.push({ value: to, label: day(to) })
  monthStarts.sort((a, b) => b.value.localeCompare(a.value)); monthEnds.sort((a, b) => b.value.localeCompare(a.value))
  const tables = view !== 'overview'
  const dlBase = `/api/v1/living/finance/apartments/${apartment.id}/export/financial-report`
  const download = rep.ok ? <Download label={t('downloadLabel')} formats={['xlsx', 'csv', 'pdf'].map((f) => ({ id: f, label: t('download', { f: f === 'xlsx' ? 'Excel' : f.toUpperCase() }), href: `${dlBase}?${new URLSearchParams({ format: f, granularity: g, from, to }).toString()}` }))} /> : null

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'financialReports')} helpInHead help={<><p>{t('lead')}</p><p>{t('partialNote')}</p><p>{t('downloadNote')}</p></>} />
      <ViewRow actions={download}>
        <Choices fixed label={t('showAs')} active={tables ? 'tables' : 'charts'} options={[
          { id: 'charts', label: t('vCharts'), href: `${BASE}?${new URLSearchParams({ g, from, to, cmp: cmp ? '1' : '0', view: 'overview' }).toString()}` },
          { id: 'tables', label: t('vTables'), href: `${BASE}?${new URLSearchParams({ g, from, to, cmp: cmp ? '1' : '0', view: tables ? (view === 'source' ? 'details' : view) : 'statement' }).toString()}` },
        ]} />
      </ViewRow>
      <form className={c.filters} method="get" action={BASE} aria-label={t('rangeLabel')}>
        <input type="hidden" name="view" value={view} />
        {metric ? <input type="hidden" name="metric" value={metric} /> : null}
        <div className={c.filterRow}>
          <RangeFields g={g} from={from} to={to} cmp={cmp} presets={presets} starts={monthStarts} ends={monthEnds}
            labels={{ period: t('rPeriod'), custom: t('rCustom'), split: t('rSplit'), byMonth: t('rByMonth'), byQuarter: t('rByQuarter'), from: t('from'), to: t('to'), compare: t('compare'), show: t('show') }} />
        </div>
      </form>
      {tables ? <Choices label={t('viewsLabel')} active={view === 'source' ? 'details' : view} options={VIEWS.filter((v) => v !== 'overview').map((v) => ({ id: v, label: t(`v_${v}`), href: `${BASE}?${new URLSearchParams({ g, from, to, cmp: cmp ? '1' : '0', view: v }).toString()}` }))} /> : null}
      {!rep.ok ? <ErrorState title={t('failed')} hint={t('failedHint')} /> : view === 'overview' ? await Overview() : <div className={c.tables}>{view === 'statement' ? <>{Statement()}{await Recovery()}</> : view === 'dues' ? await Dues() : view === 'budget' ? await Budget() : view === 'source' ? await Source() : await Details()}</div>}
    </Kit>
  )

  // ── expense recovery (moved here from Money at a glance, owner design, 23 Dec): the three figures of biz_v_apartment_dashboard, as of today ──
  async function Recovery() {
    const dv = await readView(supabase, 'apartmentDashboard', apartment.id)
    const d = dv.ok ? ((dv.value as J[])[0] as J | undefined) : undefined
    if (!d) return null
    const rows: [string, unknown][] = [[t('recBilled'), d.recovery_billed], [t('recScheduled'), d.recovery_scheduled], [t('recUnscheduled'), d.recovery_unscheduled]]
    return <Card icon={['money', 'receipt']} title={t('recTitle')} line={t('recNote')}>
      <Table<[string, unknown]> plain caption={t('recTitle')} rows={rows} rowKey={(x) => x[0]} columns={[
        { key: 'i', label: t('colItem'), render: (x) => x[0] },
        { key: 'a', label: t('colAmount'), numeric: true, part: 'amount', render: (x) => <Money value={num(x[1])} /> },
      ]} />
    </Card>
  }

  // ── charts ──
  async function Overview() {
    const st = (p: J) => p.statement as J
    const sum = (f: (x: J) => unknown) => periods.reduce((a, p) => a + num(f(st(p))), 0)
    const last = periods[periods.length - 1]
    const change = (key: string) => {
      const ch = last?.change?.[key]; if (!ch || !last?.previous) return null
      const d = num(ch.change), prev = label(last.previous, false)
      return d === 0 ? t('sameAsPrevious', { label: prev }) : t('vsPrevious', { sign: d > 0 ? '+' : '−', amount: new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency, maximumFractionDigits: 0 }).format(Math.abs(d)), label: prev })
    }
    const one = periods.length === 1
    // the detail line: the period (one period) or the total for the range, and for the two closing figures the month they stand at; the change against the period before (Compare) on the second line
    const span = one ? label(periods[0], false) : periods.length > 1 ? t('rangeTotal') : null
    const atEnd = last ? t('atEndOf', { month: mon(String(last.to).slice(0, 10)) }) : null
    const tiles: [string, number, string | null, string | null, FigureTone, IconName][] = [
      [t('tBilled'), sum((x) => x.billing?.billed_total), span, one ? change('billed_total') : null, 'neutral', 'receipt'],
      [t('tCollected'), sum((x) => x.collections?.net), span, one ? change('collections_net') : null, 'held', 'check'],
      [t('tSpent'), sum((x) => x.expenditure?.operating), span, one ? change('expenditure_operating') : null, 'due', 'wallet'],
      [t('tOwedEnd'), num(last ? st(last).outstanding?.closing : 0), atEnd, change('outstanding_closing'), 'due', 'alert'],
      [t('tCashEnd'), num(last ? st(last).cash?.total_closing : 0), atEnd, change('cash_closing'), 'held', 'bank'],
    ]
    const twoLines = tiles.some((x) => x[3])   // when one tile has a change line every tile keeps the room for one, so the five are the same height on every screen
    const labels = periods.map((p) => label(p, false))
    // spending by heading for the range (package 7i); null when the view is not installed on this server
    const [spend, cats, water] = await Promise.all([get('reportSpending', {}, 'month'), get('expenseCategories'), get('waterRecovery', {}, 'month')])
    const catName = (code: unknown) => {
      if (code == null) return t('notFromExpense')
      const k = (cats ?? []).find((x) => x.code === code), key = String(code)
      return k && !k.system ? String(k.name ?? code) : has(EXPENSE_CATEGORY, key) ? te(key) : String(k?.name ?? code)
    }
    const inRange = (m: unknown) => { const d = String(m ?? '').slice(0, 10); return d >= from.slice(0, 7) + '-01' && d <= to }
    const byHead = new Map<string, { name: string; value: number; count: number }>()
    for (const r of (spend ?? []).filter((x) => x.kind === 'operating' && inRange(x.month))) {
      const k = String(r.category_code ?? ''), cur = byHead.get(k) ?? { name: catName(r.category_code), value: 0, count: 0 }
      cur.value += num(r.amount); cur.count += num(r.expenses); byHead.set(k, cur)
    }
    const heads = [...byHead.values()].filter((h) => h.value !== 0).sort((a, b) => b.value - a.value)
    const top = heads.filter((h) => h.value > 0).slice(0, 7), rest = heads.filter((h) => h.value > 0).slice(7)
    const barRows = rest.length ? [...top, { name: t('otherHeadings', { n: rest.length }), value: rest.reduce((a, h) => a + h.value, 0), count: rest.reduce((a, h) => a + h.count, 0) }] : top
    const waterRows = (water ?? []).filter((w) => inRange(w.month))
    return <>
      <Figures five label={t('rangeLabel')}>{tiles.map(([l, v, d, d2, tone, icon]) => <Figure key={l} icon={icon} tone={tone} label={l} value={v} line={d ?? undefined} line2={d2 ?? (twoLines ? '\u00a0' : undefined)} />)}</Figures>
      {periods.length === 0 ? <EmptyState title={t('nothing')} /> : <div className={c.grid2}>
        <ColumnChart icon={['billing', 'chart']} title={g === 'monthly' ? t('cBilledMonthly') : t('cBilledCollected')} note={t('cBilledCollectedNote')} labels={labels} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colPeriod')}
          series={[{ name: t('tBilled'), values: periods.map((p) => num(st(p).billing?.billed_total)) }, { name: t('tCollected'), values: periods.map((p) => num(st(p).collections?.net)) }]} />
        {/* bank and cash in held green, owed by the apartment in red dashed, owed by flats in Peacock dotted (owner decision, 23 Dec: all three lines kept) */}
        <LineChart icon={['money', 'bank']} title={g === 'monthly' ? t('cHeldMonthly') : t('cPosition')} note={t('cPositionNote')} labels={labels} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colPeriod')}
          colors={['var(--nx-money-have)', 'var(--nx-money-due)', 'var(--nx-chart-2)']}
          series={[{ name: t('sBank'), values: periods.map((p) => num(st(p).cash?.total_closing)) },
            { name: t('sOwedByApartment'), values: periods.map((p) => num(st(p).liabilities?.vendors?.closing) + num(st(p).liabilities?.reimbursements_payable?.closing)) },
            { name: t('sOwedByFlats'), values: periods.map((p) => num(st(p).outstanding?.closing)) }]} />
        {spend === null ? <Notice title={t('cSpending')}>{t('cSpendingMissing')}</Notice> : barRows.length === 0 ? <figure className={c.figure}><figcaption><strong>{t('cSpending')}</strong></figcaption><EmptyState title={t('nothing')} /></figure> : <div>
          <BarList icon={['money', 'wallet']} title={t('cSpending')} note={t('cSpendingNote')} rows={barRows} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('colHeading')} valueLabel={t('colAmount')} countLabel={t('colExpenses')} />
          {heads.some((h) => h.value < 0) ? <p className={s.sub}>{t('netNegative')}</p> : null}
        </div>}
        {water === null ? null : waterRows.length === 0 ? <figure className={c.figure}><figcaption><strong>{t('cWater')}</strong></figcaption><EmptyState title={t('noWater')} /></figure> :
          <ColumnChart icon={['water', 'drop']} title={t('cWater')} note={t('cWaterNote')} labels={waterRows.map((w) => mon(String(w.month).slice(0, 10)))} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colMonth')}
            series={[{ name: t('sWaterBilled'), values: waterRows.map((w) => num(w.recoverable)) }, { name: t('sWaterCost'), values: waterRows.map((w) => num(w.total_cost)) }]} />}
      </div>}
    </>
  }

  // ── the statement: one column per period, sections kept apart ──
  function Statement() {
    if (periods.length === 0) return <EmptyState title={t('nothing')} />
    const withPrev = cmp && periods.length === 1 && periods[0].previous
    const cols: { head: string; st: J }[] = periods.map((p) => ({ head: label(p), st: p.statement }))
    if (withPrev) cols.push({ head: t('colPrevious', { label: label(periods[0].previous, false) }), st: periods[0].previous.statement })
    type Line = { label: string; get: (x: J) => unknown; nonCash?: boolean; drill?: string; strong?: boolean }
    const incomeCats = [...new Set(cols.flatMap((x) => Object.keys(x.st?.income?.other?.by_category ?? {})))]
    const fundCodes = [...new Set(cols.flatMap((x) => Object.keys(x.st?.funds ?? {})))]
    const fundName = (code: string) => has(FUND, code) ? tf(code) : code
    const groups: { title: string; note?: string; lines: Line[] }[] = [
      { title: t('secCash'), note: t('secCashNote'), lines: [
        { label: t('bankOpen'), get: (x) => x.cash?.bank?.opening }, { label: t('bankIn'), get: (x) => x.cash?.bank?.receipts, drill: 'cash_receipts' }, { label: t('bankOut'), get: (x) => x.cash?.bank?.payments, drill: 'cash_payments' }, { label: t('bankClose'), get: (x) => x.cash?.bank?.closing, strong: true },
        { label: t('cashOpen'), get: (x) => x.cash?.cash_in_hand?.opening }, { label: t('cashIn'), get: (x) => x.cash?.cash_in_hand?.receipts }, { label: t('cashOut'), get: (x) => x.cash?.cash_in_hand?.payments }, { label: t('cashClose'), get: (x) => x.cash?.cash_in_hand?.closing, strong: true },
        { label: t('totalClose'), get: (x) => x.cash?.total_closing, strong: true }] },
      { title: t('secBilled'), note: t('secBilledNote'), lines: [
        { label: t('billMaint'), get: (x) => x.billing?.maintenance }, { label: t('billWater'), get: (x) => x.billing?.water }, { label: t('billRecovery'), get: (x) => x.billing?.recovery }, { label: t('billReversed'), get: (x) => x.billing?.reversed, nonCash: true },
        { label: t('billTotal'), get: (x) => x.billing?.billed_total, strong: true, drill: 'billed' }] },
      { title: t('secCollected'), lines: [{ label: t('colReceived'), get: (x) => x.collections?.received }, { label: t('colReversed'), get: (x) => x.collections?.reversed }, { label: t('colNet'), get: (x) => x.collections?.net, strong: true, drill: 'collections' }] },
      { title: t('secOwed'), note: t('secOwedNote'), lines: [
        { label: t('owedOpen'), get: (x) => x.outstanding?.opening }, { label: t('owedBilled'), get: (x) => num(x.billing?.maintenance) + num(x.billing?.water) + num(x.billing?.recovery), nonCash: true },
        { label: t('owedOpening'), get: (x) => x.outstanding?.movement?.opening_balances_entered, nonCash: true }, { label: t('owedPayRev'), get: (x) => x.outstanding?.movement?.payments_reversed },
        { label: t('owedOtherUp'), get: (x) => x.outstanding?.movement?.other_debits, nonCash: true }, { label: t('owedPaid'), get: (x) => x.outstanding?.movement?.payments_applied },
        { label: t('owedAdvance'), get: (x) => x.outstanding?.movement?.advance_applied, nonCash: true }, { label: t('owedReimb'), get: (x) => x.outstanding?.movement?.reimbursement_applied, nonCash: true },
        { label: t('owedBillRev'), get: (x) => x.outstanding?.movement?.billing_reversed, nonCash: true }, { label: t('owedOtherDown'), get: (x) => x.outstanding?.movement?.other_credits, nonCash: true },
        { label: t('owedClose'), get: (x) => x.outstanding?.closing, strong: true }] },
      { title: t('secIncome'), note: t('secIncomeNote'), lines: [
        { label: t('incTotal'), get: (x) => x.income?.recognised, strong: true }, { label: t('incOther'), get: (x) => x.income?.other?.total, drill: 'other_income' },
        ...incomeCats.map((k) => ({ label: has(INCOME_CATEGORY, k) ? ti(k) : k, get: (x: J) => x.income?.other?.by_category?.[k] ?? 0 }))] },
      { title: t('secSpent'), note: t('secSpentNote'), lines: [{ label: t('spOperating'), get: (x) => x.expenditure?.operating, strong: true, drill: 'expenditure' }, { label: t('spCapital'), get: (x) => x.expenditure?.capital }, { label: t('spPaid'), get: (x) => x.expenditure?.paid_in_cash }] },
      { title: t('secLiab'), lines: [{ label: t('liVendOpen'), get: (x) => x.liabilities?.vendors?.opening }, { label: t('liVendClose'), get: (x) => x.liabilities?.vendors?.closing, strong: true }, { label: t('liReimbOpen'), get: (x) => x.liabilities?.reimbursements_payable?.opening }, { label: t('liReimbClose'), get: (x) => x.liabilities?.reimbursements_payable?.closing, strong: true }] },
      { title: t('secAdv'), lines: [{ label: t('advOpen'), get: (x) => x.advances?.opening }, { label: t('advIn'), get: (x) => x.advances?.received, drill: 'advances_received' }, { label: t('advUsed'), get: (x) => x.advances?.used, nonCash: true }, { label: t('advMoved'), get: (x) => x.advances?.moved_between_flats, nonCash: true }, { label: t('advClose'), get: (x) => x.advances?.closing, strong: true }] },
      { title: t('secFunds'), lines: fundCodes.flatMap((f) => [{ label: t('fundOpen', { fund: fundName(f) }), get: (x: J) => x.funds?.[f]?.opening }, { label: t('fundClose', { fund: fundName(f) }), get: (x: J) => x.funds?.[f]?.closing, strong: true }]) },
    ]
    const cell = (v: unknown, strong?: boolean): ReactNode => strong ? <strong><Money value={num(v)} /></strong> : <Money value={num(v)} />
    return (
      <Card><div className={c.scroll} tabIndex={0} role="region" aria-label={t('v_statement')}>
        <table className={`${s.table} ${c.statement}`}>
          <caption className={s.sr}>{t('v_statement')}</caption>
          <thead><tr><th scope="col">{t('colFigure')}</th>{cols.map((x, i) => <th key={i} scope="col" className={s.num}>{x.head}</th>)}{withPrev ? <th scope="col" className={s.num}>{t('colChange')}</th> : null}</tr></thead>
          {groups.filter((gr) => gr.lines.length).map((gr) => (
            <tbody key={gr.title}>
              <tr><th scope="rowgroup" colSpan={cols.length + (withPrev ? 2 : 1)}>{gr.title}{gr.note ? <span className={c.note}>{gr.note}</span> : null}</th></tr>
              {gr.lines.map((ln) => <tr key={ln.label}>
                <th scope="row" style={{ fontWeight: ln.strong ? 600 : 400 }}>{ln.label}{ln.nonCash ? <span className={c.tag}>{t('nonCash')}</span> : null}{ln.drill ? <> · <Link href={keep({ view: 'details', metric: ln.drill })}>{t('details')}</Link></> : null}</th>
                {cols.map((x, i) => <td key={i} className={s.num}>{cell(ln.get(x.st ?? {}), ln.strong)}</td>)}
                {withPrev ? <td className={s.num}>{(() => { const d = num(ln.get(cols[0].st ?? {})) - num(ln.get(cols[1].st ?? {})); return d === 0 ? '—' : <>{d > 0 ? '+' : '−'}<Money value={Math.abs(d)} /></> })()}</td> : null}
              </tr>)}
            </tbody>
          ))}
        </table>
      </div></Card>
    )
  }

  // ── the entries behind one figure, a page at a time ──
  // ── dues by age, as of today ──
  // Built by buildDuesAgeing from biz_v_bill_dues and biz_v_flat_money_summary (see that module). When the age bands, late charges and other amounts
  // do not add up to the ledger total, the page says so instead of showing a split that cannot be relied on.
  async function Dues() {
    const [dues, summary] = await Promise.all([get('billDues'), get('flatMoneySummary')])
    if (dues === null || summary === null) return <Card title={t('duesTitle')}><Notice>{t('duesUnavailable')}</Notice></Card>
    const { lines, all, difference: off } = buildDuesAgeing(dues, summary, t('dAllFlats'))
    type Line = DuesLine
    const BANDS = DUE_BANDS
    const rupees = (v: number) => v / 100
    const head = <><p className={s.sub}>{t('duesLead')}</p><p className={s.sub}>{t('duesAsOf', { date: day(today) })}</p></>
    if (lines.length === 0) return <Card title={t('duesTitle')}>{head}<EmptyState title={t('duesNone')} /></Card>
    const money = (v: number, strong?: boolean) => strong ? <strong><Money value={rupees(v)} /></strong> : <Money value={rupees(v)} />
    return <Card title={t('duesTitle')}>
      {head}
      {off === 0 ? <Notice tone="neutral">{t('duesCheckOk')}</Notice>
        : <Notice tone="warn">{t('duesCheckBad', { amount: new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency }).format(rupees(off)) })}</Notice>}
      <div className={c.grid2}>
        <BarList bare title={t('duesChart')} note={t('duesChartNote')} rows={BANDS.map((b) => ({ name: t(`b_${b}`), value: rupees(all.bands[b]) }))} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('duesChart')} valueLabel={t('colAmount')} />
      </div>
      <Table<Line> plain caption={t('duesTitle')} rows={[...lines, all]} rowKey={(l) => l.id} empty={<EmptyState title={t('duesNone')} />} columns={[
        { key: 'f', label: t('colFlat'), render: (l) => l.id === 'all' ? <strong>{l.flat}</strong> : l.flat },
        ...BANDS.map((b) => ({ key: b, label: t(`b_${b}`), numeric: true, render: (l: Line) => money(l.bands[b], l.id === 'all') })),
        { key: 'late', label: t('dLate'), numeric: true, render: (l) => money(l.late, l.id === 'all') },
        { key: 'other', label: t('dOther'), numeric: true, render: (l) => money(l.other, l.id === 'all') },
        { key: 'total', label: t('dTotal'), numeric: true, part: 'amount', render: (l) => money(l.total, true) },
        { key: 'un', label: t('dUnapplied'), numeric: true, render: (l) => money(l.unapplied, l.id === 'all') },
        { key: 'adv', label: t('dAdvance'), numeric: true, render: (l) => money(l.advance, l.id === 'all') },
      ]} />
      <p className={s.sub}>{t('dOtherNote')}</p>
    </Card>
  }

  // ── the entries behind one figure, filtered (package 7j), a page at a time ──
  // biz_report_entries returns the filtered lines and their totals by month, heading and flat, so the chart, the totals, the table and the download agree.
  // On a database without package 7j the page falls back to biz_financial_report_lines, unfiltered, and says so.
  async function Details() {
    // one filter row (owner review of 10a, 23 Dec): Figure, then Flat, Block, Heading and Status where they apply, each a dropdown that applies when changed
    const picker = <PickField label={t('metric')} value={metric} wide options={[...(metric ? [] : [{ id: '', label: t('pickFigure') }]), ...METRICS.map((m) => ({ id: m, label: t(`m_${m}`), href: keep({ view: 'details', metric: m, ...fq }) }))]} />
    if (!metric) return <Card title={t('v_details')}><div className={c.filterRow}>{picker}</div></Card>
    const r = await runOperation(supabase, 'apartment', apartment.id, 'report/entries', { metric, from, to, flatId: flat || undefined, blockId: block || undefined, category: cat || undefined, status: st, limit: SIZE, offset: page * SIZE }, null)
    // a refusal (a flat or block of another apartment, a bad filter, not a manager) is shown as such; only a database without package 7j falls back to the unfiltered lines
    if (!r.ok && r.error.reason !== 'database_error') return <Card title={t('v_details')}><div className={c.filterRow}>{picker}</div><ErrorState title={t('failed')} hint={t('failedHint')} /><p><Link className={c.clear} href={keep({ view: 'details', metric })}>{t('fClear')}</Link></p></Card>
    const filtered = r.ok
    const r0 = r.ok ? r : await runOperation(supabase, 'apartment', apartment.id, 'report/lines', { metric, from, to, limit: SIZE, offset: page * SIZE }, null)
    if (!r0.ok) return <Card title={t('v_details')}><div className={c.filterRow}>{picker}</div><ErrorState title={t('failed')} hint={t('failedHint')} /></Card>
    const d = r0.value as J, rows = (d.lines ?? []) as Row[], total = num(d.total_lines)
    const kindText = (k: unknown) => { const key = `k_${String(k ?? '')}`; return has(REPORT, key) ? t(key) : String(k ?? '') }
    const catKind = EXPENSE_METRICS.includes(metric) ? 'expense' : INCOME_METRICS.includes(metric) ? 'income' : null
    const [dir, cats] = await Promise.all([get('flatDirectory', {}, 'flat_no'), catKind === 'expense' ? get('expenseCategories') : catKind === 'income' ? get('incomeCategories') : Promise.resolve(null)])
    const catName = (code: unknown) => {
      if (code == null || code === '') return t('noHeading')
      const k = (cats ?? []).find((x) => x.code === code), key = String(code)
      if (catKind === 'income') return has(INCOME_CATEGORY, key) && (!k || k.standard) ? ti(key) : String(k?.name ?? code)
      return k && !k.system ? String(k.name ?? code) : has(EXPENSE_CATEGORY, key) ? te(key) : String(k?.name ?? code)
    }
    const flats = (dir ?? []).map((x) => ({ id: String(x.flat_id), no: String(x.flat_no ?? ''), block: x.block_id ? String(x.block_id) : '', blockCode: String(x.block_code ?? '') }))
    const blocks = [...new Map(flats.filter((x) => x.block).map((x) => [x.block, x.blockCode])).entries()].sort((a, b) => a[1].localeCompare(b[1]))
    // a filter's address keeps the others; a chip's address drops its own filter
    const without = (k: string) => Object.fromEntries(Object.entries(fq).filter(([x]) => x !== k))
    const go = (k: string, v: string) => keep({ view: 'details', metric, ...without(k), ...(v && v !== 'all' ? { [k]: v } : {}) })
    const chips: [string, string][] = [
      ...(flat ? [['flat', `${t('fFlat')} ${flats.find((x) => x.id === flat)?.no ?? ''}`] as [string, string]] : []),
      ...(block ? [['block', `${t('fBlock')} ${blocks.find((x) => x[0] === block)?.[1] ?? ''}`] as [string, string]] : []),
      ...(cat ? [['cat', `${t('fCategory')}: ${catName(cat)}`] as [string, string]] : []),
      ...(st !== 'all' ? [['st', t(`st_${st}` as keyof typeof REPORT)] as [string, string]] : []),
    ]
    const filters = filtered ? <>
      <div className={c.filterRow} role="group" aria-label={t('filtersLabel')}>
        {picker}
        <PickField label={t('fFlat')} value={flat} options={[{ id: '', label: t('fAny'), href: go('flat', '') }, ...flats.map((x) => ({ id: x.id, label: x.no, href: go('flat', x.id) }))]} />
        {blocks.length ? <PickField label={t('fBlock')} value={block} options={[{ id: '', label: t('fAny'), href: go('block', '') }, ...blocks.map(([id, code]) => ({ id, label: code, href: go('block', id) }))]} /> : null}
        {catKind ? <PickField label={t('fCategory')} value={cat} wide options={[{ id: '', label: t('fAny'), href: go('cat', '') }, ...(cats ?? []).map((x) => ({ id: String(x.code), label: catName(x.code), href: go('cat', String(x.code)) }))]} /> : null}
        <PickField label={t('fStatus')} value={st} options={STATUSES.map((v) => ({ id: v, label: t(`st_${v}`), href: go('st', v) }))} />
        {chips.length ? <Link className={c.clear} href={keep({ view: 'details', metric })}>{t('fClear')}</Link> : null}
      </div>
      {chips.length ? <ul className={c.chips} aria-label={t('activeFilters')}>{chips.map(([k, what]) => <li key={k}>
        <Link href={go(k, '')} className={c.chip} aria-label={t('removeFilter', { what })}>{what}<Icon name="close" size={14} /></Link></li>)}</ul> : null}
    </> : <><div className={c.filterRow}>{picker}</div><Notice tone="warn">{t('filtersUnavailable')}</Notice></>
    const money = (v: number) => new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency }).format(v)
    const byCat = ((d.by_category ?? []) as J[]).filter((x) => num(x.amount) !== 0), byFlat = ((d.by_flat ?? []) as J[]).filter((x) => num(x.amount) !== 0)
    const chart = !filtered || total === 0 ? null : catKind && byCat.length > 1
      ? <BarList bare title={t('cByCategory')} rows={byCat.map((x) => ({ name: catName(x.category), value: num(x.amount), count: num(x.lines) }))} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('colHeading')} valueLabel={t('colAmount')} countLabel={t('details')} />
      : !catKind && byFlat.length > 1 ? <BarList bare title={t('cByFlat')} rows={byFlat.map((x) => ({ name: x.flat_no ? `${x.flat_no}${x.block ? ` · ${x.block}` : ''}` : t('noFlatRow'), value: num(x.amount) }))} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('colFlat')} valueLabel={t('colAmount')} /> : null
    const dl = new URLSearchParams({ metric, from, to, ...(flat ? { flat } : {}), ...(block ? { block } : {}), ...(cat ? { category: cat } : {}), status: st })
    return <Card title={t('detailsFor', { what: t(`m_${metric}` as keyof typeof REPORT) })}>
      {filters}
      {filtered && (flat || block) && metric === 'expenditure' ? <Notice tone="neutral">{t('filterNoFlat')}</Notice> : null}
      <p className={s.sub}>{t('detailsSummary', { n: total, amount: money(num(d.total_amount)), from: day(from), to: day(to) })}</p>
      {chart ? <div className={c.half}>{chart}</div> : null}
      <Table<Row> plain caption={t(`m_${metric}` as keyof typeof REPORT)} rows={rows} rowKey={(x) => `${x.txn_id}-${x.account}-${x.side}-${x.amount}`} empty={<EmptyState title={t('nothing')} />} columns={[
        { key: 'd', label: t('colDate'), render: (x) => day(String(x.date).slice(0, 10)) },
        { key: 'k', label: t('colWhat'), render: (x) => <>{kindText(x.kind)}{x.is_reversal ? <span className={c.tag}>{t('tagCancellation')}</span> : x.reversed ? <span className={c.tag}>{t('tagCancelled')}</span> : null}</> },
        { key: 'e', label: t('colDescription'), render: (x) => <span style={{ overflowWrap: 'anywhere' }}>{systemLabel(String(x.description ?? ''), lang)}</span> },
        { key: 'f', label: t('colFlat'), render: (x) => String(x.flat_no ?? '—') },
        ...(filtered && catKind ? [{ key: 'h', label: t('colHeading'), render: (x: Row) => catName(x.category) }] : []),
        { key: 'a', label: t('colAmount'), numeric: true, part: 'amount' as const, render: (x: Row) => <Money value={num(x.amount)} /> },
        ...(filtered ? [{ key: 'r', label: t('colRecord'), render: (x: Row) => <Link href={keep({ view: 'source', metric, txn: String(x.txn_id), ...fq, ...(page ? { page: String(page) } : {}) })}>{t('openRecord')}</Link> }] : []),
      ]} />
      <Pager base={BASE} params={{ g, from, to, cmp: cmp ? '1' : '0', view: 'details', metric, ...fq }} page={page} more={(page + 1) * SIZE < total} t={tm} />
      {filtered ? <p className={s.actions}>{['xlsx', 'csv', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/report-entries?format=${f}&${dl.toString()}`}>{t('download', { f: f.toUpperCase() })}</a>)}</p> : null}
    </Card>
  }

  // ── where one ledger entry came from (package 7j): only authoritative links; when there is no record, the reason is shown ──
  async function Source() {
    const back = <p><Link href={keep({ view: 'details', ...(metric ? { metric } : {}), ...fq, ...(page ? { page: String(page) } : {}) })}>{t('srcBack')}</Link></p>
    const r = txn ? await runOperation(supabase, 'apartment', apartment.id, 'report/source', { txnId: txn }, null) : null
    if (!r || !r.ok) return <Card title={t('srcTitle')}>{back}<ErrorState title={t('srcFailed')} hint={t('failedHint')} /></Card>
    const d = r.value as J, tx = d.txn as J, src = d.source as J, rec = (src.record ?? null) as J | null
    const kindText = (k: unknown) => { const key = `k_${String(k ?? '')}`; return has(REPORT, key) ? t(key) : String(k ?? '') }
    const cats = await get(src.kind === 'money_entry' ? 'incomeCategories' : 'expenseCategories')
    const catName = (code: unknown) => { const k = (cats ?? []).find((x) => x.code === code), key = String(code ?? ''); return has(EXPENSE_CATEGORY, key) && (!k || k.system || k.standard) ? te(key) : has(INCOME_CATEGORY, key) && (!k || k.standard) ? ti(key) : String(k?.name ?? code ?? '') }
    const MONEY_KEYS = ['amount', 'principal', 'billed', 'unallocated', 'proposed_amount', 'total']
    const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(T|$)/.test(v)
    const plain = (v: unknown) => String(v).replace(/_/g, ' ')
    const value = (k: string, v: unknown): ReactNode => v == null || v === '' ? '—' : MONEY_KEYS.includes(k) ? <Money value={num(v)} /> : k === 'category' ? catName(v) : k === 'month' || k === 'cycle_month' || k === 'original_month' ? mon(String(v).slice(0, 10), true)
      : isDate(v) ? day(String(v).slice(0, 10)) : typeof v === 'boolean' ? (v ? '✓' : '✗') : plain(v)
    const fieldLabel = (k: string) => { const key = `rf_${k}`; return has(REPORT, key) ? t(key) : plain(k).replace(/^./, (x) => x.toUpperCase()) }
    const skip = (k: string, v: unknown) => k === 'id' || k.endsWith('_id') || k.endsWith('_txn_id') || (v !== null && typeof v === 'object')
    // a fixed reading order (the database returns keys in its own storage order): what, how much, when, who, then the rest
    const ORDER = ['label', 'kind', 'category', 'description', 'vendor', 'amount', 'proposed_amount', 'principal', 'billed', 'bills', 'date', 'expense_date', 'recognition_date', 'paid_date', 'month', 'original_month', 'cycle_month', 'flat', 'from_flat', 'to_flat', 'payer_flat', 'paid_by_flat', 'payer_name', 'method', 'reference', 'status', 'fund', 'funding', 'reason', 'reversal_reason', 'void_reason']
    const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? ORDER.length : i }
    const fields = rec ? Object.entries(rec).filter(([k, v]) => !skip(k, v) && v != null && v !== '').sort((a, b) => rank(a[0]) - rank(b[0])) : []
    const allocations = (rec?.allocations ?? []) as J[]
    const nested = rec ? (['payment', 'deposit'] as const).filter((k) => rec[k]).map((k) => [k, rec[k] as J] as const) : []
    const docs = (src.documents ?? []) as J[], appr = (src.approvals ?? []) as J[], related = (src.related ?? []) as J[], bank = (d.bank ?? []) as J[]
    const sk = `sk_${String(src.kind ?? '')}`
    const link = (id: unknown, text: string) => <Link href={keep({ view: 'source', ...(metric ? { metric } : {}), txn: String(id), ...fq })}>{text}</Link>
    return <Card title={t('srcTitle')}>
      {back}
      <div className={c.srcTop}>
        <p><strong>{kindText(tx.kind)}</strong> · {day(String(tx.date).slice(0, 10))}</p>
        {tx.description ? <p style={{ overflowWrap: 'anywhere' }}>{systemLabel(String(tx.description), lang)}</p> : null}
        <p className={s.sub}>{t('srcPosted', { date: day(dayInZone(new Date(String(tx.posted_at ?? `${String(tx.date).slice(0, 10)}T12:00:00Z`)), region.zone ?? 'UTC')), who: tx.posted_by ? t('srcBy', { name: String(tx.posted_by) }) : '' })}</p>
        {d.reverses ? <p>{t('srcReverses')}: {link((d.reverses as J).txn_id, `${kindText((d.reverses as J).kind)} · ${day(String((d.reverses as J).date).slice(0, 10))}`)}{tx.reversal_reason ? ` — ${String(tx.reversal_reason)}` : ''}</p> : null}
        {((d.reversed_by ?? []) as J[]).map((z) => <p key={String(z.txn_id)}>{t('srcReversedBy')}: {link(z.txn_id, day(String(z.date).slice(0, 10)))}{z.reason ? ` — ${String(z.reason)}` : ''}</p>)}
      </div>
      <Table<J> plain caption={t('srcLines')} rows={(d.entries ?? []) as J[]} rowKey={(x) => `${x.account}-${x.side}-${x.amount}-${x.flat ?? ''}-${x.memo ?? ''}`} columns={[
        { key: 'a', label: t('colAccount'), render: (x) => String(x.account_name ?? x.account) },
        { key: 'f', label: t('colFlat'), render: (x) => String(x.flat ?? '—') },
        { key: 'dr', label: t('colDebit'), numeric: true, render: (x) => x.side === 'debit' ? <Money value={num(x.amount)} /> : '' },
        { key: 'cr', label: t('colCredit'), numeric: true, render: (x) => x.side === 'credit' ? <Money value={num(x.amount)} /> : '' },
      ]} />
      <h3 className={c.srcHead}>{src.available ? t('srcRecord', { kind: has(REPORT, sk) ? t(sk) : String(src.kind) }) : t('srcRecord', { kind: '—' })}</h3>
      {!src.available ? <Notice tone="neutral">{t(`src_${String(src.reason ?? 'not_linked')}` as keyof typeof REPORT)}</Notice> : <>
        <dl className={c.facts}>{fields.map(([k, v]) => <div key={k}><dt>{fieldLabel(k)}</dt><dd style={{ overflowWrap: 'anywhere' }}>{value(k, v)}</dd></div>)}
          {nested.map(([k, o]) => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([kk, v]) => <div key={k + kk}><dt>{fieldLabel(kk)}</dt><dd>{value(kk, v)}</dd></div>))}</dl>
        {allocations.length ? <><h4 className={c.srcSub}>{t('rf_allocations')}</h4><ul>{allocations.map((a, i) => <li key={i}>{mon(String(a.month).slice(0, 10), true)}: <Money value={num(a.amount)} /></li>)}</ul></> : null}
        <h4 className={c.srcSub}>{t('srcDocs')}</h4>
        {docs.length === 0 ? <p className={s.sub}>{t('srcDocsNone')}</p> : <><ul>{docs.map((x) => <li key={String(x.id)}>{String(x.mime_type ?? '')} · {Math.max(1, Math.round(num(x.bytes) / 1024))} KB · {day(dayInZone(new Date(String(x.added_at)), region.zone ?? 'UTC'))}{x.added_by ? ` · ${String(x.added_by)}` : ''}{x.removed_at ? ` · ${t('srcDocRemoved', { reason: String(x.removed_reason ?? '') })}` : ''}</li>)}</ul><p className={s.sub}>{t('srcDocsNote')}</p></>}
        <h4 className={c.srcSub}>{t('srcApprovals')}</h4>
        {appr.length === 0 ? <p className={s.sub}>{t('srcNoApprovals')}</p> : <ul>{appr.map((x, i) => <li key={i}>{day(String(x.at).slice(0, 10))} · {plain(x.action ?? '')}{x.approved === false ? ' ✗' : x.approved === true ? ' ✓' : ''}{x.by ? ` · ${String(x.by)}` : ''}{x.note ? ` — ${String(x.note)}` : ''}</li>)}</ul>}
        {related.length ? <><h4 className={c.srcSub}>{t('srcRelated')}</h4><ul>{related.map((x, i) => <li key={i}>{link(x.txn_id, `${plain(x.label)}${x.date ? ` · ${day(String(x.date).slice(0, 10))}` : ''}`)}{x.amount != null ? <> · <Money value={num(x.amount)} /></> : null}</li>)}</ul></> : null}
      </>}
      <h3 className={c.srcHead}>{t('srcBank')}</h3>
      {bank.length === 0 ? <p className={s.sub}>{t('srcNoBank')}</p> : <ul>{bank.map((x, i) => <li key={i}>{day(String(x.date).slice(0, 10))} · {plain(x.direction)} · <Money value={num(x.amount)} />{x.reference ? ` · ${String(x.reference)}` : ''}{x.description ? ` · ${systemLabel(String(x.description), lang)}` : ''}</li>)}</ul>}
    </Card>
  }

  // ── the approved budget against actual spending (package 7j): whole months; no approved budget is never shown as zero ──
  async function Budget() {
    const r = await runOperation(supabase, 'apartment', apartment.id, 'report/budget', { from, to }, null)
    if (!r.ok) return <Card title={t('v_budget')}><Notice>{t('bFailed')}</Notice></Card>
    const b = r.value as J, ov = b.overall as J, cats = await get('expenseCategories')
    const catName = (code: unknown) => {
      if (code == null) return t('notFromExpense')
      const k = (cats ?? []).find((x) => x.code === code), key = String(code)
      return k && !k.system ? String(k.name ?? code) : has(EXPENSE_CATEGORY, key) ? te(key) : String(k?.name ?? code)
    }
    const money = (v: number) => new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency }).format(v)
    const plain = (v: unknown) => String(v ?? '').replace(/_/g, ' ')
    const pct = (v: unknown) => v == null ? '—' : `${new Intl.NumberFormat(fmt.locale, { maximumFractionDigits: 1 }).format(num(v))}%`
    const fyThis = fyStart, fyEnd = dayBefore(fy.next), lastStart = fy.previous, lastEnd = dayBefore(fyStart)
    const quick = <p className={s.actions}>{[[t('fyThis'), fyThis, fyEnd], [t('fyLast'), lastStart, lastEnd]].map(([l, f, e]) => <Link key={l} className={s.btnQuiet} href={`${BASE}?${new URLSearchParams({ g: 'financial_year', from: f, to: e, cmp: cmp ? '1' : '0', view: 'budget' }).toString()}`}>{l}</Link>)}</p>
    const months = (b.by_month ?? []) as J[], heads = (b.categories ?? []) as J[], drafts = (b.drafts ?? []) as J[]
    const has_ = !!b.has_approved_budget, covered = num(b.months_covered), all = num(b.months)
    const over = num(ov.over_budget)
    const tiles: [string, ReactNode][] = [
      [t('tBudget'), has_ ? <Money value={num(ov.budget)} /> : t('bNone')],
      [t('tActual'), <Money key="a" value={num(ov.actual_budgeted)} />],
      [over > 0 ? t('tOver') : t('tRemaining'), has_ ? <Money value={over > 0 ? over : num(ov.remaining)} /> : '—'],
      [t('tUsed'), pct(ov.utilisation)],
    ]
    const missing = t('bNone')
    return <Card title={t('v_budget')}>
      <p className={s.sub}>{t('bLead')}</p>
      {quick}
      <p className={s.sub}>{t('bMonths', { from: mon(String(b.from).slice(0, 10), true), to: mon(String(b.to).slice(0, 10), true) })}</p>
      {!has_ ? <Notice tone="neutral" title={t('bNone')}>{t('bNoneHint')}</Notice> : covered < all ? <Notice tone="neutral">{t('bPartCovered', { n: covered, m: all })}</Notice> : null}
      {drafts.length ? <Notice tone="neutral" title={t('bDrafts', { n: drafts.length })}><ul>{drafts.map((x) => <li key={String(x.request_id)}>{t('bDraftLine', { month: mon(String(x.start_month).slice(0, 10), true), months: num(x.months), amount: money(num(x.total)), status: plain(x.status) })}</li>)}</ul></Notice> : null}
      <div className={c.tiles}>{tiles.map(([l, v]) => <div key={l} className={c.tile}><span>{l}</span><strong>{v}</strong></div>)}</div>
      {months.length && has_ ? <div className={c.grid2}>
        <ColumnChart bare title={t('bChart')} note={t('bChartNote')} labels={months.map((m) => mon(String(m.month).slice(0, 10)))} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colMonth')} missing={missing}
          series={[{ name: t('colBudget'), values: months.map((m) => m.covered ? num(m.budget) : null) }, { name: t('colActual'), values: months.map((m) => m.covered ? num(m.actual_budgeted) : null) }]} />
      </div> : null}
      <h3 className={c.srcHead}>{t('bByHeading')}</h3>
      <Table<J> plain caption={t('bByHeading')} rows={heads} rowKey={(x) => String(x.category ?? '-')} empty={<EmptyState title={t('nothing')} />} columns={[
        { key: 'h', label: t('colHeading'), render: (x) => <>{catName(x.category)}{x.budgeted ? null : <span className={c.tag}>{t('notBudgeted')}</span>}</> },
        { key: 'b', label: t('colBudget'), numeric: true, render: (x) => x.budgeted ? <Money value={num(x.budget)} /> : '—' },
        { key: 'a', label: t('colActual'), numeric: true, render: (x) => <Money value={num(x.budgeted ? x.actual_in_budget_months : x.actual)} /> },
        { key: 'r', label: t('colRemaining'), numeric: true, render: (x) => x.budgeted ? <Money value={num(x.remaining)} /> : '—' },
        { key: 'o', label: t('colOver'), numeric: true, render: (x) => x.budgeted ? (num(x.over_budget) > 0 ? <strong><Money value={num(x.over_budget)} /></strong> : <Money value={0} />) : '—' },
        { key: 'u', label: t('colUsed'), numeric: true, render: (x) => pct(x.utilisation) },
        { key: 'p', label: t('colPaid'), numeric: true, render: (x) => <Money value={num(x.paid)} /> },
        { key: 'e', label: t('details'), render: (x) => x.category ? <Link href={`${BASE}?${new URLSearchParams({ g, from: String(b.from).slice(0, 10), to: String(b.to).slice(0, 10), cmp: cmp ? '1' : '0', view: 'details', metric: 'expenditure', cat: String(x.category) }).toString()}`}>{t('bSeeEntries')}</Link> : '—' },
      ]} />
      <h3 className={c.srcHead}>{t('bByMonth')}</h3>
      <Table<J> plain caption={t('bByMonth')} rows={months} rowKey={(x) => String(x.month)} columns={[
        { key: 'm', label: t('colMonth'), render: (x) => mon(String(x.month).slice(0, 10), true) },
        { key: 'b', label: t('colBudget'), numeric: true, render: (x) => x.covered ? <Money value={num(x.budget)} /> : missing },
        { key: 'a', label: t('colActual'), numeric: true, render: (x) => x.covered ? <Money value={num(x.actual_budgeted)} /> : '—' },
        { key: 'all', label: t('colAllSpending'), numeric: true, render: (x) => <Money value={num(x.actual)} /> },
        { key: 'v', label: t('colVariance'), numeric: true, render: (x) => x.covered ? <Money value={num(x.variance)} /> : '—' },
        { key: 'p', label: t('colPaid'), numeric: true, render: (x) => <Money value={num(x.paid)} /> },
      ]} />
      <p className={s.sub}>{t('bOutside', { amount: money(num(ov.actual_unbudgeted)) })}</p>
      {num(b.capital) !== 0 ? <p className={s.sub}>{t('bCapital', { amount: money(num(b.capital)) })}</p> : null}
      <p className={s.actions}>{['xlsx', 'csv', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/budget?${new URLSearchParams({ format: f, from, to }).toString()}`}>{t('download', { f: f.toUpperCase() })}</a>)}</p>
    </Card>
  }
}

import Link from 'next/link'
import type { ReactNode } from 'react'
import { DataTable, EmptyState, ErrorState, Money, Notice, PageHeader, PermissionState, Section } from '@/app/living/_ui/ui'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import { REPORT } from '@/app/living/_ui/text/report'
import { EXPENSE_CATEGORY, FUND, INCOME_CATEGORY } from '@/app/living/_ui/text/messages'
import { runOperation } from '@/lib/living/api/operations'
import { regionalFor } from '@/lib/living/api/exports'
import { moneyCtx, num, pageParam, str, todayIST, Pager, type Row } from '../_money/kit'
import { BarList, ColumnChart, LineChart } from './Charts'
import { buildDuesAgeing, DUE_BANDS, type DuesLine } from '@/lib/living/duesAgeing'
import s from '@/app/living/_ui/ui.module.scss'
import c from './reports.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Financial reports (Group C). Every figure is the database's: the statement and the period series come from biz_financial_report, the entries behind a figure
// from biz_financial_report_lines, spending by heading from biz_v_report_spending (package 7i; the page works without it) and water from
// biz_v_water_consumption_recovery. The page only lays figures out, sums view rows for the range, and keeps cash, billing, amounts owed, recognised income
// and spending, liabilities and entries that moved no money apart. Everything is chosen in the address, so any view can be linked to and reloaded.
export const dynamic = 'force-dynamic'
type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- the statement is an opaque database result laid out as a table
const BASE = '/living/finance/reports'
const GRAN = ['monthly', 'quarterly', 'half_yearly', 'annual', 'financial_year', 'custom'] as const
const METRICS = ['billed', 'collections', 'expenditure', 'cash_receipts', 'cash_payments', 'advances_received', 'other_income'] as const
const VIEWS = ['overview', 'statement', 'details', 'dues'] as const
const DATE = /^\d{4}-\d{2}-\d{2}$/
const SIZE = 50
const has = <D extends object>(d: D, k: string): k is Extract<keyof D, string> => k in d

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, get, lang, supabase, apartment, t: tm } = await moneyCtx()
  const t = translator(REPORT, lang), tf = translator(FUND, lang), te = translator(EXPENSE_CATEGORY, lang), ti = translator(INCOME_CATEGORY, lang)
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('title')} /><PermissionState title={t('managersOnly')} hint="" /></div>

  // ── the range, from the address ──
  const today = todayIST(), fyStart = `${Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0)}-04-01`
  const g = (GRAN as readonly string[]).includes(str(sp.g)) ? str(sp.g) : 'monthly'
  const from = DATE.test(str(sp.from)) ? str(sp.from) : fyStart, to = DATE.test(str(sp.to)) ? str(sp.to) : today
  const cmp = str(sp.cmp) !== '0'
  const view = (VIEWS as readonly string[]).includes(str(sp.view)) ? str(sp.view) : 'overview'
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

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={t('title')} sub={t('lead')} />
      <form className={s.panel} method="get" action={BASE} aria-label={t('rangeLabel')}>
        <input type="hidden" name="view" value={view} />
        {metric ? <input type="hidden" name="metric" value={metric} /> : null}
        <div className={c.range}>
          <div className={s.field}><label htmlFor="rp-g">{t('periodType')}</label><select id="rp-g" name="g" className={s.select} defaultValue={g}>{GRAN.map((v) => <option key={v} value={v}>{t(`g_${v}`)}</option>)}</select></div>
          <div className={s.field}><label htmlFor="rp-f">{t('from')}</label><input id="rp-f" name="from" type="date" className={s.input} defaultValue={from} required /></div>
          <div className={s.field}><label htmlFor="rp-t">{t('to')}</label><input id="rp-t" name="to" type="date" className={s.input} defaultValue={to} required /></div>
          <input type="hidden" name="cmp" value="0" />
          <label className={s.check}><input type="checkbox" name="cmp" value="1" defaultChecked={cmp} /> {t('compare')}</label>
          <div className={s.actions}><button type="submit" className={s.btn}>{t('show')}</button></div>
        </div>
      </form>
      <nav className={s.toolbar} aria-label={t('viewsLabel')} style={{ borderBottom: '1px solid var(--nx-border)' }}>
        {VIEWS.map((v) => <Link key={v} href={`${BASE}?${new URLSearchParams({ g, from, to, cmp: cmp ? '1' : '0', view: v }).toString()}`} aria-current={v === view ? 'page' : undefined} className={v === view ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>{t(`v_${v}`)}</Link>)}
      </nav>
      {!rep.ok ? <ErrorState title={t('failed')} hint={t('failedHint')} /> : view === 'overview' ? await Overview() : view === 'statement' ? Statement() : view === 'dues' ? await Dues() : await Details()}
      {rep.ok ? <Section title={t('downloadNote')}>
        <p className={s.actions}>{['xlsx', 'csv', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/financial-report?${new URLSearchParams({ format: f, granularity: g, from, to }).toString()}`}>{t('download', { f: f.toUpperCase() })}</a>)}</p>
      </Section> : null}
    </div>
  )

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
    const total = periods.length > 1 ? t('rangeTotal') : null
    const tiles: [string, number, string | null][] = [
      [t('tBilled'), sum((x) => x.billing?.billed_total), one ? change('billed_total') : total],
      [t('tCollected'), sum((x) => x.collections?.net), one ? change('collections_net') : total],
      [t('tSpent'), sum((x) => x.expenditure?.operating), one ? change('expenditure_operating') : total],
      [t('tOwedEnd'), num(last ? st(last).outstanding?.closing : 0), change('outstanding_closing')],
      [t('tCashEnd'), num(last ? st(last).cash?.total_closing : 0), change('cash_closing')],
    ]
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
      {periods.some((p) => p.partial) ? <p className={s.sub}>{t('partialNote')}</p> : null}
      <div className={c.tiles}>{tiles.map(([l, v, d]) => <div key={l} className={c.tile}><span>{l}</span><strong><Money value={v} /></strong>{d ? <small>{d}</small> : null}</div>)}</div>
      {periods.length === 0 ? <EmptyState title={t('nothing')} /> : <div className={c.grid2}>
        <ColumnChart title={t('cBilledCollected')} note={t('cBilledCollectedNote')} labels={labels} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colPeriod')}
          series={[{ name: t('tBilled'), values: periods.map((p) => num(st(p).billing?.billed_total)) }, { name: t('tCollected'), values: periods.map((p) => num(st(p).collections?.net)) }]} />
        <LineChart title={t('cPosition')} note={t('cPositionNote')} labels={labels} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colPeriod')}
          series={[{ name: t('sBank'), values: periods.map((p) => num(st(p).cash?.total_closing)) }, { name: t('sOwedByFlats'), values: periods.map((p) => num(st(p).outstanding?.closing)) },
            { name: t('sOwedByApartment'), values: periods.map((p) => num(st(p).liabilities?.vendors?.closing) + num(st(p).liabilities?.reimbursements_payable?.closing)) }]} />
        {spend === null ? <Notice title={t('cSpending')}>{t('cSpendingMissing')}</Notice> : barRows.length === 0 ? <figure className={c.figure}><figcaption><strong>{t('cSpending')}</strong></figcaption><EmptyState title={t('nothing')} /></figure> : <div>
          <BarList title={t('cSpending')} note={t('cSpendingNote')} rows={barRows} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('colHeading')} valueLabel={t('colAmount')} countLabel={t('colExpenses')} />
          {heads.some((h) => h.value < 0) ? <p className={s.sub}>{t('netNegative')}</p> : null}
        </div>}
        {water === null ? null : waterRows.length === 0 ? <figure className={c.figure}><figcaption><strong>{t('cWater')}</strong></figcaption><EmptyState title={t('noWater')} /></figure> :
          <ColumnChart title={t('cWater')} note={t('cWaterNote')} labels={waterRows.map((w) => mon(String(w.month).slice(0, 10)))} fmt={fmt} tableLabel={t('asTable')} periodLabel={t('colMonth')}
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
      <div className={s.tableWrap} tabIndex={0} role="region" aria-label={t('v_statement')}>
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
      </div>
    )
  }

  // ── the entries behind one figure, a page at a time ──
  // ── dues by age, as of today ──
  // Built by buildDuesAgeing from biz_v_bill_dues and biz_v_flat_money_summary (see that module). When the age bands, late charges and other amounts
  // do not add up to the ledger total, the page says so instead of showing a split that cannot be relied on.
  async function Dues() {
    const [dues, summary] = await Promise.all([get('billDues'), get('flatMoneySummary')])
    if (dues === null || summary === null) return <Section title={t('duesTitle')}><Notice>{t('duesUnavailable')}</Notice></Section>
    const { lines, all, difference: off } = buildDuesAgeing(dues, summary, t('dAllFlats'))
    type Line = DuesLine
    const BANDS = DUE_BANDS
    const rupees = (v: number) => v / 100
    const head = <><p className={s.sub}>{t('duesLead')}</p><p className={s.sub}>{t('duesAsOf', { date: day(today) })}</p></>
    if (lines.length === 0) return <Section title={t('duesTitle')}>{head}<EmptyState title={t('duesNone')} /></Section>
    const money = (v: number, strong?: boolean) => strong ? <strong><Money value={rupees(v)} /></strong> : <Money value={rupees(v)} />
    return <Section title={t('duesTitle')}>
      {head}
      {off === 0 ? <Notice tone="neutral">{t('duesCheckOk')}</Notice>
        : <Notice tone="warn">{t('duesCheckBad', { amount: new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency }).format(rupees(off)) })}</Notice>}
      <div className={c.grid2}>
        <BarList title={t('duesChart')} note={t('duesChartNote')} rows={BANDS.map((b) => ({ name: t(`b_${b}`), value: rupees(all.bands[b]) }))} fmt={fmt} tableLabel={t('asTable')} nameLabel={t('duesChart')} valueLabel={t('colAmount')} />
      </div>
      <DataTable<Line> caption={t('duesTitle')} rows={[...lines, all]} rowKey={(l) => l.id} empty={<EmptyState title={t('duesNone')} />} columns={[
        { key: 'f', label: t('colFlat'), render: (l) => l.id === 'all' ? <strong>{l.flat}</strong> : l.flat },
        ...BANDS.map((b) => ({ key: b, label: t(`b_${b}`), numeric: true, render: (l: Line) => money(l.bands[b], l.id === 'all') })),
        { key: 'late', label: t('dLate'), numeric: true, render: (l) => money(l.late, l.id === 'all') },
        { key: 'other', label: t('dOther'), numeric: true, render: (l) => money(l.other, l.id === 'all') },
        { key: 'total', label: t('dTotal'), numeric: true, render: (l) => money(l.total, true) },
        { key: 'un', label: t('dUnapplied'), numeric: true, render: (l) => money(l.unapplied, l.id === 'all') },
        { key: 'adv', label: t('dAdvance'), numeric: true, render: (l) => money(l.advance, l.id === 'all') },
      ]} />
      <p className={s.sub}>{t('dOtherNote')}</p>
    </Section>
  }

  async function Details() {
    const picker = <nav className={s.toolbar} aria-label={t('metric')}>{METRICS.map((m) => <Link key={m} href={keep({ view: 'details', metric: m })} aria-current={m === metric ? 'page' : undefined} className={m === metric ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>{t(`m_${m}`)}</Link>)}</nav>
    if (!metric) return <Section title={t('v_details')}>{picker}<p className={s.sub}>{t('pickFigure')}</p></Section>
    const r = await runOperation(supabase, 'apartment', apartment.id, 'report/lines', { metric, from, to, limit: SIZE, offset: page * SIZE }, null)
    if (!r.ok) return <Section title={t('v_details')}>{picker}<ErrorState title={t('failed')} hint={t('failedHint')} /></Section>
    const d = r.value as J, rows = (d.lines ?? []) as Row[], total = num(d.total_lines)
    const kindText = (k: unknown) => { const key = `k_${String(k ?? '')}`; return has(REPORT, key) ? t(key) : String(k ?? '') }
    return <Section title={t('detailsFor', { what: t(`m_${metric}` as keyof typeof REPORT) })}>
      {picker}
      <p className={s.sub}>{t('detailsSummary', { n: total, amount: new Intl.NumberFormat(fmt.locale, { style: 'currency', currency: fmt.currency }).format(num(d.total_amount)), from: day(from), to: day(to) })}</p>
      <DataTable<Row> caption={t(`m_${metric}` as keyof typeof REPORT)} rows={rows} rowKey={(x) => `${x.txn_id}-${x.account}-${x.side}-${x.amount}`} empty={<EmptyState title={t('nothing')} />} columns={[
        { key: 'd', label: t('colDate'), render: (x) => day(String(x.date).slice(0, 10)) },
        { key: 'k', label: t('colWhat'), render: (x) => kindText(x.kind) },
        { key: 'e', label: t('colDescription'), render: (x) => <span style={{ overflowWrap: 'anywhere' }}>{String(x.description ?? '')}</span> },
        { key: 'f', label: t('colFlat'), render: (x) => String(x.flat_no ?? '—') },
        { key: 'a', label: t('colAmount'), numeric: true, render: (x) => <Money value={num(x.amount)} /> },
      ]} />
      <Pager base={BASE} params={{ g, from, to, cmp: cmp ? '1' : '0', view: 'details', metric }} page={page} more={(page + 1) * SIZE < total} t={tm} />
    </Section>
  }
}

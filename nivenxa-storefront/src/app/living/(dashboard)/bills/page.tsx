import type { ReactNode } from 'react'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import { getLang } from '@/lib/living/i18n'
import { monthParam } from '../finance/shared'
import BillsList from './BillsList'
import { FILTERS, type Filter } from '@/lib/living/billsView'
import { formatBalanceMeaning, formatCurrency, formatMonthLabel, formatPaymentStatus, formatPeriodLabel } from '@/lib/living/format'
import { computeBillForFlat, getApartmentReimbursementsDue, getBillableFlats, getCurrentMaintenancePeriod, getFlats, getRelevantWaterMonth } from '@/lib/living/queries'
import type { PaymentStatus } from '@/lib/living/types'
import { translator } from '@/app/living/_ui/i18n'
import { LH } from '@/app/living/_ui/text/legacyHome'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import theme from '../../LivingTheme.module.scss'
import { StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Button, { ButtonLink } from '@/app/living/_ui/Button'
import Choices from '@/app/living/_ui/Choices'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import s from '@/app/living/_ui/ui.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

type QuickFilter = 'all' | 'unpaid' | 'partial' | 'paid' | 'advance' | 'reimbursement_due'

const STATUS_TONE: Record<string, Tone> = { paid: 'ok', partial: 'warn', not_billed: 'neutral' }

/** Adjustments nets Late fee + Previous due − Advance − Reimbursement credit into one figure — same
 * components computeBillForFlat already nets into total_due, just surfaced as one column instead of
 * three. The full breakdown stays one click away on the flat's own ledger (linked from Flat below). */
function AdjustmentAmount({ value }: { value: number }): ReactNode {
  if (Math.abs(value) < 0.005) return <span className={theme.dash}>—</span>
  const isCredit = value < 0
  return <span className={isCredit ? theme.creditText : theme.warnText}>{isCredit ? '−' : ''}{formatCurrency(Math.abs(value))}</span>
}

function filterHref(filter: QuickFilter, q: string): string {
  const params = new URLSearchParams()
  params.set('filter', filter)
  if (q) params.set('q', q)
  return `/living/bills?${params.toString()}`
}

/**
 * The consolidated view that was missing — every BILLABLE flat's computed
 * bill (maintenance share + water charge, from computeBillForFlat) in one
 * table. Shared/common meters and merged second-meter flats never get a
 * standalone row here — their charges are folded into whichever flat
 * getBillableFlats() says they belong to (see queries.ts).
 */
export default async function LivingBillsPage({ searchParams }: { searchParams: Promise<{ q?: string; filter?: string; show?: string; month?: string; tab?: string }> }) {
  const sp = await searchParams
  const { q: qParam, filter: filterParam } = sp
  // With the finance module the list shows the published bills only (the older version below recalculates from the legacy tables).
  if ((await currentFinanceMode()) === 'new') {
    const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
    const show = String(sp.show ?? sp.tab ?? 'all') as Filter, today = await getApartmentToday(supabase, apartment.id)
    return <BillsList supabase={supabase} apartmentId={apartment.id} month={monthParam(sp.month, today)} today={today} filter={FILTERS.includes(show) ? show : 'all'} q={String(sp.q ?? '').trim().slice(0, 20)} lang={await getLang()} />
  }
  const q = (qParam ?? '').trim()
  const validFilters: QuickFilter[] = ['unpaid', 'partial', 'paid', 'advance', 'reimbursement_due']
  const filter: QuickFilter = validFilters.includes(filterParam as QuickFilter) ? (filterParam as QuickFilter) : 'all'

  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LH, lang), tm = translator(LM, lang)
  const [allFlats, maintenanceMonth] = await Promise.all([getFlats(supabase, apartment.id), getCurrentMaintenancePeriod(supabase, apartment.id)])
  const flats = getBillableFlats(allFlats)
  const month = getRelevantWaterMonth(maintenanceMonth, await getApartmentToday(supabase, apartment.id))

  const [bills, reimbursementsDue] = await Promise.all([
    Promise.all(flats.map((flat) => computeBillForFlat(supabase, apartment, flat, month, { allFlats, maintenanceMonth }))),
    getApartmentReimbursementsDue(supabase, apartment.id, allFlats),
  ])
  const reimbursementByFlat = new Map(reimbursementsDue.byFlat.map((r) => [r.flat.id, r.remaining]))

  const rows: {
    flatId: string
    flatNo: string
    ownerName: string | null
    maintenance: number
    water: number
    adjustments: number
    total: number
    paid: number
    balance: number
    status: PaymentStatus
    fallback: boolean
    advance: number
    previousDue: number
    reimbursementOwed: number
  }[] = flats.map((flat, i) => {
    const bill = bills[i]
    return {
      flatId: flat.id,
      flatNo: flat.flat_no,
      ownerName: flat.owner_name,
      maintenance: bill.maintenance_share,
      water: bill.water_charge,
      adjustments: bill.late_fee + bill.previous_due - bill.advance_payment - bill.reimbursement_credit,
      total: bill.total_due,
      paid: bill.amount_paid,
      balance: bill.balance_remaining,
      status: bill.payment_status,
      fallback: bill.water_is_fallback,
      advance: bill.advance_payment,
      previousDue: bill.previous_due,
      reimbursementOwed: reimbursementByFlat.get(flat.id) ?? 0,
    }
  })
  const maintenancePeriod = bills[0]?.maintenance_period ?? null

  // Summary cards always reflect the whole apartment — the numbers an Admin
  // actually opens this page to check — regardless of the table's own
  // search/filter state below.
  const totals = rows.reduce(
    (acc, r) => ({
      maintenance: acc.maintenance + r.maintenance,
      water: acc.water + r.water,
      adjustments: acc.adjustments + r.adjustments,
      total: acc.total + r.total,
      paid: acc.paid + r.paid,
      balance: acc.balance + r.balance,
      previousDue: acc.previousDue + r.previousDue,
    }),
    { maintenance: 0, water: 0, adjustments: 0, total: 0, paid: 0, balance: 0, previousDue: 0 }
  )

  const qLower = q.toLowerCase()
  const visibleRows = rows.filter((r) => {
    if (qLower && !r.flatNo.toLowerCase().includes(qLower) && !(r.ownerName ?? '').toLowerCase().includes(qLower)) return false
    if (filter === 'unpaid' && r.status !== 'unpaid') return false
    if (filter === 'partial' && r.status !== 'partial') return false
    if (filter === 'paid' && r.status !== 'paid') return false
    if (filter === 'advance' && r.advance <= 0.005) return false
    if (filter === 'reimbursement_due' && r.reimbursementOwed <= 0.005) return false
    return true
  })

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'bills')} line={t('billsFor', { month: formatMonthLabel(month, lang) })} help={<>
        <p>{maintenancePeriod ? t('maintenancePeriodIs', { period: formatPeriodLabel(maintenancePeriod.start, maintenancePeriod.end, lang) }) : t('noPeriodYet')}</p>
        <p>{t('waterBillingIs', { month: formatMonthLabel(month, lang) })}</p>
        {apartment.shared_cost_divisor ? <p>{t('divisorNote', { divisor: apartment.shared_cost_divisor, flats: flats.length })}</p> : null}
      </>}>
        <ButtonLink href="/living/payments">{t('recordPayments')}</ButtonLink>
        <ButtonLink file href="/api/living/bills/export">{t('downloadBills')}</ButtonLink>
      </PageTop>

      {flats.length === 0 ? (
        <Empty icon="users" text={tm('addFlatsFirst')} />
      ) : (
        <Stack>
          <div className={s.cards}>
            <StatCard label={t('totalMaintenance')} value={formatCurrency(totals.maintenance)} />
            <StatCard label={t('totalWater')} value={formatCurrency(totals.water)} />
            <StatCard label={t('previousDues')} value={formatCurrency(totals.previousDue)} />
            <StatCard label={t('totalAmountDue')} value={formatCurrency(totals.total)} />
          </div>

          <div className={s.filterBar}>
            <Choices label={t('filtersLabel')} caption={t('filterCaption')} active={filter} options={[{ id: 'all', label: t('filterAll'), href: filterHref('all', q) }, { id: 'unpaid', label: t('filterUnpaid'), href: filterHref('unpaid', q) }, { id: 'partial', label: t('filterPartial'), href: filterHref('partial', q) }, { id: 'paid', label: t('filterPaid'), href: filterHref('paid', q) }, { id: 'advance', label: t('filterAdvance'), href: filterHref('advance', q) }, { id: 'reimbursement_due', label: t('filterReimbursement'), href: filterHref('reimbursement_due', q) }]} />
            <form method="GET" className={s.toolbar} role="search">
              <input type="hidden" name="filter" value={filter} />
              <input type="search" name="q" defaultValue={q} placeholder={tm('searchFlatOwner')} aria-label={tm('searchFlatOwner')} className={s.input} />
              <Button type="submit">{tm('search')}</Button>
            </form>
          </div>

          <Table caption={navTitle(lang, 'bills')} rows={visibleRows} rowKey={(r) => r.flatId} totalLabel={tm('apartmentTotal')} empty={<Empty icon="receipt" text={t('noFlatsMatchFilter')} action={<ButtonLink href="/living/bills">{t('filterAll')}</ButtonLink>} />} columns={[
            { key: 'f', label: tm('flat'), render: (r) => <Link href={`/living/billing/ledgers/${r.flatId}`}>{r.flatNo}</Link> },
            { key: 'n', label: tm('resident'), render: (r) => r.ownerName ?? '—' },
            { key: 'm', label: tm('maintenance'), numeric: true, total: formatCurrency(totals.maintenance), render: (r) => formatCurrency(r.maintenance) },
            { key: 'w', label: tm('water'), numeric: true, total: formatCurrency(totals.water), render: (r) => <>{formatCurrency(r.water)}{r.fallback ? <> <StatusBadge tone="warn">{t('estShort')}</StatusBadge></> : null}</> },
            { key: 'a', label: t('adjustments'), numeric: true, total: <AdjustmentAmount value={totals.adjustments} />, render: (r) => <AdjustmentAmount value={r.adjustments} /> },
            { key: 't', label: t('amountDue'), numeric: true, part: 'amount', total: formatCurrency(totals.total), render: (r) => <strong>{formatCurrency(r.total)}</strong> },
            { key: 'b', label: tm('balance'), numeric: true, total: formatCurrency(totals.balance), render: (r) => formatBalanceMeaning(r.balance, r.reimbursementOwed, { subjectLabel: tm('waFlat', { flat: r.flatNo }), lang }) },
            { key: 's', label: tm('status'), part: 'status', render: (r) => <StatusBadge tone={STATUS_TONE[r.status] ?? 'warn'}>{formatPaymentStatus(r.status, lang)}</StatusBadge> },
          ]} />
          <p className={s.sub}><StatusBadge tone="warn">{t('estShort')}</StatusBadge> {t('estNote')}</p>
        </Stack>
      )}
    </Kit>
  )
}

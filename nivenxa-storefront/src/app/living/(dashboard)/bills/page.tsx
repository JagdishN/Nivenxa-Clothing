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
import homeStyles from '../Home.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

type QuickFilter = 'all' | 'unpaid' | 'partial' | 'paid' | 'advance' | 'reimbursement_due'

function statusPillClass(status: PaymentStatus): string {
  if (status === 'paid') return theme.pillOk
  if (status === 'partial') return theme.pillBrass
  if (status === 'not_billed') return theme.pill
  return theme.pillFlag
}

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
    const show = String(sp.show ?? sp.tab ?? 'all') as Filter
    return <BillsList supabase={supabase} apartmentId={apartment.id} month={monthParam(sp.month, await getApartmentToday(supabase, apartment.id))} filter={FILTERS.includes(show) ? show : 'all'} q={String(sp.q ?? '').trim().slice(0, 20)} lang={await getLang()} />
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
    <>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h1 className={theme.heading} style={{ fontSize: '1.6rem', margin: 0 }}>
            {navTitle(lang, 'bills')}
          </h1>
          <p className={theme.muted}><strong>{t('billsFor', { month: formatMonthLabel(month, lang) })}</strong></p>
          <p className={theme.muted} style={{ marginTop: '0.3rem' }}>
            {maintenancePeriod ? (
              <>{t('maintenancePeriodIs', { period: formatPeriodLabel(maintenancePeriod.start, maintenancePeriod.end, lang) })}</>
            ) : (
              <>{t('noPeriodYet')}</>
            )}
            {' · '}{t('waterBillingIs', { month: formatMonthLabel(month, lang) })}
            {apartment.shared_cost_divisor && (
              <span
                className={theme.infoIcon}
                title={t('divisorNote', { divisor: apartment.shared_cost_divisor, flats: flats.length })}
                aria-label={t('divisorNote', { divisor: apartment.shared_cost_divisor, flats: flats.length })}
                role="img"
              >
                i
              </span>
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem' }}>
          <Link href="/living/payments" className={theme.buttonGhost}>
            {t('recordPayments')}
          </Link>
          <Link href="/api/living/bills/export" className={theme.buttonGhost} prefetch={false}>
            {t('downloadBills')}
          </Link>
        </div>
      </div>

      {flats.length === 0 ? (
        <div className={theme.card} style={{ marginTop: '1.5rem' }}>
          <p className={theme.muted}>{tm('addFlatsFirst')}</p>
        </div>
      ) : (
        <>
          <div className={homeStyles.grid} style={{ marginTop: '1.5rem' }}>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('totalMaintenance')}</div>
              <div className={homeStyles.statValue}>{formatCurrency(totals.maintenance)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('totalWater')}</div>
              <div className={homeStyles.statValue}>{formatCurrency(totals.water)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('previousDues')}</div>
              <div className={`${homeStyles.statValue} ${totals.previousDue > 0 ? theme.warnText : ''}`}>{formatCurrency(totals.previousDue)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('totalAmountDue')}</div>
              <div className={homeStyles.statValue}>{formatCurrency(totals.total)}</div>
            </div>
          </div>

          <div className={theme.filterBar}>
            <form method="GET" className={theme.searchForm}>
              <input type="hidden" name="filter" value={filter} />
              <input type="search" name="q" defaultValue={q} placeholder={tm('searchFlatOwner')} aria-label={tm('searchFlatOwner')} className={theme.searchInput} />
              <button type="submit" className={theme.buttonGhost}>
                {tm('search')}
              </button>
            </form>
            <nav aria-label={t('filtersLabel')} style={{ display: 'contents' }}>
            <Link href={filterHref('all', q)} className={filter === 'all' ? theme.filterChipActive : theme.filterChip}>
              {t('filterAll')}
            </Link>
            <Link href={filterHref('unpaid', q)} className={filter === 'unpaid' ? theme.filterChipActive : theme.filterChip}>
              {t('filterUnpaid')}
            </Link>
            <Link href={filterHref('partial', q)} className={filter === 'partial' ? theme.filterChipActive : theme.filterChip}>
              {t('filterPartial')}
            </Link>
            <Link href={filterHref('paid', q)} className={filter === 'paid' ? theme.filterChipActive : theme.filterChip}>
              {t('filterPaid')}
            </Link>
            <Link href={filterHref('advance', q)} className={filter === 'advance' ? theme.filterChipActive : theme.filterChip}>
              {t('filterAdvance')}
            </Link>
            <Link href={filterHref('reimbursement_due', q)} className={filter === 'reimbursement_due' ? theme.filterChipActive : theme.filterChip}>
              {t('filterReimbursement')}
            </Link>
            </nav>
          </div>

          <div className={theme.card}>
            <div className={theme.tableScroll}>
              <table className={theme.table}>
                <thead>
                  <tr>
                    <th>{tm('flat')}</th>
                    <th>{tm('resident')}</th>
                    <th className={theme.num}>{tm('maintenance')}</th>
                    <th className={theme.num}>{tm('water')}</th>
                    <th className={theme.num}>{t('adjustments')}</th>
                    <th className={`${theme.num} ${theme.totalCol}`}>{t('amountDue')}</th>
                    <th className={theme.num}>{tm('balance')}</th>
                    <th>{tm('status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((r) => (
                    <tr key={r.flatId}>
                      <td>
                        <Link href={`/living/billing/ledgers/${r.flatId}`}>{r.flatNo}</Link>
                      </td>
                      <td>{r.ownerName ?? '—'}</td>
                      <td className={theme.num}>{formatCurrency(r.maintenance)}</td>
                      <td className={theme.num}>
                        {formatCurrency(r.water)}
                        {r.fallback && (
                          <span className={theme.pillFlag} style={{ marginLeft: '0.4rem' }}>
                            {t('estShort')}
                          </span>
                        )}
                      </td>
                      <td className={theme.num}>
                        <AdjustmentAmount value={r.adjustments} />
                      </td>
                      <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
                        {formatCurrency(r.total)}
                      </td>
                      <td className={theme.num}>{formatBalanceMeaning(r.balance, r.reimbursementOwed, { subjectLabel: tm('waFlat', { flat: r.flatNo }), lang })}</td>
                      <td>
                        <span className={statusPillClass(r.status)}>{formatPaymentStatus(r.status, lang)}</span>
                      </td>
                    </tr>
                  ))}
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className={theme.muted}>
                        {t('noFlatsMatchFilter')}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2} style={{ fontWeight: 700 }}>
                      {tm('apartmentTotal')}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.maintenance)}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.water)}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      <AdjustmentAmount value={totals.adjustments} />
                    </td>
                    <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.total)}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.balance)}
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}

      <p className={homeStyles.statSub} style={{ marginTop: '1rem' }}>
        <span className={theme.pillFlag}>{t('estShort')}</span> {t('estNote')}
      </p>
    </>
  )
}

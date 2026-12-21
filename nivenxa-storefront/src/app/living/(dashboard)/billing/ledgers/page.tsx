import type { ReactNode } from 'react'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { round2 } from '@/lib/living/billing'
import { formatBalanceMeaning, formatCurrency, formatMonthLabel } from '@/lib/living/format'
import { computeBillForFlat, getApartmentReimbursementsDue, getBillableFlats, getCurrentMaintenancePeriod, getFlats, getRelevantWaterMonth } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import MaterialIcon from '../../../MaterialIcon'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

/** Zero is noise in a 30-row table — render it as a plain dash instead of ₹0.00. */
function Amount({ value, variant }: { value: number; variant?: 'warn' | 'credit' }): ReactNode {
  if (Math.abs(value) < 0.005) return <span className={theme.dash}>—</span>
  return <span className={variant === 'warn' ? theme.warnText : variant === 'credit' ? theme.creditText : undefined}>{formatCurrency(value)}</span>
}

/**
 * One row per flat, snapshotted for the current period — Opening (what it
 * carried in), Bills (this period's own new charge), Payments (collected
 * this period), Balance (what's still owed). Click through to a flat's own
 * page for the full transaction-by-transaction history — see
 * getFlatLedgerHistory in lib/living/queries.ts.
 */
export default async function LivingLedgersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q: qParam } = await searchParams
  const q = (qParam ?? '').trim().toLowerCase()

  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LM, lang)
  const [allFlats, maintenanceMonth] = await Promise.all([getFlats(supabase, apartment.id), getCurrentMaintenancePeriod(supabase, apartment.id)])
  const month = getRelevantWaterMonth(maintenanceMonth, await getApartmentToday(supabase, apartment.id))
  const flats = getBillableFlats(allFlats)
  const reimbursementsDue = await getApartmentReimbursementsDue(supabase, apartment.id, allFlats)
  const reimbursementByFlat = new Map(reimbursementsDue.byFlat.map((r) => [r.flat.id, r.remaining]))

  const rows = await Promise.all(
    flats.map(async (flat) => {
      const bill = await computeBillForFlat(supabase, apartment, flat, month, { allFlats, maintenanceMonth })
      return {
        flat,
        opening: bill.previous_due,
        billed: round2(bill.total_due - bill.previous_due),
        paid: bill.amount_paid,
        balance: bill.balance_remaining,
        reimbursementOwed: reimbursementByFlat.get(flat.id) ?? 0,
      }
    })
  )

  const visibleRows = q
    ? rows.filter((r) => r.flat.flat_no.toLowerCase().includes(q) || (r.flat.owner_name ?? '').toLowerCase().includes(q))
    : rows

  const totals = rows.reduce(
    (acc, r) => ({ opening: acc.opening + r.opening, billed: acc.billed + r.billed, paid: acc.paid + r.paid, balance: acc.balance + r.balance }),
    { opening: 0, billed: 0, paid: 0, balance: 0 }
  )

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'ledgers')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('flatLedgersIntro')}
      </p>

      {flats.length === 0 ? (
        <div className={theme.card}>
          <p className={theme.muted}>{t('addFlatsFirst')}</p>
        </div>
      ) : (
        <>
          <div className={homeStyles.grid} style={{ marginBottom: '1.5rem' }}>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('openingThisPeriod')}</div>
              <div className={`${homeStyles.statValue} ${totals.opening > 0 ? theme.warnText : ''}`}>{formatCurrency(totals.opening)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('billedThisPeriod')}</div>
              <div className={homeStyles.statValue}>{formatCurrency(totals.billed)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('collectedThisPeriod')}</div>
              <div className={`${homeStyles.statValue} ${theme.creditText}`}>{formatCurrency(totals.paid)}</div>
            </div>
            <div className={theme.card}>
              <div className={homeStyles.statLabel}>{t('outstandingBalance')}</div>
              <div className={`${homeStyles.statValue} ${totals.balance > 0 ? theme.warnText : ''}`}>{formatCurrency(totals.balance)}</div>
            </div>
          </div>

          <form method="GET" className={theme.searchForm} style={{ marginBottom: '1rem' }}>
            <input type="search" name="q" defaultValue={qParam ?? ''} placeholder={t('searchFlatOwner')} aria-label={t('searchFlatOwner')} className={theme.searchInput} />
            <button type="submit" className={theme.buttonGhost}>
              {t('search')}
            </button>
          </form>

          <div className={theme.card}>
            <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
              {formatMonthLabel(month, lang)}
            </p>
            <div className={theme.tableScroll}>
              <table className={theme.table}>
                <thead>
                  <tr>
                    <th>{t('flat')}</th>
                    <th>{t('resident')}</th>
                    <th className={theme.num}>{t('opening')}</th>
                    <th className={theme.num}>{t('bills')}</th>
                    <th className={theme.num}>{t('payments')}</th>
                    <th className={`${theme.num} ${theme.totalCol}`}>{t('balance')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((r) => (
                    <tr key={r.flat.id}>
                      <td>{r.flat.flat_no}</td>
                      <td>{r.flat.owner_name ?? '—'}</td>
                      <td className={theme.num}>
                        <Amount value={r.opening} variant="warn" />
                      </td>
                      <td className={theme.num}>
                        <Amount value={r.billed} />
                      </td>
                      <td className={theme.num}>
                        <Amount value={r.paid} variant="credit" />
                      </td>
                      <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
                        {formatBalanceMeaning(r.balance, r.reimbursementOwed, { subjectLabel: t('waFlat', { flat: r.flat.flat_no }), lang })}
                      </td>
                      <td>
                        <Link href={`/living/billing/ledgers/${r.flat.id}`} className={theme.iconButton} title={t('openFlatLedger', { flat: r.flat.flat_no })} aria-label={t('openFlatLedger', { flat: r.flat.flat_no })}>
                          <MaterialIcon name="arrow_forward" size={20} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={7} className={theme.muted}>
                        {t('noFlatsMatch')}
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2} style={{ fontWeight: 700 }}>
                      {t('apartmentTotal')}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.opening)}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.billed)}
                    </td>
                    <td className={theme.num} style={{ fontWeight: 700 }}>
                      {formatCurrency(totals.paid)}
                    </td>
                    <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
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
    </>
  )
}

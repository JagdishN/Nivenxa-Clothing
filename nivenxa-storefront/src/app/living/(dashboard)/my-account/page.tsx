import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import type { ReactNode } from 'react'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { RES } from '@/app/living/_ui/text/resident'
import { formatBalanceMeaning, formatCurrency, formatPaymentMethod, formatPeriodLabel } from '@/lib/living/format'
import { getFlatLedgerHistory, getFlats, getReimbursementBalanceForFlat } from '@/lib/living/queries'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

function Amount({ value, variant }: { value: number; variant?: 'warn' | 'credit' }): ReactNode {
  if (Math.abs(value) < 0.005) return <span className={theme.dash}>—</span>
  return <span className={variant === 'warn' ? theme.warnText : variant === 'credit' ? theme.creditText : undefined}>{formatCurrency(value)}</span>
}

// The owner-facing view of what Admins call the "Flat Ledger" — same data
// (getFlatLedgerHistory), scoped to the signed-in Owner's own flat, worded
// as "Account History" since residents don't think in accounting terms.
export default async function LivingMyAccountPage() {
  // the new financial module bills this flat; the old figures here would disagree with the published bills
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/ledger')
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(['owner']), getLang()])
  const t = translator(RES, lang)
  const tr = t // inside the table loops `t` is the transaction

  const flats = membership.flat_id ? await getFlats(supabase, apartment.id) : []
  const flat = flats.find((f) => f.id === membership.flat_id)
  if (!flat) {
    return (
      <div className={theme.card}>
        <p className={theme.muted}>{t('notLinked')}</p>
      </div>
    )
  }

  const [history, reimbursementBalance] = await Promise.all([
    getFlatLedgerHistory(supabase, apartment, flat),
    getReimbursementBalanceForFlat(supabase, apartment.id, flat.id),
  ])
  // Two independent accounts, never netted together — what you owe the association (opening/bill/
  // payment) rendered below as usual, and what the association owes YOU for expenses you funded
  // personally, as its own section further down, only when there's anything to show.
  const mainTransactions = history.transactions.filter((t) => t.kind === 'opening' || t.kind === 'bill' || t.kind === 'payment')
  const reimbursementTransactions = history.transactions.filter((t) => t.kind === 'resident_expense' || t.kind === 'reimbursement_settlement')

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'accountHistory')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('accountIntro', { flat: flat.flat_no })}
      </p>

      <div className={homeStyles.grid} style={{ marginBottom: '1.5rem' }}>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{t('billBalance')}</div>
          <div className={homeStyles.statValue} style={{ fontSize: '1.25rem' }}>
            {formatBalanceMeaning(history.closingBalance, reimbursementBalance, { audience: 'resident', lang })}
          </div>
        </div>
        {reimbursementBalance > 0.005 && (
          <div className={theme.card}>
            <div className={homeStyles.statLabel}>{t('owesYou')}</div>
            <div className={homeStyles.statValue} style={{ fontSize: '1.25rem' }}>{formatCurrency(reimbursementBalance)}</div>
          </div>
        )}
      </div>

      <div className={theme.card} style={{ marginBottom: reimbursementTransactions.length > 0 ? '1.5rem' : 0 }}>
        <div className={theme.tableScroll}>
          <table className={theme.table}>
            <thead>
              <tr>
                <th>{t('date')}</th>
                <th>{t('description')}</th>
                <th className={theme.num}>{t('debit')}</th>
                <th className={theme.num}>{t('credit')}</th>
                <th className={`${theme.num} ${theme.totalCol}`}>{t('balance')}</th>
              </tr>
            </thead>
            <tbody>
              {mainTransactions.map((t, i) => (
                <tr key={i}>
                  <td>{new Date(t.date).toLocaleDateString('en-IN')}</td>
                  <td>
                    {t.kind === 'opening' && tr('openingBalance')}
                    {t.kind === 'bill' && tr('billFor', { period: formatPeriodLabel(t.periodStart, t.periodEnd, lang) })}
                    {t.kind === 'payment' && (
                      <>
                        {tr('paymentBy', { method: formatPaymentMethod(t.method, lang) })}
                        {t.referenceNote && <span className={theme.muted}> ({t.referenceNote})</span>}
                      </>
                    )}
                  </td>
                  <td className={theme.num}>
                    <Amount value={t.kind !== 'payment' ? t.amount : 0} variant="warn" />
                  </td>
                  <td className={theme.num}>
                    <Amount value={t.kind === 'payment' ? t.amount : 0} variant="credit" />
                  </td>
                  <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
                    {formatCurrency(t.balance)}
                  </td>
                </tr>
              ))}
              {mainTransactions.length === 0 && (
                <tr>
                  <td colSpan={5} className={theme.muted}>
                    {t('nothingYet')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {reimbursementTransactions.length > 0 && (
        <div className={theme.card}>
          <h2 className={homeStyles.sectionTitle}>{t('fundedTitle')}</h2>
          <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
            {t('fundedHint')}
          </p>
          <div className={theme.tableScroll}>
            <table className={theme.table}>
              <thead>
                <tr>
                  <th>{t('date')}</th>
                  <th>{t('description')}</th>
                  <th className={theme.num}>{t('owed')}</th>
                  <th className={theme.num}>{t('settled')}</th>
                  <th className={`${theme.num} ${theme.totalCol}`}>{t('remaining')}</th>
                </tr>
              </thead>
              <tbody>
                {reimbursementTransactions.map((t, i) => (
                  <tr key={i}>
                    <td>{new Date(t.date).toLocaleDateString('en-IN')}</td>
                    <td>
                      {t.kind === 'resident_expense' && tr('paidByYou', { description: t.description })}
                      {t.kind === 'reimbursement_settlement' && (t.settlementType === 'cash' ? tr('reimbursedToYou') : tr('adjustedAgainstBill'))}
                    </td>
                    <td className={theme.num}>
                      <Amount value={t.kind === 'resident_expense' ? t.amount : 0} variant="warn" />
                    </td>
                    <td className={theme.num}>
                      <Amount value={t.kind === 'reimbursement_settlement' ? t.amount : 0} variant="credit" />
                    </td>
                    <td className={`${theme.num} ${theme.totalCol}`} style={{ fontWeight: 700 }}>
                      {formatCurrency(t.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}

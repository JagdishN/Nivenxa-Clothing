import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatPeriodLabel } from '@/lib/living/format'
import { computeFinancialStatements, getCashPosition, getPublishedStatements, isPeriodFinancialStatementLocked, type ComputedStatement, type StatementInReview } from '@/lib/living/queries'
import type { PublishedStatement } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

async function publishStatementAction(periodId: string) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LM, lang)

  // One-way door: once a statement exists for this period, it's permanently
  // closed — line items, water readings, and ledger entries for it stop
  // being editable by anyone, admin included (see isPeriodFinancialStatementLocked
  // in queries.ts). Publishing used to be a "republish any time the numbers
  // change" action; that's exactly what this guard now prevents.
  if (await isPeriodFinancialStatementLocked(supabase, apartment.id, periodId)) {
    await setLivingError(t('periodLocked'))
    redirect('/living/statements')
  }

  const statements = await computeFinancialStatements(supabase, apartment)
  const match = statements.find((s) => s.period.id === periodId)
  if (!match) {
    await setLivingError(t('periodNotFound'))
    redirect('/living/statements')
  }

  const { error } = await supabase.from('living_financial_statements').insert({
    apartment_id: apartment.id,
    maintenance_month_id: periodId,
    opening_balance: match.openingBalance,
    collections: match.collections,
    expenses: match.expenses,
    closing_balance: match.closingBalance,
    outstanding_dues: match.outstandingDues,
    published_by: userId,
    published_at: new Date().toISOString(),
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/statements')
  }
  await setLivingNotice(t('statementPublished'))
  redirect('/living/statements')
}

export default async function LivingStatementsPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(LM, lang)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'

  if (!canManage) {
    const statements = await getPublishedStatements(supabase, apartment.id)
    return (
      <>
        <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
          {navTitle(lang, 'statements')}
        </h1>
        <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
          {t('statementsResidentIntro')}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {statements.map((s) => (
            <StatementCard
              key={s.id}
              periodLabel={formatPeriodLabel(s.period.month, s.period.period_end, lang)}
              t={t}
              figures={asPublished(s)}
              notes={[s.details ? null : t('earlierRule'), s.outstanding_dues < 0 ? t('duesNetted') : null]}
              footer={t('publishedOn', { date: new Date(s.published_at).toLocaleDateString(DATE_LOCALE[lang]) })}
            />
          ))}
          {statements.length === 0 && (
            <div className={theme.card}>
              <p className={theme.muted}>{t('nothingPublished')}</p>
            </div>
          )}
        </div>
      </>
    )
  }

  const [computed, published, position] = await Promise.all([computeFinancialStatements(supabase, apartment), getPublishedStatements(supabase, apartment.id), getCashPosition(supabase, apartment.id)])
  const review = new Map<string, StatementInReview>(position.inReview.map((s) => [s.statementId, s]))
  const publishedByPeriod = new Map(published.map((s) => [s.maintenance_month_id, s]))

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'statements')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('statementsManagerIntro')}
      </p>
      {review.size > 0 && (
        <p role="status" className={theme.alert} style={{ marginBottom: '1.5rem' }}>
          {t('reviewFirst', { n: review.size })}
        </p>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {computed.map((s) => {
          const existing = publishedByPeriod.get(s.period.id), inReview = existing ? review.get(existing.id) : undefined
          return (
            <StatementCard
              key={s.period.id}
              periodLabel={formatPeriodLabel(s.period.month, s.period.period_end, lang)}
              t={t}
              // a published statement is shown as it was published (its stored figures), never worked out again
              figures={existing ? asPublished(existing) : asComputed(s)}
              advancesHeld={s.advancesHeld}
              notes={[
                inReview ? t('inReviewLine', { twice: formatCurrency(inReview.twice), cash: formatCurrency(inReview.cashWhenPublished) }) : existing && !existing.details ? t('earlierRule') : null,
                existing && existing.outstanding_dues < s.outstandingDues - 0.005 ? t('duesNetted') : null,
              ]}
              footer={
                existing ? (
                  <span className={theme.pillOk}>{t('publishedLocked', { date: new Date(existing.published_at).toLocaleDateString(DATE_LOCALE[lang]) })}</span>
                ) : (
                  <span className={theme.pillBrass}>{t('notPublished')}</span>
                )
              }
              action={
                existing || review.size > 0 ? undefined : (
                  <form action={publishStatementAction.bind(null, s.period.id)}>
                    <button type="submit" className={theme.buttonGhost}>
                      {t('publish')}
                    </button>
                  </form>
                )
              }
            />
          )
        })}
        {computed.length === 0 && (
          <div className={theme.card}>
            <p className={theme.muted}>{t('noPublishedPeriods')}</p>
          </div>
        )}
      </div>
    </>
  )
}

type Figures = Pick<ComputedStatement, 'openingBalance' | 'collections' | 'expenses' | 'closingBalance' | 'outstandingDues'> & { parts: Pick<ComputedStatement, 'paidFromAccount' | 'paidByResidents' | 'repaidInCash' | 'repaidOnBills' | 'owedToResidents' | 'overpaidToResidents'> | null }
const asComputed = (s: ComputedStatement): Figures => ({ ...s, parts: s })
/** The stored figures. Without parts: published by the earlier calculation, whose closing balance is not called the money in the account. */
const asPublished = (s: PublishedStatement): Figures => ({
  openingBalance: s.opening_balance, collections: s.collections, expenses: s.expenses, closingBalance: s.closing_balance, outstandingDues: s.outstanding_dues,
  parts: s.details && { paidFromAccount: s.details.paid_from_account, paidByResidents: s.details.paid_by_residents, repaidInCash: s.details.repaid_in_cash, repaidOnBills: s.details.repaid_on_bills, owedToResidents: s.details.owed_to_residents, overpaidToResidents: s.details.overpaid_to_residents },
})

function StatementCard({ periodLabel, t, figures: f, advancesHeld, notes, footer, action }: {
  periodLabel: string
  t: T<typeof LM>
  figures: Figures
  /** Managers only: a resident cannot read other flats' advances. */
  advancesHeld?: number
  notes?: (string | null)[]
  footer: ReactNode
  action?: ReactNode
}) {
  const line = (label: string, amount: number, tone = '') => (
    <div className={homeStyles.billLine}>
      <span>{label}</span>
      <span className={`${theme.num} ${tone}`}>{formatCurrency(amount)}</span>
    </div>
  )
  const total = (label: string, amount: number) => (
    <div className={homeStyles.billTotal}>
      <span>{label}</span>
      <span className={theme.num}>{formatCurrency(amount)}</span>
    </div>
  )
  const p = f.parts
  return (
    <div className={theme.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '0.75rem' }}>
        <strong>{periodLabel}</strong>
        {footer}
      </div>
      <div className={homeStyles.billSummary}>
        {p ? (
          <>
            {/* the money: only what moved */}
            {line(t('openingCash'), f.openingBalance)}
            {line(t('collections'), f.collections, theme.creditText)}
            {line(t('paidFromAccount'), p.paidFromAccount, theme.warnText)}
            {p.repaidInCash > 0 && line(t('repaidInCash'), p.repaidInCash, theme.warnText)}
            {total(t('closingCash'), f.closingBalance)}
            {/* the expenses, each once, and what is owed */}
            {line(t('expensesOfPeriod'), f.expenses)}
            {p.paidByResidents > 0 && line(t('ofWhichResidents'), p.paidByResidents)}
            {p.repaidOnBills > 0 && line(t('repaidOnBills'), p.repaidOnBills)}
            {(p.owedToResidents > 0 || p.paidByResidents > 0 || p.repaidInCash > 0 || p.repaidOnBills > 0) && line(t('owedToResidents'), p.owedToResidents)}
            {p.overpaidToResidents > 0 && line(t('overpaidToResidents'), p.overpaidToResidents, theme.warnText)}
          </>
        ) : (
          <>
            {line(t('openingBalance'), f.openingBalance)}
            {line(t('collections'), f.collections, theme.creditText)}
            {line(t('expenses'), f.expenses, theme.warnText)}
            {total(t('closingBalance'), f.closingBalance)}
          </>
        )}
        {line(t('outstandingDues'), f.outstandingDues)}
        {advancesHeld !== undefined && line(t('advancesHeld'), advancesHeld)}
        {notes?.map((n) => n && <p key={n} className={theme.muted} style={{ margin: '0.4rem 0 0', fontSize: '0.85rem' }}>{n}</p>)}
      </div>
      {action && <div style={{ marginTop: '1rem' }}>{action}</div>}
    </div>
  )
}

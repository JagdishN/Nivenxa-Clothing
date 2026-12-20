import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatPeriodLabel } from '@/lib/living/format'
import { computeFinancialStatements, getPublishedStatements, isPeriodFinancialStatementLocked } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'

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
          {t('statements')}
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
              openingBalance={s.opening_balance}
              collections={s.collections}
              expenses={s.expenses}
              closingBalance={s.closing_balance}
              outstandingDues={s.outstanding_dues}
              note={s.outstanding_dues < 0 ? t('duesNetted') : undefined}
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

  const [computed, published] = await Promise.all([computeFinancialStatements(supabase, apartment), getPublishedStatements(supabase, apartment.id)])
  const publishedByPeriod = new Map(published.map((s) => [s.maintenance_month_id, s]))

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {t('statements')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('statementsManagerIntro')}
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {computed.map((s) => {
          const existing = publishedByPeriod.get(s.period.id)
          return (
            <StatementCard
              key={s.period.id}
              periodLabel={formatPeriodLabel(s.period.month, s.period.period_end, lang)}
              t={t}
              // a published statement is shown as it was published (its stored figures), never worked out again
              openingBalance={existing ? existing.opening_balance : s.openingBalance}
              collections={existing ? existing.collections : s.collections}
              expenses={existing ? existing.expenses : s.expenses}
              closingBalance={existing ? existing.closing_balance : s.closingBalance}
              outstandingDues={existing ? existing.outstanding_dues : s.outstandingDues}
              advancesHeld={s.advancesHeld}
              note={existing && existing.outstanding_dues < s.outstandingDues - 0.005 ? t('duesNetted') : undefined}
              footer={
                existing ? (
                  <span className={theme.pillOk}>{t('publishedLocked', { date: new Date(existing.published_at).toLocaleDateString(DATE_LOCALE[lang]) })}</span>
                ) : (
                  <span className={theme.pillBrass}>{t('notPublished')}</span>
                )
              }
              action={
                existing ? undefined : (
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

function StatementCard({
  periodLabel,
  t,
  openingBalance,
  collections,
  expenses,
  closingBalance,
  outstandingDues,
  advancesHeld,
  note,
  footer,
  action,
}: {
  periodLabel: string
  t: T<typeof LM>
  openingBalance: number
  collections: number
  expenses: number
  closingBalance: number
  outstandingDues: number
  /** Managers only: a resident cannot read other flats' advances. */
  advancesHeld?: number
  note?: string
  footer: ReactNode
  action?: ReactNode
}) {
  return (
    <div className={theme.card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '0.75rem' }}>
        <strong>{periodLabel}</strong>
        {footer}
      </div>
      <div className={homeStyles.billSummary}>
        <div className={homeStyles.billLine}>
          <span>{t('openingBalance')}</span>
          <span className={theme.num}>{formatCurrency(openingBalance)}</span>
        </div>
        <div className={homeStyles.billLine}>
          <span>{t('collections')}</span>
          <span className={`${theme.num} ${theme.creditText}`}>{formatCurrency(collections)}</span>
        </div>
        <div className={homeStyles.billLine}>
          <span>{t('expenses')}</span>
          <span className={`${theme.num} ${theme.warnText}`}>{formatCurrency(expenses)}</span>
        </div>
        <div className={homeStyles.billTotal}>
          <span>{t('closingBalance')}</span>
          <span className={theme.num}>{formatCurrency(closingBalance)}</span>
        </div>
        <div className={homeStyles.billLine}>
          <span>{t('outstandingDues')}</span>
          <span className={theme.num}>{formatCurrency(outstandingDues)}</span>
        </div>
        {advancesHeld !== undefined && (
          <div className={homeStyles.billLine}>
            <span>{t('advancesHeld')}</span>
            <span className={theme.num}>{formatCurrency(advancesHeld)}</span>
          </div>
        )}
        {note && <p className={theme.muted} style={{ margin: '0.4rem 0 0', fontSize: '0.85rem' }}>{note}</p>}
      </div>
      {action && <div style={{ marginTop: '1rem' }}>{action}</div>}
    </div>
  )
}

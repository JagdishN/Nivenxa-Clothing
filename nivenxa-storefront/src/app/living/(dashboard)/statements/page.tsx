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
import { navTitle } from '@/app/living/_ui/nav'
import Kit from '@/app/living/_ui/Kit'
import Link from 'next/link'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { FitPage, Grow } from '@/app/living/_ui/Views'
import SubjectIcon from '@/app/living/_ui/SubjectIcon'
import { Notice, StatusBadge } from '@/app/living/_ui/ui'
import { buttonClass } from '@/app/living/_ui/Button'
import st from './Statements.module.scss'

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
      <Kit><FillWhen on={statements.length === 0}>
        <PageTop title={navTitle(lang, 'statements')} helpInHead help={t('statementsResidentIntro')} />
        <div className={st.list} hidden={statements.length === 0}>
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
        </div>
        {statements.length === 0 ? <Grow><Empty fill icon="file" title={t('noStatementsTitle')} text={t('nothingPublished')} /></Grow> : null}
      </FillWhen></Kit>
    )
  }

  const [computed, published, position] = await Promise.all([computeFinancialStatements(supabase, apartment), getPublishedStatements(supabase, apartment.id), getCashPosition(supabase, apartment.id)])
  const review = new Map<string, StatementInReview>(position.inReview.map((s) => [s.statementId, s]))
  const publishedByPeriod = new Map(published.map((s) => [s.maintenance_month_id, s]))

  return (
    <Kit><FillWhen on={computed.length === 0}>
      <PageTop title={navTitle(lang, 'statements')} helpInHead help={t('statementsManagerIntro')} />
      {review.size > 0 && (
        <div role="status" className={st.alert}><Notice tone="warn">{t('reviewFirst', { n: review.size })}</Notice></div>
      )}

      <div className={st.list} hidden={computed.length === 0}>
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
                  <StatusBadge tone="ok">{t('publishedLocked', { date: new Date(existing.published_at).toLocaleDateString(DATE_LOCALE[lang]) })}</StatusBadge>
                ) : (
                  <StatusBadge tone="wait">{t('notPublished')}</StatusBadge>
                )
              }
              action={
                existing || review.size > 0 ? undefined : (
                  <form action={publishStatementAction.bind(null, s.period.id)}>
                    <button type="submit" className={buttonClass('secondary')}>
                      {t('publish')}
                    </button>
                  </form>
                )
              }
            />
          )
        })}
      </div>
      {/* nothing published yet: the shared empty state, centred in the content area (owner review of 10a, 23 Dec) */}
      {computed.length === 0 ? <Grow><Empty fill icon="file" title={t('noStatementsTitle')} text={t('noPublishedPeriods')}
        action={<Link href="/living/finance/billing" className={buttonClass('secondary')}>{t('goMonthlyBilling')}</Link>} /></Grow> : null}
    </FillWhen></Kit>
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
  // one statement in a white card (owner design, Reports, 23 Dec): the icon square, the period and its status label, then its lines as a table in the shared style. Every line and total as before.
  const line = (label: string, amount: number, tone = '') => (
    <tr>
      <th scope="row">{label}</th>
      <td className={`${st.num} ${tone}`}>{formatCurrency(amount)}</td>
    </tr>
  )
  const total = (label: string, amount: number) => (
    <tr className={st.total}>
      <th scope="row">{label}</th>
      <td className={st.num}>{formatCurrency(amount)}</td>
    </tr>
  )
  const p = f.parts
  return (
    <section className={st.card} aria-label={periodLabel}>
      <div className={st.head}>
        <SubjectIcon head subject="money" name="file" />
        <h2 className={st.title}>{periodLabel}</h2>
        <span className={st.badge}>{footer}</span>
      </div>
      <div className={st.wrap}><table className={st.table}>
        <caption className={st.sr}>{periodLabel}</caption>
        <tbody>
        {p ? (
          <>
            {/* the money: only what moved */}
            {line(t('openingCash'), f.openingBalance)}
            {line(t('collections'), f.collections, st.credit)}
            {line(t('paidFromAccount'), p.paidFromAccount, st.warn)}
            {p.repaidInCash > 0 && line(t('repaidInCash'), p.repaidInCash, st.warn)}
            {total(t('closingCash'), f.closingBalance)}
            {/* the expenses, each once, and what is owed */}
            {line(t('expensesOfPeriod'), f.expenses)}
            {p.paidByResidents > 0 && line(t('ofWhichResidents'), p.paidByResidents)}
            {p.repaidOnBills > 0 && line(t('repaidOnBills'), p.repaidOnBills)}
            {(p.owedToResidents > 0 || p.paidByResidents > 0 || p.repaidInCash > 0 || p.repaidOnBills > 0) && line(t('owedToResidents'), p.owedToResidents)}
            {p.overpaidToResidents > 0 && line(t('overpaidToResidents'), p.overpaidToResidents, st.warn)}
          </>
        ) : (
          <>
            {line(t('openingBalance'), f.openingBalance)}
            {line(t('collections'), f.collections, st.credit)}
            {line(t('expenses'), f.expenses, st.warn)}
            {total(t('closingBalance'), f.closingBalance)}
          </>
        )}
        {line(t('outstandingDues'), f.outstandingDues)}
        {advancesHeld !== undefined && line(t('advancesHeld'), advancesHeld)}
        </tbody>
      </table></div>
      {notes?.map((n) => n && <p key={n} className={st.note}>{n}</p>)}
      {action && <div className={st.action}>{action}</div>}
    </section>
  )
}

/** With nothing published the page fills the window so the empty state sits in the middle; a list of statements scrolls as a normal page. */
function FillWhen({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <FitPage>{children}</FitPage> : <>{children}</>
}

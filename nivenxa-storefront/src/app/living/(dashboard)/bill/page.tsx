import { currentFinanceMode } from '@/lib/living/lifecycle'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatBalanceMeaning, formatCurrency, formatMonthLabel, formatPaymentStatus, formatPeriodLabel } from '@/lib/living/format'
import { riseStreak } from '@/lib/living/billing'
import { computeBillForFlat, getBillHistoryForFlat, getCurrentMaintenancePeriod, getEffectiveSlabConfig, getFlats, getReadingHistory, getRelevantWaterMonth, getReimbursementBalanceForFlat } from '@/lib/living/queries'
import type { PaymentStatus } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE, waterFallbackText } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import { COMM } from '@/app/living/_ui/text/community'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

function disputeStatusPillClass(status: string): string {
  if (status === 'resolved') return theme.pillOk
  if (status === 'reviewed') return theme.pill
  return theme.pillBrass
}

/** Dispute status in the reader's language (the stored value is a code). */
function disputeStatusText(status: string, tc: ReturnType<typeof translator<typeof COMM>>): string {
  if (status === 'resolved') return tc('statusResolved')
  if (status === 'reviewed') return tc('statusReviewed')
  if (status === 'open') return tc('statusOpen')
  return status
}

function paymentStatusPillClass(status: PaymentStatus): string {
  if (status === 'paid') return theme.pillOk
  if (status === 'partial') return theme.pillBrass
  if (status === 'not_billed') return theme.pill
  return theme.pillFlag
}

async function setNoteAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['owner'])
  const lang = await getLang(), t = translator(LM, lang)
  const { error } = await supabase.rpc('living_set_reading_note', {
    p_reading_id: String(formData.get('reading_id')),
    p_note: String(formData.get('note') ?? '').trim() || null,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/bill')
  }
  await setLivingNotice(t('noteSaved'))
  redirect('/living/bill')
}

async function raiseDisputeAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['owner'])
  const lang = await getLang(), t = translator(LM, lang)
  const reason = String(formData.get('reason') ?? '').trim()
  if (!reason) {
    await setLivingError(t('addShortReason'))
    redirect('/living/bill')
  }

  const { error } = await supabase.rpc('living_raise_dispute', { p_reading_id: String(formData.get('reading_id')), p_reason: reason })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/bill')
  }
  await setLivingNotice(t('flaggedForReview'))
  redirect('/living/bill')
}

export default async function LivingBillPage() {
  // the new financial module bills this flat; the old figures here would disagree with the published bills
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/my-bills')
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(['owner']), getLang()])
  const t = translator(LM, lang), tc = translator(COMM, lang)
  const today = await getApartmentToday(supabase, apartment.id)

  if (!membership.flat_id) {
    return (
      <div className={theme.card}>
        <p className={theme.muted}>{t('notLinked')}</p>
      </div>
    )
  }

  const flats = await getFlats(supabase, apartment.id)
  const flat = flats.find((f) => f.id === membership.flat_id)
  if (!flat) redirect('/living/home')

  const currentPeriod = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const billMonth = getRelevantWaterMonth(currentPeriod, today)
  const [bill, history, slab, billHistory, reimbursementBalance] = await Promise.all([
    computeBillForFlat(supabase, apartment, flat, billMonth, { maintenanceMonth: currentPeriod }),
    getReadingHistory(supabase, flat.id, 6),
    getEffectiveSlabConfig(supabase, apartment.id, billMonth),
    getBillHistoryForFlat(supabase, apartment, flat),
    getReimbursementBalanceForFlat(supabase, apartment.id, flat.id),
  ])
  const pastBills = billHistory.filter((entry) => entry.period.id !== currentPeriod?.id)

  const streak = slab
    ? riseStreak(
        history.map((r) => ({ consumption_liters: r.current_reading !== null && r.previous_reading !== null ? r.current_reading - r.previous_reading : null })),
        slab.rise_threshold_percent
      )
    : 0

  const currentReading = history.find((r) => r.month === billMonth)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'myBills')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('myBillsIntro', { flat: flat.flat_no, month: formatMonthLabel(billMonth, lang) })}{' '}
        <Link href="/living/my-payments">{t('payments')}</Link>.
      </p>

      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <div className={homeStyles.billSummary}>
          <div className={homeStyles.billLine}>
            <span>
              {t('maintenanceShare')}
              {bill.maintenance_period && (
                <span className={theme.muted} style={{ display: 'block', fontSize: '0.78rem' }}>
                  {formatPeriodLabel(bill.maintenance_period.start, bill.maintenance_period.end, lang)}
                </span>
              )}
            </span>
            <span className={theme.num}>{formatCurrency(bill.maintenance_share)}</span>
          </div>
          <div className={homeStyles.billLine}>
            <span>
              {bill.water_is_fallback ? t('waterEstimated') : t('water')}
              {!bill.water_is_fallback && bill.water_consumption_liters !== null && bill.water_rate_per_1000l !== null && (
                <span className={theme.muted} style={{ display: 'block', fontSize: '0.78rem' }}>
                  {bill.water_billing_method === 'slab' ? (
                    <>
                      {bill.water_consumption_liters.toLocaleString('en-IN')}L — {bill.water_slab_calculation_method === 'whole_consumption' ? t('slabWhole') : t('slabProgressive')}
                      {bill.water_tier_breakdown && bill.water_tier_breakdown.length > 0 && (
                        <details style={{ marginTop: '0.25rem' }}>
                          <summary style={{ cursor: 'pointer' }}>{t('viewCalculation')}</summary>
                          {bill.water_tier_breakdown.map((tier, i) => (
                            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                              <span>
                                {tier.liters_billed.toLocaleString('en-IN')}L × {formatCurrency(tier.rate)}/1,000L ({tier.rate_multiplier}×)
                              </span>
                              <span>{formatCurrency(tier.amount)}</span>
                            </div>
                          ))}
                        </details>
                      )}
                    </>
                  ) : (
                    `${bill.water_consumption_liters.toLocaleString('en-IN')}L × ${formatCurrency(bill.water_rate_per_1000l)}/1,000L`
                  )}
                </span>
              )}
            </span>
            <span className={theme.num}>{formatCurrency(bill.water_charge)}</span>
          </div>
          {bill.water_manual_adjustment !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('waterAdjustment')}</span>
              <span className={theme.num}>{bill.water_manual_adjustment > 0 ? '+' : ''}{formatCurrency(bill.water_manual_adjustment)}</span>
            </div>
          )}
          <div className={homeStyles.billLine} style={{ fontWeight: 600 }}>
            <span>{t('currentCycleTotal')}</span>
            <span className={theme.num}>{formatCurrency(bill.current_period_total)}</span>
          </div>
          {bill.late_fee !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('lateFee')}</span>
              <span className={theme.num}>{formatCurrency(bill.late_fee)}</span>
            </div>
          )}
          {bill.previous_due !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('previousDue')}</span>
              <span className={theme.num}>{formatCurrency(bill.previous_due)}</span>
            </div>
          )}
          {bill.advance_payment !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('advancePayment')}</span>
              <span className={theme.num}>−{formatCurrency(bill.advance_payment)}</span>
            </div>
          )}
          {bill.reimbursement_credit !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('reimbursementAdjustment')}</span>
              <span className={theme.num}>−{formatCurrency(bill.reimbursement_credit)}</span>
            </div>
          )}
          <div className={homeStyles.billTotal}>
            <span>{t('totalDue')}</span>
            <span className={theme.num}>{formatCurrency(bill.total_due)}</span>
          </div>
          {bill.amount_paid !== 0 && (
            <div className={homeStyles.billLine}>
              <span>{t('paidSoFar')}</span>
              <span className={theme.num}>−{formatCurrency(bill.amount_paid)}</span>
            </div>
          )}
          <div className={homeStyles.billLine}>
            <span className={paymentStatusPillClass(bill.payment_status)}>{formatPaymentStatus(bill.payment_status, lang)}</span>
            <span className={theme.num}>{formatBalanceMeaning(bill.balance_remaining, reimbursementBalance, { audience: 'resident', lang })}</span>
          </div>
        </div>
        {reimbursementBalance > 0.005 && (
          <p className={theme.muted} style={{ marginTop: '0.75rem' }}>
            {t('separateFromBill')} <Link href="/living/my-account">{t('accountHistory')}</Link>.
          </p>
        )}
        {bill.water_fallback_reason && (
          <p className={homeStyles.statSub} style={{ marginTop: '0.75rem' }}>
            {waterFallbackText(bill.water_fallback_reason, lang)}
          </p>
        )}
      </div>

      {pastBills.length > 0 && (
        <div className={homeStyles.section}>
          <h2 className={homeStyles.sectionTitle}>{t('pastBills')}</h2>
          <div className={theme.card}>
            <div className={theme.tableScroll}>
              <table className={theme.table}>
                <thead>
                  <tr>
                    <th>{t('billingPeriod')}</th>
                    <th className={theme.num}>{t('maintenance')}</th>
                    <th className={theme.num}>{t('water')}</th>
                    <th className={theme.num}>{t('total')}</th>
                    <th>{t('status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pastBills.map(({ period, bill: pastBill }) => (
                    <tr key={period.id}>
                      <td>{formatPeriodLabel(period.month, period.period_end, lang)}</td>
                      <td className={theme.num}>{formatCurrency(pastBill.maintenance_share)}</td>
                      <td className={theme.num}>{formatCurrency(pastBill.water_charge)}</td>
                      <td className={theme.num}>{formatCurrency(pastBill.total_due)}</td>
                      <td>
                        <span className={paymentStatusPillClass(pastBill.payment_status)}>{formatPaymentStatus(pastBill.payment_status, lang)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {streak === 2 && (
        <div className={theme.alertInfo}>{t('usageRose2')}</div>
      )}
      {streak >= 3 && (
        <div className={theme.alert}>
          {t('usageRoseN', { n: streak })}
        </div>
      )}

      <div className={homeStyles.section}>
        <h2 className={homeStyles.sectionTitle}>{t('readingHistory')}</h2>
        <div className={theme.card}>
          <div className={theme.tableScroll}>
            <table className={theme.table}>
              <thead>
                <tr>
                  <th>{t('month')}</th>
                  <th className={theme.num}>{t('previous')}</th>
                  <th className={theme.num}>{t('current')}</th>
                  <th className={theme.num}>{t('consumption')}</th>
                  <th>{t('note')}</th>
                  <th>{t('status')}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((r) => {
                  const consumption = r.current_reading !== null && r.previous_reading !== null ? r.current_reading - r.previous_reading : null
                  return (
                    <tr key={r.id}>
                      <td>{formatMonthLabel(r.month, lang)}</td>
                      <td className={theme.num}>{r.previous_reading ?? '—'}</td>
                      <td className={theme.num}>{r.current_reading ?? '—'}</td>
                      <td className={theme.num}>{consumption !== null ? consumption.toLocaleString('en-IN') : '—'}</td>
                      <td>{r.owner_note ?? '—'}</td>
                      <td>
                        {r.flagged && <span className={theme.pillFlag}>{t('meterFlagged')}</span>}
                        {r.dispute && <span className={disputeStatusPillClass(r.dispute.status)}>{disputeStatusText(r.dispute.status, tc)}</span>}
                        {!r.flagged && !r.dispute && '—'}
                      </td>
                    </tr>
                  )
                })}
                {history.length === 0 && (
                  <tr>
                    <td colSpan={6} className={theme.muted}>
                      {t('noReadings')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {currentReading && (
        <div className={homeStyles.section}>
          <h2 className={homeStyles.sectionTitle}>{t('thisMonthReading')}</h2>
          <div className={theme.card} style={{ marginBottom: '1rem' }}>
            <form action={setNoteAction}>
              <input type="hidden" name="reading_id" value={currentReading.id} />
              <div className={theme.field}>
                <label className={theme.label} htmlFor="note">
                  {t('addNoteLabel')}
                </label>
                <input id="note" name="note" className={theme.input} defaultValue={currentReading.owner_note ?? ''} />
              </div>
              <button type="submit" className={theme.buttonGhost}>
                {t('saveNote')}
              </button>
            </form>
          </div>

          <div className={theme.card}>
            {currentReading.dispute ? (
              <>
                <p className={theme.muted}>
                  {t('flaggedOn', { date: new Date(currentReading.dispute.raised_at).toLocaleDateString(DATE_LOCALE[lang]), status: disputeStatusText(currentReading.dispute.status, tc) })}
                </p>
                <p style={{ marginTop: '0.5rem' }}>{currentReading.dispute.reason}</p>
                {currentReading.dispute.admin_response && (
                  <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                    {t('responseIs', { text: currentReading.dispute.admin_response })}
                  </p>
                )}
              </>
            ) : (
              <form action={raiseDisputeAction}>
                <input type="hidden" name="reading_id" value={currentReading.id} />
                <div className={theme.field}>
                  <label className={theme.label} htmlFor="reason">
                    {t('thinkWrong')}
                  </label>
                  <textarea id="reason" name="reason" className={theme.textarea} placeholder={t('shortReason')} />
                </div>
                <button type="submit" className={theme.buttonDanger}>
                  {t('flagForReview')}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  )
}

import Link from 'next/link'
import { readView } from '@/lib/living/api/finance'
import { formatCurrency } from '@/lib/living/format'
import { getLang, makeT, LOCALE } from '@/lib/living/i18n'
import LanguagePicker from '../LanguagePicker'
import type { requireMembership } from '@/lib/living/auth'
import theme from '../../LivingTheme.module.scss'
import styles from '../Home.module.scss'
import ownerStyles from './OwnerHome.module.scss'

// The resident's "what do I owe / have I paid" card when the new financial module is on. Every figure comes from the database view biz_v_flat_money_summary
// (published bills, the ledger, confirmed payments, receipts and deposits); this page adds nothing up itself, so it cannot disagree with the bills.
// The view keeps apart what must never be added together: this month's bill, earlier months still unpaid, other amounts owed, and the total owed (the
// ledger balance, which is the sum of those three). An advance, money owed back to the flat and refundable deposits are shown on their own, never subtracted again.
type Row = Record<string, string | number | boolean | null>
const n = (x: unknown) => Number(x ?? 0)

export default async function ResidentMoneyHero({ supabase, apartmentId, flatId }: { supabase: Awaited<ReturnType<typeof requireMembership>>['supabase']; apartmentId: string; flatId: string }) {
  const lang = await getLang(), t = makeT(lang)
  const date = (x: unknown) => (x ? new Date(String(x).slice(0, 10) + 'T00:00:00').toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' }) : '')
  const monthLabel = (x: unknown) => new Date(String(x).slice(0, 7) + '-01T00:00:00').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' })
  const [sv, pv] = await Promise.all([
    readView(supabase, 'flatMoneySummary', apartmentId, { flat_id: flatId }),
    readView(supabase, 'paymentHistory', apartmentId, { flat_id: flatId }, { order: 'paid_date' }),
  ])
  const s = sv.ok ? ((sv.value as Row[])[0] ?? null) : null
  if (!s) {
    return (
      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <p className={theme.muted}>{t('notAvailable')}</p>
      </div>
    )
  }
  const payments = (pv.ok ? (pv.value as Row[]) : []).filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment').sort((a, b) => String(b.paid_date).localeCompare(String(a.paid_date))).slice(0, 3)
  const owed = n(s.total_outstanding)
  const receipt = s.last_receipt_id ? `/api/v1/living/finance/apartments/${apartmentId}/export/receipt?receipt=${s.last_receipt_id}&format=pdf` : null
  const heldForYou: [string, number, string][] = [
    [t('advanceHeld'), n(s.advance_available), t('advanceHint')],
    [t('owedBack'), n(s.owed_to_flat), t('owedBackHint')],
    [t('depositsHeld'), n(s.deposits_held), t('depositsHint')],
  ]
  const held = heldForYou.filter(([, v]) => v > 0)

  return (
    <>
      <LanguagePicker current={lang} label={t('language')} />
      {owed <= 0 ? (
        <div className={`${theme.card} ${ownerStyles.heroPaid}`} style={{ marginBottom: '1.5rem' }}>
          <span className={ownerStyles.paidBadge}>{t('nothingOwed')}</span>
          {s.current_month ? <span className={ownerStyles.paidAmount}>{monthLabel(s.current_month)}: {formatCurrency(n(s.current_billed))}</span> : <span className={ownerStyles.paidMeta}>{t('noBillYet')}</span>}
          {s.last_payment_date ? <span className={ownerStyles.paidMeta}>{t('lastPayment', { amount: formatCurrency(n(s.last_payment_amount)), date: date(s.last_payment_date) })}</span> : null}
          {receipt ? <a href={receipt} className={theme.buttonGhost}>{t('receipt', { no: String(s.last_receipt_no ?? '') })}</a> : null}
        </div>
      ) : (
        <div className={`${theme.card} ${n(s.current_paid) > 0 ? ownerStyles.heroPartial : ownerStyles.hero}`} style={{ marginBottom: '1.5rem' }}>
          <div className={ownerStyles.heroLabel}>{t('totalYouOwe')}</div>
          <div className={ownerStyles.heroAmount}>{formatCurrency(owed)}</div>
          {n(s.overdue_bills) > 0 ? <div className={ownerStyles.heroPeriod}>{t('billsOverdue', { n: n(s.overdue_bills) })}</div> : s.current_due_date ? <div className={ownerStyles.heroPeriod}>{t('dueBy', { date: date(s.current_due_date) })}</div> : null}

          <div className={ownerStyles.heroBreakdown}>
            {s.current_month ? (
              <>
                <div className={ownerStyles.heroLine}><span>{t('monthBill', { month: monthLabel(s.current_month) })}</span><span className={theme.num}>{formatCurrency(n(s.current_billed))}</span></div>
                {n(s.current_paid) > 0 ? <div className={ownerStyles.heroLine}><span>{t('paidForBill')}</span><span className={theme.num}>−{formatCurrency(n(s.current_paid))}</span></div> : null}
                <div className={ownerStyles.heroLine}><span>{t('stillOwedBill')}</span><span className={theme.num}>{formatCurrency(n(s.current_outstanding))}</span></div>
              </>
            ) : null}
            {n(s.previous_outstanding) !== 0 ? <div className={ownerStyles.heroLine}><span>{t('earlierUnpaid', { n: n(s.previous_bills_unpaid) })}</span><span className={theme.num}>{formatCurrency(n(s.previous_outstanding))}</span></div> : null}
            {n(s.other_outstanding) !== 0 ? <div className={ownerStyles.heroLine}><span>{n(s.other_outstanding) < 0 ? t('otherCredited') : t('otherOwed')}</span><span className={theme.num}>{formatCurrency(n(s.other_outstanding))}</span></div> : null}
            {s.late_charges_in_use ? <div className={ownerStyles.heroLine}><span>{t('lateCharges')}</span><span className={theme.num}>{formatCurrency(n(s.late_charges))}</span></div> : null}
            <div className={ownerStyles.heroTotal}><span>{t('totalYouOwe')}</span><span className={theme.num}>{formatCurrency(owed)}</span></div>
          </div>

          <div className={ownerStyles.heroActions}>
            <Link href="/living/finance/payments" className={theme.button}>{t('payments')}</Link>
            <Link href="/living/finance/ledger" className={theme.buttonGhost}>{t('accountHistory')}</Link>
          </div>
        </div>
      )}

      {held.length > 0 ? (
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>{t('heldForYou')}</h2>
          <div className={theme.card}>
            {held.map(([label, v, hint]) => (
              <div key={label} className={ownerStyles.heroLine} style={{ alignItems: 'baseline' }}>
                <span>{label}<span className={ownerStyles.paidMeta} style={{ display: 'block', fontSize: '0.75rem' }}>{hint}</span></span>
                <span className={theme.num}>{formatCurrency(v)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('recentPayments')}</h2>
        {payments.length > 0 ? (
          <div className={ownerStyles.activityList}>
            {payments.map((p) => (
              <div key={String(p.payment_id)} className={ownerStyles.activityRow}>
                <span className={ownerStyles.activityIcon}>{p.status === 'posted' ? '✓' : '↺'}</span>
                <div className={ownerStyles.activityBody}>
                  <span>{p.status === 'posted' ? t('paymentReceived') : t('paymentReversed')} — {date(p.paid_date)}</span>
                  <span className={ownerStyles.activityAmount}>{formatCurrency(n(p.amount))}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className={theme.muted}>{t('noPayments')}</p>
        )}
        <p className={theme.muted} style={{ marginTop: '0.5rem' }}>{t('totalConfirmed', { amount: formatCurrency(n(s.payments_confirmed)) })}</p>
      </div>
    </>
  )
}

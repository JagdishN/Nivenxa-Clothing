import Link from 'next/link'
import { readView } from '@/lib/living/api/finance'
import { formatCurrency, formatMonthLabel } from '@/lib/living/format'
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
const date = (x: unknown) => (x ? new Date(String(x) + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '')

export default async function ResidentMoneyHero({ supabase, apartmentId, flatId }: { supabase: Awaited<ReturnType<typeof requireMembership>>['supabase']; apartmentId: string; flatId: string }) {
  const [sv, pv] = await Promise.all([
    readView(supabase, 'flatMoneySummary', apartmentId, { flat_id: flatId }),
    readView(supabase, 'paymentHistory', apartmentId, { flat_id: flatId }, { order: 'paid_date' }),
  ])
  const s = sv.ok ? ((sv.value as Row[])[0] ?? null) : null
  if (!s) {
    return (
      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <p className={theme.muted}>Your flat&rsquo;s bills are not available yet. If this does not change after your apartment publishes its first bill, ask your admin.</p>
      </div>
    )
  }
  const payments = (pv.ok ? (pv.value as Row[]) : []).filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment').sort((a, b) => String(b.paid_date).localeCompare(String(a.paid_date))).slice(0, 3)
  const owed = n(s.total_outstanding)
  const receipt = s.last_receipt_id ? `/api/v1/living/finance/apartments/${apartmentId}/export/receipt?receipt=${s.last_receipt_id}&format=pdf` : null
  const heldForYou: [string, number, string][] = [
    ['Advance held for your next bills', n(s.advance_available), 'Money you paid ahead. It is used for your next bills; it is not subtracted from the amount above again.'],
    ['Owed back to your flat', n(s.owed_to_flat), 'Money you spent for the apartment that has not been repaid or used for a bill yet.'],
    ['Refundable deposits held', n(s.deposits_held), 'Deposits the apartment holds for you. They are returned to you, not used for bills.'],
  ]
  const held = heldForYou.filter(([, v]) => v > 0)

  return (
    <>
      {owed <= 0 ? (
        <div className={`${theme.card} ${ownerStyles.heroPaid}`} style={{ marginBottom: '1.5rem' }}>
          <span className={ownerStyles.paidBadge}>✓ Nothing owed</span>
          {s.current_month ? <span className={ownerStyles.paidAmount}>{formatMonthLabel(String(s.current_month))}: {formatCurrency(n(s.current_billed))}</span> : <span className={ownerStyles.paidMeta}>No bill has been published for your flat yet.</span>}
          {s.last_payment_date ? <span className={ownerStyles.paidMeta}>Last payment {formatCurrency(n(s.last_payment_amount))} on {date(s.last_payment_date)}</span> : null}
          {receipt ? <a href={receipt} className={theme.buttonGhost}>Receipt {String(s.last_receipt_no ?? '')}</a> : null}
        </div>
      ) : (
        <div className={`${theme.card} ${n(s.current_paid) > 0 ? ownerStyles.heroPartial : ownerStyles.hero}`} style={{ marginBottom: '1.5rem' }}>
          <div className={ownerStyles.heroLabel}>Total you owe</div>
          <div className={ownerStyles.heroAmount}>{formatCurrency(owed)}</div>
          {n(s.overdue_bills) > 0 ? <div className={ownerStyles.heroPeriod}>{n(s.overdue_bills)} bill{n(s.overdue_bills) === 1 ? ' is' : 's are'} past the due date</div> : s.current_due_date ? <div className={ownerStyles.heroPeriod}>Due by {date(s.current_due_date)}</div> : null}

          <div className={ownerStyles.heroBreakdown}>
            {s.current_month ? (
              <>
                <div className={ownerStyles.heroLine}><span>{formatMonthLabel(String(s.current_month))} bill</span><span className={theme.num}>{formatCurrency(n(s.current_billed))}</span></div>
                {n(s.current_paid) > 0 ? <div className={ownerStyles.heroLine}><span>Paid or credited for that bill</span><span className={theme.num}>−{formatCurrency(n(s.current_paid))}</span></div> : null}
                <div className={ownerStyles.heroLine}><span>Still owed for that bill</span><span className={theme.num}>{formatCurrency(n(s.current_outstanding))}</span></div>
              </>
            ) : null}
            {n(s.previous_outstanding) !== 0 ? <div className={ownerStyles.heroLine}><span>Earlier months still unpaid ({n(s.previous_bills_unpaid)} bill{n(s.previous_bills_unpaid) === 1 ? '' : 's'})</span><span className={theme.num}>{formatCurrency(n(s.previous_outstanding))}</span></div> : null}
            {n(s.other_outstanding) !== 0 ? <div className={ownerStyles.heroLine}><span>Other amounts{n(s.other_outstanding) < 0 ? ' credited' : ' owed'} (adjustments, opening balance)</span><span className={theme.num}>{formatCurrency(n(s.other_outstanding))}</span></div> : null}
            {s.late_charges_in_use ? <div className={ownerStyles.heroLine}><span>Late charges</span><span className={theme.num}>{formatCurrency(n(s.late_charges))}</span></div> : null}
            <div className={ownerStyles.heroTotal}><span>Total you owe</span><span className={theme.num}>{formatCurrency(owed)}</span></div>
          </div>

          <div className={ownerStyles.heroActions}>
            <Link href="/living/finance/payments" className={theme.button}>Payments</Link>
            <Link href="/living/finance/ledger" className={theme.buttonGhost}>Account history</Link>
          </div>
        </div>
      )}

      {held.length > 0 ? (
        <div className={styles.section}>
          <h2 className={styles.sectionTitle}>Held for you</h2>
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
        <h2 className={styles.sectionTitle}>Recent payments</h2>
        {payments.length > 0 ? (
          <div className={ownerStyles.activityList}>
            {payments.map((p) => (
              <div key={String(p.payment_id)} className={ownerStyles.activityRow}>
                <span className={ownerStyles.activityIcon}>{p.status === 'posted' ? '✓' : '↺'}</span>
                <div className={ownerStyles.activityBody}>
                  <span>{p.status === 'posted' ? 'Payment received' : 'Payment reversed'} — {date(p.paid_date)}</span>
                  <span className={ownerStyles.activityAmount}>{formatCurrency(n(p.amount))}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className={theme.muted}>No payments recorded yet.</p>
        )}
        <p className={theme.muted} style={{ marginTop: '0.5rem' }}>Total payments confirmed: {formatCurrency(n(s.payments_confirmed))}</p>
      </div>
    </>
  )
}

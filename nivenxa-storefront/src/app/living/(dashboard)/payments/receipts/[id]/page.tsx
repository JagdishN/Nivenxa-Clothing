import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { formatCurrency, formatPaymentMethod, waNumberFor } from '@/lib/living/format'
import { getPaymentById } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import theme from '../../../../LivingTheme.module.scss'
import PrintButton from '../../../PrintButton'
import styles from './Receipt.module.scss'

export default async function LivingReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(LM, lang)
  const payment = await getPaymentById(supabase, apartment.id, id)
  if (!payment) notFound()
  if (membership.role === 'owner' && payment.flat_id !== membership.flat_id) notFound()

  const backHref = membership.role === 'owner' ? '/living/my-payments' : '/living/payments'
  const { flat } = payment
  const dateLabel = new Date(payment.payment_date).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric' })

  const waText = [
    `${t('waReceipt')}${payment.receipt_no ? ` — ${payment.receipt_no}` : ''}`,
    `${t('waFlat', { flat: flat.flat_no })}${flat.owner_name ? ` · ${flat.owner_name}` : ''}`,
    t('waAmount', { amount: formatCurrency(payment.amount) }),
    t('waDate', { date: dateLabel }),
    t('waMethod', { method: formatPaymentMethod(payment.method, lang) }),
    apartment.name,
  ].join('\n')
  const waNumber = waNumberFor(flat.owner_contact)
  const waHref = `https://wa.me/${waNumber ?? ''}?text=${encodeURIComponent(waText)}`

  return (
    <div className={styles.sheet}>
      <p className={`${theme.muted} ${styles.noPrint}`} style={{ marginBottom: '1rem' }}>
        <Link href={backHref} className={theme.muted}>
          {t('backToPayments')}
        </Link>
      </p>

      <div className={theme.card}>
        <div className={styles.badge}>
          <span aria-hidden="true">✓</span> {t('paymentRecorded')}
        </div>

        <div className={styles.receiptNo}>{payment.receipt_no ?? t('noReceiptNo')}</div>
        <div className={styles.amount}>{formatCurrency(payment.amount)}</div>

        <div className={styles.rows}>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{t('apartment')}</span>
            <span>{apartment.name}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{t('flat')}</span>
            <span>{flat.flat_no}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{t('resident')}</span>
            <span>{flat.owner_name ?? '—'}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{t('date')}</span>
            <span>{dateLabel}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.rowLabel}>{t('method')}</span>
            <span>{formatPaymentMethod(payment.method, lang)}</span>
          </div>
          {payment.reference_note && (
            <div className={styles.row}>
              <span className={styles.rowLabel}>{t('reference')}</span>
              <span>{payment.reference_note}</span>
            </div>
          )}
        </div>

        <div className={`${styles.actions} ${styles.noPrint}`}>
          <PrintButton className={theme.buttonGhost} />
          <a href={waHref} target="_blank" rel="noopener noreferrer" className={theme.buttonGhost}>
            {t('shareWhatsApp')}
          </a>
        </div>
      </div>
    </div>
  )
}

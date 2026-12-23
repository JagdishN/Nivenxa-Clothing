import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { RES } from '@/app/living/_ui/text/resident'
import { formatCurrency, formatPaymentMethod } from '@/lib/living/format'
import { getAllPaymentsForFlat, getFlats } from '@/lib/living/queries'
import theme from '../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

export default async function LivingMyPaymentsPage() {
  // the new financial module bills this flat; the old figures here would disagree with the published bills
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/payments')
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(['owner']), getLang()])
  const t = translator(RES, lang)

  const flats = membership.flat_id ? await getFlats(supabase, apartment.id) : []
  const flat = flats.find((f) => f.id === membership.flat_id)
  if (!flat) {
    return (
      <div className={theme.card}>
        <p className={theme.muted}>{t('notLinked')}</p>
      </div>
    )
  }

  const payments = await getAllPaymentsForFlat(supabase, apartment.id, flat.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'myPayments')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('paymentsIntro', { flat: flat.flat_no })}
      </p>

      <div className={theme.card}>
        <div className={theme.tableScroll}>
          <table className={theme.table}>
            <thead>
              <tr>
                <th>{t('date')}</th>
                <th className={theme.num}>{t('amount')}</th>
                <th>{t('method')}</th>
                <th>{t('reference')}</th>
                <th>{t('receipt')}</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{new Date(p.payment_date).toLocaleDateString('en-IN')}</td>
                  <td className={theme.num}>{formatCurrency(p.amount)}</td>
                  <td>{formatPaymentMethod(p.method, lang)}</td>
                  <td>{p.reference_note ?? '—'}</td>
                  <td>
                    <Link href={`/living/payments/receipts/${p.id}`}>{p.receipt_no ?? t('view')}</Link>
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr>
                  <td colSpan={5} className={theme.muted}>
                    {t('noPayments')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}

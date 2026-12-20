import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { formatReceiptNumber } from '@/lib/living/billing'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatPaymentMethod, formatPaymentStatus } from '@/lib/living/format'
import { computeBillForFlat, getBillableFlats, getCurrentMaintenancePeriod, getFlats, getPaymentsForPeriod, getRelevantWaterMonth } from '@/lib/living/queries'
import type { PaymentMethod, PaymentStatus } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { LM } from '@/app/living/_ui/text/legacyMoney'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import Tabs from '../Tabs'
import { getApartmentToday } from '@/lib/living/today'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']

function statusPillClass(status: PaymentStatus): string {
  if (status === 'paid') return theme.pillOk
  if (status === 'partial') return theme.pillBrass
  if (status === 'not_billed') return theme.pill
  return theme.pillFlag
}

async function recordPaymentAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LM, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) {
    await setLivingError(t('startPeriodFirst'))
    redirect('/living/payments')
  }

  const flatId = String(formData.get('flat_id') ?? '')
  const amount = Number(formData.get('amount') ?? 0)
  const paymentDate = String(formData.get('payment_date') ?? '').trim()
  const method = String(formData.get('method') ?? 'other')
  const referenceNote = String(formData.get('reference_note') ?? '').trim()

  if (!flatId) {
    await setLivingError(t('pickFlat'))
    redirect('/living/payments')
  }
  if (!amount || amount <= 0) {
    await setLivingError(t('amountAboveZero'))
    redirect('/living/payments')
  }
  if (!paymentDate) {
    await setLivingError(t('pickPaymentDate'))
    redirect('/living/payments')
  }
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
    await setLivingError(t('invalidMethod'))
    redirect('/living/payments')
  }

  const { data: flat } = await supabase.from('living_flats').select('id, flat_no').eq('id', flatId).eq('apartment_id', apartment.id).maybeSingle()
  if (!flat) {
    await setLivingError(t('flatNotFound'))
    redirect('/living/payments')
  }

  // Per-flat-per-month running count — e.g. this flat's 2nd payment in
  // September gets sequence 2, regardless of how many other flats paid.
  const [year, monthNum] = paymentDate.split('-')
  const monthStart = `${year}-${monthNum}-01`
  const nextMonth = new Date(Number(year), Number(monthNum), 1).toISOString().slice(0, 10)
  const { count } = await supabase
    .from('living_payments')
    .select('id', { count: 'exact', head: true })
    .eq('apartment_id', apartment.id)
    .eq('flat_id', flatId)
    .gte('payment_date', monthStart)
    .lt('payment_date', nextMonth)
  const receiptNo = formatReceiptNumber(paymentDate, flat.flat_no, (count ?? 0) + 1)

  const { data: payment, error } = await supabase
    .from('living_payments')
    .insert({
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      flat_id: flatId,
      amount,
      payment_date: paymentDate,
      method,
      reference_note: referenceNote || null,
      receipt_no: receiptNo,
      recorded_by: userId,
    })
    .select('id')
    .single()
  if (error || !payment) {
    await setLivingError(error?.message ? dbErrorText(error.message, lang) : t('couldNotRecordPayment'))
    redirect('/living/payments')
  }
  await setLivingNotice(t('paymentRecordedNotice'))
  redirect(`/living/payments/receipts/${payment.id}`)
}

async function deletePaymentAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LM, lang)
  const { error } = await supabase.from('living_payments').delete().eq('id', id).eq('apartment_id', apartment.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/payments')
  }
  await setLivingNotice(t('paymentRemoved'))
  redirect('/living/payments')
}

export default async function LivingPaymentsPage() {
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/payments')
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LM, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const todayIso = await getApartmentToday(supabase, apartment.id)
  const month = getRelevantWaterMonth(current, todayIso)
  const allFlats = await getFlats(supabase, apartment.id)
  const flats = getBillableFlats(allFlats)

  const rows = current
    ? await Promise.all(
        flats.map(async (flat) => ({
          flat,
          bill: await computeBillForFlat(supabase, apartment, flat, month, { allFlats, maintenanceMonth: current }),
        }))
      )
    : []
  const payments = current ? await getPaymentsForPeriod(supabase, current.id) : []
  const flatById = new Map(flats.map((f) => [f.id, f]))

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {t('payments')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('paymentsIntro')}
      </p>

      {!current ? (
        <div className={theme.card}>
          <p className={theme.muted}>{t('startPeriodFirst')}</p>
        </div>
      ) : (
        <Tabs
          tabs={[
            {
              id: 'overview',
              label: t('overview'),
              content: (
                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('flat')}</th>
                          <th className={theme.num}>{t('totalDue')}</th>
                          <th className={theme.num}>{t('paid')}</th>
                          <th className={theme.num}>{t('balance')}</th>
                          <th>{t('status')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(({ flat, bill }) => (
                          <tr key={flat.id}>
                            <td>{flat.flat_no}</td>
                            <td className={theme.num}>{formatCurrency(bill.total_due)}</td>
                            <td className={theme.num}>{formatCurrency(bill.amount_paid)}</td>
                            <td className={theme.num}>{formatCurrency(bill.balance_remaining)}</td>
                            <td>
                              <span className={statusPillClass(bill.payment_status)}>{formatPaymentStatus(bill.payment_status, lang)}</span>
                            </td>
                          </tr>
                        ))}
                        {rows.length === 0 && (
                          <tr>
                            <td colSpan={5} className={theme.muted}>
                              {t('noBillableFlats')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ),
            },
            {
              id: 'record',
              label: t('recordPayment'),
              content: (
                <div className={theme.card}>
                  <form action={recordPaymentAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="flat_id">
                        {t('flat')}
                      </label>
                      <select id="flat_id" name="flat_id" className={theme.select} required defaultValue="">
                        <option value="" disabled>
                          {t('selectFlat')}
                        </option>
                        {flats.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.flat_no}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="amount">
                        {t('amount')}
                      </label>
                      <input id="amount" name="amount" type="number" step="0.01" min="0.01" className={theme.input} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="payment_date">
                        {t('date')}
                      </label>
                      <input id="payment_date" name="payment_date" type="date" className={theme.input} defaultValue={todayIso} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="method">
                        {t('method')}
                      </label>
                      <select id="method" name="method" className={theme.select} defaultValue="upi">
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {formatPaymentMethod(m, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                      <label className={theme.label} htmlFor="reference_note">
                        {t('referenceOptional')}
                      </label>
                      <input id="reference_note" name="reference_note" className={theme.input} placeholder={t('referenceExample')} />
                    </div>
                    <button type="submit" className={theme.button}>
                      {t('recordPayment')}
                    </button>
                  </form>
                </div>
              ),
            },
            {
              id: 'log',
              label: t('log'),
              badge: payments.length,
              content: (
                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('date')}</th>
                          <th>{t('flat')}</th>
                          <th className={theme.num}>{t('amount')}</th>
                          <th>{t('method')}</th>
                          <th>{t('reference')}</th>
                          <th>{t('receipt')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td>{new Date(p.payment_date).toLocaleDateString(DATE_LOCALE[lang])}</td>
                            <td>{flatById.get(p.flat_id)?.flat_no ?? '—'}</td>
                            <td className={theme.num}>{formatCurrency(p.amount)}</td>
                            <td>{formatPaymentMethod(p.method, lang)}</td>
                            <td>{p.reference_note ?? '—'}</td>
                            <td>
                              <Link href={`/living/payments/receipts/${p.id}`}>{p.receipt_no ?? t('view')}</Link>
                            </td>
                            <td>
                              <ConfirmSubmitButton
                                formAction={deletePaymentAction.bind(null, p.id)}
                                confirmMessage={t('deletePaymentConfirm')}
                                className={theme.iconButtonDanger}
                                title={t('deletePayment')}
                              >
                                <MaterialIcon name="delete" size={20} />
                              </ConfirmSubmitButton>
                            </td>
                          </tr>
                        ))}
                        {payments.length === 0 && (
                          <tr>
                            <td colSpan={7} className={theme.muted}>
                              {t('noPaymentsPeriod')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ),
            },
          ]}
        />
      )}
    </>
  )
}

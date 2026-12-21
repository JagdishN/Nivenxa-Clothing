import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { formNumber } from '@/lib/living/formNumber'
import { isApartmentId } from '@/lib/living/apartmentContextRules'
import { readOne, writeProblem } from '@/lib/living/readOrFail'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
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
import { navTitle } from '@/app/living/_ui/nav'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']

function statusPillClass(status: PaymentStatus): string {
  if (status === 'paid') return theme.pillOk
  if (status === 'partial') return theme.pillBrass
  if (status === 'not_billed') return theme.pill
  return theme.pillFlag
}

/**
 * One payment. The receipt number is given by the database, in the same step (RV-07). The form sends an id for this one entry: when it is sent again because no answer came, the database refuses the second
 * one and the receipt of the first is shown. The values stay in the form until the payment is really recorded (KeepForm).
 */
async function recordPaymentAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LM, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) return { error: t('startPeriodFirst') }

  const flatId = String(formData.get('flat_id') ?? '')
  const amount = formNumber(formData, 'amount')
  const paymentDate = String(formData.get('payment_date') ?? '').trim()
  const method = String(formData.get('method') ?? 'other')
  const referenceNote = String(formData.get('reference_note') ?? '').trim() || null
  const requestId = String(formData.get('request_id') ?? '')

  if (!flatId) return { error: t('pickFlat') }
  if (amount === null || amount <= 0) return { error: t('amountAboveZero') }
  if (!paymentDate) return { error: t('pickPaymentDate') }
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) return { error: t('invalidMethod') }
  if (!isApartmentId(requestId)) return { error: t('couldNotRecordPayment') }

  const flat = readOne(await supabase.from('living_flats').select('id').eq('id', flatId).eq('apartment_id', apartment.id).maybeSingle(), 'the flat')
  if (!flat) return { error: t('flatNotFound') }

  const { data: payment, error } = await supabase
    .from('living_payments')
    .insert({
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      flat_id: flatId,
      amount,
      payment_date: paymentDate,
      method,
      reference_note: referenceNote,
      recorded_by: userId,
      request_id: requestId,
    })
    .select('id')
    .single()
  if (error?.code === '23505') {
    const earlier = readOne(await supabase.from('living_payments').select('id, flat_id, amount, payment_date, method, reference_note').eq('apartment_id', apartment.id).eq('request_id', requestId).maybeSingle(), 'the payment')
    if (!earlier) return { error: dbErrorText(error.message, lang) }
    const same = earlier.flat_id === flatId && Number(earlier.amount) === amount && earlier.payment_date === paymentDate && earlier.method === method && (earlier.reference_note ?? null) === referenceNote
    if (!same) return { error: t('recordedWithOtherValues', { amount: formatCurrency(Number(earlier.amount)) }) }
    await setLivingNotice(t('alreadyRecorded'))
    redirect(`/living/payments/receipts/${earlier.id}`)
  }
  if (error || !payment) return { error: error?.message ? dbErrorText(error.message, lang) : t('couldNotRecordPayment') }
  await setLivingNotice(t('paymentRecordedNotice'))
  redirect(`/living/payments/receipts/${payment.id}`)
}

async function deletePaymentAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LM, lang)
  const problem = writeProblem(await supabase.from('living_payments').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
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
        {navTitle(lang, 'payments')}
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
                  <KeepForm emptyAfter action={recordPaymentAction} once="request_id" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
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
                  </KeepForm>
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

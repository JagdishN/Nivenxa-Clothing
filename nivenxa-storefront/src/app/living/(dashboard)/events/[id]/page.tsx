import { writeError } from '@/lib/living/readOrFail'
import { notFound } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatPaymentMethod } from '@/lib/living/format'
import { getBillableFlats, getEvent, getEventCollections, getEventExpenses, getFlats, sumEventCollections, sumEventExpenses } from '@/lib/living/queries'
import type { PaymentMethod } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../../ConfirmSubmitButton'
import RecordCollectionsForm from './RecordCollectionsForm'
import MaterialIcon from '../../../MaterialIcon'
import theme from '../../../LivingTheme.module.scss'
import homeStyles from '../../Home.module.scss'
import Tabs from '../../Tabs'
import { getApartmentToday } from '@/lib/living/today'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']

/**
 * One row per billable flat, only for the ones an Admin actually filled an
 * amount in for (rows left at 0/blank are silently skipped, not errored —
 * not every flat necessarily pays into every event). Date and reference
 * note are shared across the whole batch; amount and method are per-flat.
 */
async function recordCollectionsForFlatsAction(eventId: string, formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const flats = getBillableFlats(await getFlats(supabase, apartment.id))
  const lang = await getLang(), t = translator(COMM, lang)

  const collectedDate = String(formData.get('collected_date') ?? '').trim()
  if (!collectedDate) {
    await setLivingError(t('pickDate'))
    return
  }
  const referenceNote = String(formData.get('reference_note') ?? '').trim()

  const rows = flats
    .map((flat) => {
      const amount = Number(formData.get(`amount_${flat.id}`) ?? 0)
      const method = String(formData.get(`method_${flat.id}`) ?? 'cash')
      return { flat, amount, method: PAYMENT_METHODS.includes(method as PaymentMethod) ? method : 'cash' }
    })
    .filter((row) => row.amount > 0)

  if (rows.length === 0) {
    await setLivingError(t('needOneAmount'))
    return
  }

  const { error } = await supabase.from('living_event_collections').insert(
    rows.map((row) => ({
      apartment_id: apartment.id,
      event_id: eventId,
      flat_id: row.flat.id,
      amount: row.amount,
      collected_date: collectedDate,
      method: row.method,
      reference_note: referenceNote || null,
      recorded_by: userId,
    }))
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('collectionsRecorded', { n: rows.length }))
}

async function recordCollectionAction(eventId: string, formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)

  const amount = Number(formData.get('amount') ?? 0)
  const collectedDate = String(formData.get('collected_date') ?? '').trim()
  const contributorName = String(formData.get('contributor_name') ?? '').trim()
  const flatId = String(formData.get('flat_id') ?? '').trim()
  const method = String(formData.get('method') ?? 'cash')
  const referenceNote = String(formData.get('reference_note') ?? '').trim()

  if (!amount || amount <= 0) {
    await setLivingError(t('needPositive'))
    return
  }
  if (!collectedDate) {
    await setLivingError(t('pickDate'))
    return
  }
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
    await setLivingError(t('invalidMethod'))
    return
  }

  const { error } = await supabase.from('living_event_collections').insert({
    apartment_id: apartment.id,
    event_id: eventId,
    amount,
    collected_date: collectedDate,
    contributor_name: contributorName || null,
    flat_id: flatId || null,
    method,
    reference_note: referenceNote || null,
    recorded_by: userId,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('collectionRecorded'))
}

async function deleteCollectionAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_event_collections').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('collectionRemoved'))
}

async function recordExpenseAction(eventId: string, formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)

  const description = String(formData.get('description') ?? '').trim()
  const amount = Number(formData.get('amount') ?? 0)
  const expenseDate = String(formData.get('expense_date') ?? '').trim()
  const paidTo = String(formData.get('paid_to') ?? '').trim()
  const method = String(formData.get('method') ?? 'cash')
  const referenceNote = String(formData.get('reference_note') ?? '').trim()

  if (!description) {
    await setLivingError(t('needExpenseDescription'))
    return
  }
  if (!amount || amount <= 0) {
    await setLivingError(t('needPositive'))
    return
  }
  if (!expenseDate) {
    await setLivingError(t('pickDate'))
    return
  }
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
    await setLivingError(t('invalidMethod'))
    return
  }

  const { error } = await supabase.from('living_event_expenses').insert({
    apartment_id: apartment.id,
    event_id: eventId,
    description,
    amount,
    expense_date: expenseDate,
    paid_to: paidTo || null,
    method,
    reference_note: referenceNote || null,
    recorded_by: userId,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('expenseRecorded'))
}

async function deleteExpenseAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_event_expenses').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('expenseRemoved'))
}

export default async function LivingEventDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(COMM, lang)
  const event = await getEvent(supabase, apartment.id, id)
  if (!event) notFound()

  const [collections, expenses, flats] = await Promise.all([
    getEventCollections(supabase, event.id),
    getEventExpenses(supabase, event.id),
    getFlats(supabase, apartment.id),
  ])
  const collected = sumEventCollections(collections)
  const spent = sumEventExpenses(expenses)
  const billableFlats = getBillableFlats(flats)
  const flatById = new Map(flats.map((f) => [f.id, f]))
  const todayIso = await getApartmentToday(supabase, apartment.id)
  const boundRecordCollectionsForFlats = recordCollectionsForFlatsAction.bind(null, event.id)
  const boundRecordCollection = recordCollectionAction.bind(null, event.id)
  const boundRecordExpense = recordExpenseAction.bind(null, event.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {event.name}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {event.category ?? t('uncategorized')}
        {event.event_date ? ` · ${new Date(event.event_date).toLocaleDateString('en-IN')}` : ''}
        {event.notes ? ` · ${event.notes}` : ''}
      </p>

      <Tabs
        tabs={[
          {
            id: 'overview',
            label: t('overview'),
            content: (
              <div className={homeStyles.grid}>
                <div className={theme.card}>
                  <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                    {t('collected')}
                  </p>
                  <p className={theme.num} style={{ fontSize: '1.4rem' }}>
                    {formatCurrency(collected)}
                  </p>
                </div>
                <div className={theme.card}>
                  <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                    {t('spent')}
                  </p>
                  <p className={theme.num} style={{ fontSize: '1.4rem' }}>
                    {formatCurrency(spent)}
                  </p>
                </div>
                <div className={theme.card}>
                  <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                    {t('net')}
                  </p>
                  <p className={collected - spent >= 0 ? theme.creditText : theme.warnText} style={{ fontSize: '1.4rem' }}>
                    {formatCurrency(collected - spent)}
                  </p>
                </div>
              </div>
            ),
          },
          {
            id: 'collections',
            label: t('collections'),
            badge: collections.length,
            content: (
              <>
                <RecordCollectionsForm flats={billableFlats.map((f) => ({ id: f.id, flat_no: f.flat_no }))} action={boundRecordCollectionsForFlats} defaultDate={todayIso} />

                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{t('singleContribution')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {t('singleContributionHint')}
                  </p>
                  <form action={boundRecordCollection} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="amount">
                        {t('amount')}
                      </label>
                      <input id="amount" name="amount" type="number" step="0.01" min="0.01" className={theme.input} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="collected_date">
                        {t('date')}
                      </label>
                      <input id="collected_date" name="collected_date" type="date" className={theme.input} defaultValue={todayIso} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, minWidth: '9rem' }}>
                      <label className={theme.label} htmlFor="flat_id">
                        {t('flatOptional')}
                      </label>
                      <select id="flat_id" name="flat_id" className={theme.select} defaultValue="">
                        <option value="">{t('none')}</option>
                        {flats.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.flat_no}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                      <label className={theme.label} htmlFor="contributor_name">
                        {t('contributorOptional')}
                      </label>
                      <input id="contributor_name" name="contributor_name" className={theme.input} placeholder={t('contributorExample')} />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="method">
                        {t('method')}
                      </label>
                      <select id="method" name="method" className={theme.select} defaultValue="cash">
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
                      <input id="reference_note" name="reference_note" className={theme.input} placeholder={t('receiptNoExample')} />
                    </div>
                    <button type="submit" className={theme.button}>
                      {t('recordCollection')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('date')}</th>
                          <th>{t('from')}</th>
                          <th className={theme.num}>{t('amount')}</th>
                          <th>{t('method')}</th>
                          <th>{t('reference')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {collections.map((c) => (
                          <tr key={c.id}>
                            <td>{new Date(c.collected_date).toLocaleDateString('en-IN')}</td>
                            <td>{c.flat_id ? t('flatNo', { flat: flatById.get(c.flat_id)?.flat_no ?? '—' }) : c.contributor_name ?? '—'}</td>
                            <td className={theme.num}>{formatCurrency(c.amount)}</td>
                            <td>{formatPaymentMethod(c.method, lang)}</td>
                            <td>{c.reference_note ?? '—'}</td>
                            <td>
                              <form>
                                <ConfirmSubmitButton
                                  formAction={deleteCollectionAction.bind(null, c.id)}
                                  confirmMessage={t('deleteCollectionConfirm', { amount: formatCurrency(c.amount) })}
                                  className={theme.iconButtonDanger}
                                  title={t('deleteCollection')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </form>
                            </td>
                          </tr>
                        ))}
                        {collections.length === 0 && (
                          <tr>
                            <td colSpan={6} className={theme.muted}>
                              {t('nothingCollected')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
          },
          {
            id: 'expenses',
            label: t('expenses'),
            badge: expenses.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{t('recordExpenseTitle')}</h2>
                  <form action={boundRecordExpense} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 2, minWidth: '12rem' }}>
                      <label className={theme.label} htmlFor="description">
                        {t('description')}
                      </label>
                      <input id="description" name="description" className={theme.input} placeholder={t('expenseExample')} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="expense_amount">
                        {t('amount')}
                      </label>
                      <input id="expense_amount" name="amount" type="number" step="0.01" min="0.01" className={theme.input} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="expense_date">
                        {t('date')}
                      </label>
                      <input id="expense_date" name="expense_date" type="date" className={theme.input} defaultValue={todayIso} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, minWidth: '9rem' }}>
                      <label className={theme.label} htmlFor="paid_to">
                        {t('paidTo')}
                      </label>
                      <input id="paid_to" name="paid_to" className={theme.input} placeholder={t('paidToExample')} />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="expense_method">
                        {t('method')}
                      </label>
                      <select id="expense_method" name="method" className={theme.select} defaultValue="cash">
                        {PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {formatPaymentMethod(m, lang)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                      <label className={theme.label} htmlFor="expense_reference_note">
                        {t('referenceOptional')}
                      </label>
                      <input id="expense_reference_note" name="reference_note" className={theme.input} placeholder={t('invoiceExample')} />
                    </div>
                    <button type="submit" className={theme.button}>
                      {t('recordExpense')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('date')}</th>
                          <th>{t('description')}</th>
                          <th>{t('paidTo')}</th>
                          <th className={theme.num}>{t('amount')}</th>
                          <th>{t('method')}</th>
                          <th>{t('reference')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {expenses.map((e) => (
                          <tr key={e.id}>
                            <td>{new Date(e.expense_date).toLocaleDateString('en-IN')}</td>
                            <td>{e.description}</td>
                            <td>{e.paid_to ?? '—'}</td>
                            <td className={theme.num}>{formatCurrency(e.amount)}</td>
                            <td>{formatPaymentMethod(e.method, lang)}</td>
                            <td>{e.reference_note ?? '—'}</td>
                            <td>
                              <form>
                                <ConfirmSubmitButton
                                  formAction={deleteExpenseAction.bind(null, e.id)}
                                  confirmMessage={t('deleteExpenseConfirm', { name: e.description, amount: formatCurrency(e.amount) })}
                                  className={theme.iconButtonDanger}
                                  title={t('deleteExpense')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </form>
                            </td>
                          </tr>
                        ))}
                        {expenses.length === 0 && (
                          <tr>
                            <td colSpan={7} className={theme.muted}>
                              {t('nothingSpent')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
          },
        ]}
      />
    </>
  )
}

import { writeError } from '@/lib/living/readOrFail'
import Link from 'next/link'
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
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import MoneyTile, { MoneyTiles } from '@/app/living/_ui/MoneyTile'
import Icon from '@/app/living/_ui/Icon'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText, Money } from '@/app/living/_ui/ui'
import { navTitle } from '@/app/living/_ui/nav'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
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
  const date = (v: string | null) => <DateText value={v} locale={DATE_LOCALE[lang]} />
  const methods = PAYMENT_METHODS.map((m) => <option key={m} value={m}>{formatPaymentMethod(m, lang)}</option>)

  // the single contribution form of the old Collections tab: the same fields and action
  const one = (
    <PanelForm action={boundRecordCollection} submit={t('recordCollection')} emptyAfter>
      <p className={l.lead}>{t('singleContributionHint')}</p>
      <Field id="amount" label={t('amount')}><input id="amount" name="amount" type="number" step="0.01" min="0.01" className={ui.input} required /></Field>
      <Field id="one_collected_date" label={t('date')}><input id="one_collected_date" name="collected_date" type="date" className={ui.input} defaultValue={todayIso} required /></Field>
      <Field id="flat_id" label={t('flatOptional')}>
        <select id="flat_id" name="flat_id" className={ui.select} defaultValue="">
          <option value="">{t('none')}</option>
          {flats.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}
        </select>
      </Field>
      <Field id="contributor_name" label={t('contributorOptional')} hint={t('contributorExample')}><input id="contributor_name" name="contributor_name" className={ui.input} aria-describedby="contributor_name-hint" /></Field>
      <Field id="method" label={t('method')}><select id="method" name="method" className={ui.select} defaultValue="cash">{methods}</select></Field>
      <Field id="one_reference_note" label={t('referenceOptional')} hint={t('receiptNoExample')}><input id="one_reference_note" name="reference_note" className={ui.input} aria-describedby="one_reference_note-hint" /></Field>
    </PanelForm>
  )
  // the expense form of the old Expenses tab: the same fields and action
  const expense = (
    <PanelForm action={boundRecordExpense} submit={t('recordExpense')} emptyAfter>
      <Field id="description" label={t('description')} hint={t('expenseExample')}><input id="description" name="description" className={ui.input} aria-describedby="description-hint" required /></Field>
      <Field id="expense_amount" label={t('amount')}><input id="expense_amount" name="amount" type="number" step="0.01" min="0.01" className={ui.input} required /></Field>
      <Field id="expense_date" label={t('date')}><input id="expense_date" name="expense_date" type="date" className={ui.input} defaultValue={todayIso} required /></Field>
      <Field id="paid_to" label={t('paidTo')} hint={t('paidToExample')}><input id="paid_to" name="paid_to" className={ui.input} aria-describedby="paid_to-hint" /></Field>
      <Field id="expense_method" label={t('method')}><select id="expense_method" name="method" className={ui.select} defaultValue="cash">{methods}</select></Field>
      <Field id="expense_reference_note" label={t('referenceOptional')} hint={t('invoiceExample')}><input id="expense_reference_note" name="reference_note" className={ui.input} aria-describedby="expense_reference_note-hint" /></Field>
    </PanelForm>
  )

  return (
    <Kit>
      <PageTop title={event.name} left={
        <p className={l.crumb}>
          <Link href="/living/events" className={l.back}><Icon name="chevronLeft" size={18} />{navTitle(lang, 'events')}</Link>
          <span aria-hidden="true" className={l.slash}>/</span>
          <span>{event.category ?? t('uncategorized')}{event.event_date ? <> · {date(event.event_date)}</> : null}{event.notes ? ` · ${event.notes}` : ''}</span>
        </p>
      } />
      <MoneyTiles>
        <MoneyTile kind="have" label={t('collected')} value={collected} small />
        <MoneyTile kind="due" label={t('spent')} value={spent} small />
        <MoneyTile kind="plain" label={t('net')} value={collected - spent} small />
      </MoneyTiles>
      <div className={l.pair}>
        <Card icon={['payment', 'wallet']} title={t('collections')} line={collections.length === 1 ? t('collectionOne') : t('collectionCount', { n: collections.length })}
          actions={<SplitButton kind="secondary" actions={[
            { id: 'all', label: t('recordCollections'), icon: 'plus', title: t('recordAllFlats'), content: <RecordCollectionsForm flats={billableFlats.map((f) => ({ id: f.id, flat_no: f.flat_no }))} action={boundRecordCollectionsForFlats} defaultDate={todayIso} /> },
            { id: 'one', label: t('recordOneContribution'), title: t('singleContribution'), content: one },
          ]} />}>
          <Table plain caption={t('collections')} rows={collections} rowKey={(c) => c.id} empty={<p className={l.empty}>{t('nothingCollected')}</p>} columns={[
            { key: 'from', label: t('from'), part: 'name', render: (c) => <>{c.flat_id ? t('flatNo', { flat: flatById.get(c.flat_id)?.flat_no ?? '—' }) : c.contributor_name ?? '—'}{c.reference_note ? <span className={l.sub}>{t('reference')}: {c.reference_note}</span> : null}</> },
            { key: 'amount', label: t('amount'), numeric: true, part: 'amount', render: (c) => <Money value={c.amount} /> },
            { key: 'method', label: t('method'), render: (c) => formatPaymentMethod(c.method, lang) },
            { key: 'date', label: t('date'), render: (c) => date(c.collected_date) },
            { key: 'remove', label: '', part: 'status', render: (c) => <ConfirmSubmitButton formAction={deleteCollectionAction.bind(null, c.id)} confirmMessage={t('deleteCollectionConfirm', { amount: formatCurrency(c.amount) })} className={buttonClass('text')} title={t('removeNamed', { name: formatCurrency(c.amount) })}>{t('remove')}</ConfirmSubmitButton> },
          ]} />
        </Card>
        <Card icon={['money', 'receipt']} title={t('expenses')} line={expenses.length === 1 ? t('expenseOne') : t('expenseCount', { n: expenses.length })}
          actions={<SidePanel kind="secondary" icon="plus" label={t('recordAnExpense')} title={t('recordExpenseTitle')}>{expense}</SidePanel>}>
          <Table plain caption={t('expenses')} rows={expenses} rowKey={(e) => e.id} empty={<p className={l.empty}>{t('nothingSpent')}</p>} columns={[
            { key: 'description', label: t('description'), part: 'name', render: (e) => <>{e.description}<span className={l.sub}>{date(e.expense_date)} · {formatPaymentMethod(e.method, lang)}{e.reference_note ? ` · ${e.reference_note}` : ''}</span></> },
            { key: 'paid_to', label: t('paidTo'), render: (e) => e.paid_to ?? '—' },
            { key: 'amount', label: t('amount'), numeric: true, part: 'amount', render: (e) => <Money value={e.amount} /> },
            { key: 'remove', label: '', part: 'status', render: (e) => <ConfirmSubmitButton formAction={deleteExpenseAction.bind(null, e.id)} confirmMessage={t('deleteExpenseConfirm', { name: e.description, amount: formatCurrency(e.amount) })} className={buttonClass('text')} title={t('removeNamed', { name: e.description })}>{t('remove')}</ConfirmSubmitButton> },
          ]} />
        </Card>
      </div>
    </Kit>
  )
}

import { writeError } from '@/lib/living/readOrFail'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getEventCategories, getEventCollections, getEventExpenses, getEvents, sumEventCollections, sumEventExpenses } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SplitButton from '@/app/living/_ui/SplitButton'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText, Money } from '@/app/living/_ui/ui'
import { GoLink } from '@/app/living/_ui/Views'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

async function addEventAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)

  const name = String(formData.get('name') ?? '').trim()
  const category = String(formData.get('category') ?? '').trim()
  const eventDate = String(formData.get('event_date') ?? '').trim()
  const notes = String(formData.get('notes') ?? '').trim()

  if (!name) {
    await setLivingError(t('needEventName'))
    return
  }

  const { error } = await supabase.from('living_events').insert({
    apartment_id: apartment.id,
    category: category || null,
    name,
    event_date: eventDate || null,
    notes: notes || null,
    created_by: userId,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('eventAdded'))
}

async function deleteEventAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_events').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('eventRemoved'))
}

async function addEventCategoriesAction(formData: FormData) {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    await setLivingError(t('needCategoryName'))
    return
  }

  const existing = await getEventCategories(supabase)
  const existingLower = new Set(existing.map((c) => c.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    await setLivingError(t('categoriesExist'))
    return
  }

  const { error } = await supabase.from('living_event_categories').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  const skipped = requested.length - toAdd.length
  await setLivingNotice(
    skipped > 0 ? t('categoriesAddedSkipped', { n: toAdd.length, skipped }) : t('categoriesAdded', { n: toAdd.length })
  )
}

async function deleteEventCategoryAction(id: string) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_event_categories').delete().eq('id', id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(t('removed'))
}

export default async function LivingEventsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [{ supabase, apartment }, lang, { tab }] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang(), searchParams])
  const t = translator(COMM, lang)
  const [events, categories] = await Promise.all([getEvents(supabase, apartment.id), getEventCategories(supabase)])

  const rows = await Promise.all(
    events.map(async (event) => {
      const [collections, expenses] = await Promise.all([getEventCollections(supabase, event.id), getEventExpenses(supabase, event.id)])
      const collected = sumEventCollections(collections)
      const spent = sumEventExpenses(expenses)
      return { event, collected, spent, net: collected - spent }
    })
  )

  // the form of the old "Add event" tab, the same fields and action
  const add = (
    <PanelForm action={addEventAction} submit={t('addAnEvent')} emptyAfter>
      <Field id="name" label={t('eventName')} hint={t('eventNameExample')}><input id="name" name="name" className={ui.input} aria-describedby="name-hint" required /></Field>
      <Field id="category" label={t('category')} hint={categories.length === 0 ? t('noCategoriesHint') : undefined}>
        {categories.length > 0 ? (
          <select id="category" name="category" className={ui.select} defaultValue="">
            <option value="">{t('none')}</option>
            {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
        ) : <input id="category" name="category" className={ui.input} placeholder={t('eventCategoryExample')} aria-describedby="category-hint" />}
      </Field>
      <Field id="event_date" label={t('date')}><input id="event_date" name="event_date" type="date" className={ui.input} /></Field>
      <Field id="notes" label={t('notesOptional')} hint={t('notesExample')}><input id="notes" name="notes" className={ui.input} aria-describedby="notes-hint" /></Field>
    </PanelForm>
  )
  // the old "Categories" tab: add several at once, and the list with Remove
  const cats = (
    <PanelForm action={addEventCategoriesAction} submit={t('add')} emptyAfter stay>
      <p className={l.lead}>{t('categoriesHint')}</p>
      <Field id="names" label={t('categoryNames')} hint={t('categoryNamesExample')}><input id="names" name="names" className={ui.input} aria-describedby="names-hint" required /></Field>
      {categories.length === 0 ? <p className={l.empty}>{t('noCategories')}</p> : (
        <ul className={l.rows}>
          {categories.map((c) => (
            <li key={c.id}>
              <span className={l.rowMain}>{c.name}</span>
              <ConfirmSubmitButton formAction={deleteEventCategoryAction.bind(null, c.id)} confirmMessage={t('deleteCategoryConfirm', { name: c.name })} className={buttonClass('text')} title={t('removeNamed', { name: c.name })}>{t('remove')}</ConfirmSubmitButton>
            </li>
          ))}
        </ul>
      )}
    </PanelForm>
  )

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'events')} line={t('eventsLine')} help={t('eventsIntro')} helpInHead>
        <SplitButton actions={[
          { id: 'add', label: t('addAnEvent'), icon: 'plus', content: add, open: tab === 'add' },
          { id: 'categories', label: t('categoriesCount', { n: categories.length }), title: t('categories'), content: cats, open: tab === 'categories' },
        ]} />
      </PageTop>
      <Card icon={['money', 'calendar']} title={t('events')} line={events.length === 1 ? t('eventOne') : t('eventCount', { n: events.length })}>
        <Table plain caption={t('events')} rows={rows} rowKey={(r) => r.event.id} empty={<p className={l.empty}>{t('noEvents')}</p>} columns={[
          { key: 'event', label: t('event'), part: 'name', render: ({ event }) => <Link href={`/living/events/${event.id}`}>{event.name}</Link> },
          { key: 'category', label: t('category'), render: ({ event }) => (event.category ? <span className={l.tag}>{event.category}</span> : '—') },
          { key: 'date', label: t('date'), render: ({ event }) => <DateText value={event.event_date} locale={DATE_LOCALE[lang]} /> },
          { key: 'collected', label: t('collected'), numeric: true, render: (r) => <Money value={r.collected} /> },
          { key: 'spent', label: t('spent'), numeric: true, render: (r) => <Money value={r.spent} /> },
          { key: 'net', label: t('net'), numeric: true, part: 'amount', render: (r) => <Money value={r.net} /> },
          { key: 'actions', label: '', part: 'status', render: ({ event }) => (
            <span className={l.actions}>
              <GoLink href={`/living/events/${event.id}`} label={t('openNamed', { name: event.name })}>{t('open')}</GoLink>
              <ConfirmSubmitButton formAction={deleteEventAction.bind(null, event.id)} confirmMessage={t('deleteEventConfirm', { name: event.name })} className={buttonClass('text')} title={t('removeNamed', { name: event.name })}>{t('remove')}</ConfirmSubmitButton>
            </span>
          ) },
        ]} />
      </Card>
    </Kit>
  )
}

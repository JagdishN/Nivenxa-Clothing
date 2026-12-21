import { writeError } from '@/lib/living/readOrFail'
import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency } from '@/lib/living/format'
import { getEventCategories, getEventCollections, getEventExpenses, getEvents, sumEventCollections, sumEventExpenses } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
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

export default async function LivingEventsPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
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

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'events')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('eventsIntro')}
      </p>

      <Tabs
        tabs={[
          {
            id: 'events',
            label: t('events'),
            badge: events.length,
            content: (
              <div className={theme.card}>
                <div className={theme.tableScroll}>
                  <table className={theme.table}>
                    <thead>
                      <tr>
                        <th>{t('event')}</th>
                        <th>{t('category')}</th>
                        <th>{t('date')}</th>
                        <th className={theme.num}>{t('collected')}</th>
                        <th className={theme.num}>{t('spent')}</th>
                        <th className={theme.num}>{t('net')}</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ event, collected, spent, net }) => (
                        <tr key={event.id}>
                          <td>
                            <Link href={`/living/events/${event.id}`}>{event.name}</Link>
                          </td>
                          <td>{event.category ?? '—'}</td>
                          <td>{event.event_date ? new Date(event.event_date).toLocaleDateString('en-IN') : '—'}</td>
                          <td className={theme.num}>{formatCurrency(collected)}</td>
                          <td className={theme.num}>{formatCurrency(spent)}</td>
                          <td className={net >= 0 ? theme.creditText : theme.warnText} style={{ textAlign: 'right' }}>
                            {formatCurrency(net)}
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.3rem', justifyContent: 'flex-end' }}>
                              <Link href={`/living/events/${event.id}`} className={theme.iconButton} title={t('openNamed', { name: event.name })} aria-label={t('openNamed', { name: event.name })}>
                                <MaterialIcon name="arrow_forward" size={20} />
                              </Link>
                              <ConfirmSubmitButton
                                formAction={deleteEventAction.bind(null, event.id)}
                                confirmMessage={t('deleteEventConfirm', { name: event.name })}
                                className={theme.iconButtonDanger}
                                title={t('deleteEvent')}
                              >
                                <MaterialIcon name="delete" size={20} />
                              </ConfirmSubmitButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {rows.length === 0 && (
                        <tr>
                          <td colSpan={7} className={theme.muted}>
                            {t('noEvents')}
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
            id: 'add',
            label: t('addEventTab'),
            content: (
              <div className={theme.card}>
                <form action={addEventAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                    <label className={theme.label} htmlFor="name">
                      {t('eventName')}
                    </label>
                    <input id="name" name="name" className={theme.input} placeholder={t('eventNameExample')} required />
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0, minWidth: '9rem' }}>
                    <label className={theme.label} htmlFor="category">
                      {t('category')}
                    </label>
                    {categories.length > 0 ? (
                      <select id="category" name="category" className={theme.select} defaultValue="">
                        <option value="">{t('none')}</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input id="category" name="category" className={theme.input} placeholder={t('eventCategoryExample')} />
                    )}
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0 }}>
                    <label className={theme.label} htmlFor="event_date">
                      {t('date')}
                    </label>
                    <input id="event_date" name="event_date" type="date" className={theme.input} />
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                    <label className={theme.label} htmlFor="notes">
                      {t('notesOptional')}
                    </label>
                    <input id="notes" name="notes" className={theme.input} placeholder={t('notesExample')} />
                  </div>
                  <button type="submit" className={theme.button}>
                    <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{t('addEventTab')}
                  </button>
                </form>
                {categories.length === 0 && (
                  <p className={theme.muted} style={{ marginTop: '0.75rem' }}>
                    {t('noCategoriesHint')}
                  </p>
                )}
              </div>
            ),
          },
          {
            id: 'categories',
            label: t('categories'),
            badge: categories.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{t('addCategories')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {t('categoriesHint')}
                  </p>
                  <form action={addEventCategoriesAction} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
                      <label className={theme.label} htmlFor="names">
                        {t('categoryNames')}
                      </label>
                      <input id="names" name="names" className={theme.input} placeholder={t('categoryNamesExample')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{t('add')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('category')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {categories.map((c) => (
                          <tr key={c.id}>
                            <td>{c.name}</td>
                            <td>
                              <form>
                                <ConfirmSubmitButton
                                  formAction={deleteEventCategoryAction.bind(null, c.id)}
                                  confirmMessage={t('deleteCategoryConfirm', { name: c.name })}
                                  className={theme.iconButtonDanger}
                                  title={t('deleteCategory')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </form>
                            </td>
                          </tr>
                        ))}
                        {categories.length === 0 && (
                          <tr>
                            <td colSpan={2} className={theme.muted}>
                              {t('noCategories')}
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

import { IconDeviceFloppy } from '@tabler/icons-react'
import { requireMembership } from '@/lib/living/auth'
import { readAll, WITH_TOTAL, writeProblem } from '@/lib/living/readOrFail'
import { rowIds, saveRows, type RowUpdate } from '@/lib/living/rowUpdates'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getServiceTypes } from '@/lib/living/queries'
import type { ServiceProvider, ServiceType } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import EditableCard, { EditBar } from '@/app/living/_ui/EditableCard'
import Find from '@/app/living/_ui/Find'
import { buttonClass } from '@/app/living/_ui/Button'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

async function addProviderAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)

  const name = String(formData.get('name') ?? '').trim()
  const phone = String(formData.get('phone') ?? '').trim()
  const serviceType = String(formData.get('service_type') ?? '').trim()
  const notes = String(formData.get('notes') ?? '').trim()

  if (!name) {
    return { error: tx('needProviderName') }
  }
  if (!phone) {
    return { error: tx('needPhone') }
  }
  if (!serviceType) {
    return { error: tx('needService') }
  }

  const { error } = await supabase.from('living_service_providers').insert({
    apartment_id: apartment.id,
    name,
    phone,
    service_type: serviceType,
    notes: notes || null,
    created_by: userId,
  })
  if (error) {
    return { error: dbErrorText(error.message, lang) }
  }
  await setLivingNotice(tx('added'))
}

/** Saves the rows of the list: all of them, or the one whose own Save button was pressed (RV-09). An unfinished row stops everything before anything is written. */
async function updateProvidersAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const only = String(formData.get('only_row') ?? ''), rows: RowUpdate[] = []
  for (const id of rowIds(formData, 'name_')) {
    if (only && id !== only) continue
    const text = (field: string) => String(formData.get(`${field}_${id}`) ?? '').trim()
    const name = text('name'), phone = text('phone'), service_type = text('service_type')
    if (!name) return { error: tx('needProviderName') }
    if (!phone) return { error: `${name}: ${tx('needPhone')}` }
    if (!service_type) return { error: `${name}: ${tx('needService')}` }
    const change = { name, phone, service_type, notes: text('notes') || null }
    rows.push({ name, save: async () => writeProblem(await supabase.from('living_service_providers').update(change).eq('id', id).eq('apartment_id', apartment.id).select('id')) })
  }
  if (rows.length === 0) return { error: tx('nothingToSave') }
  const { saved, failed } = await saveRows(rows)
  if (failed.length > 0) return { error: tx('partlySaved', { saved: saved.length, total: rows.length, problems: failed.map((f) => `${f.name}: ${f.problem ? dbErrorText(f.problem, lang) : tx('notConfirmed')}`).join('; ') }) }
  await setLivingNotice(only ? tx('saved') : tx('providersUpdated'))
}

async function deleteProviderAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const problem = writeProblem(await supabase.from('living_service_providers').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

async function addServiceTypesAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    return { error: tx('needServiceName') }
  }

  const existing = await getServiceTypes(supabase)
  const existingLower = new Set(existing.map((c) => c.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    return { error: tx('servicesExist') }
  }

  const { error } = await supabase.from('living_service_types').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    return { error: dbErrorText(error.message, lang) }
  }
  const skipped = requested.length - toAdd.length
  await setLivingNotice(
    skipped > 0 ? tx('servicesAddedSkipped', { n: toAdd.length, skipped }) : tx('servicesAdded', { n: toAdd.length })
  )
}

async function deleteServiceTypeAction(id: string) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const problem = writeProblem(await supabase.from('living_service_types').delete().eq('id', id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

/** Same "keep the current value even if it's since fallen off the master list" guard as Inventory's category select. */
function serviceOptions(types: ServiceType[], currentValue: string) {
  const names = types.map((t) => t.name)
  const extra = currentValue && !names.includes(currentValue) ? [currentValue] : []
  return [...names, ...extra]
}

export default async function LivingServiceProvidersPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [{ supabase, apartment }, lang, { tab }] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang(), searchParams])
  const tx = translator(COMM, lang)
  const [providers, serviceTypes] = await Promise.all([
    readAll<ServiceProvider>('the service providers', () => supabase.from('living_service_providers').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('service_type').order('id')),
    getServiceTypes(supabase),
  ])
  const remove = (p: ServiceProvider) => <ConfirmSubmitButton formAction={deleteProviderAction.bind(null, p.id)} confirmMessage={tx('deleteCannotUndo', { name: p.name })} className={buttonClass('text')} title={tx('removeNamed', { name: p.name })}>{tx('remove')}</ConfirmSubmitButton>

  // the form of the old "Add provider" tab, the same fields and action
  const add = (
    <PanelForm action={addProviderAction} submit={tx('add')} emptyAfter>
      <Field id="name" label={tx('name')} hint={tx('providerNameExample')}><input id="name" name="name" className={ui.input} aria-describedby="name-hint" required /></Field>
      <Field id="phone" label={tx('phone')}><input id="phone" name="phone" type="tel" className={ui.input} placeholder="98765 43210" required /></Field>
      <Field id="service_type" label={tx('service')} hint={serviceTypes.length === 0 ? tx('noServicesHint') : undefined}>
        {serviceTypes.length > 0 ? (
          <select id="service_type" name="service_type" className={ui.select} defaultValue="" required>
            <option value="" disabled>{tx('chooseService')}</option>
            {serviceTypes.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
          </select>
        ) : <input id="service_type" name="service_type" className={ui.input} placeholder={tx('serviceExample')} aria-describedby="service_type-hint" required />}
      </Field>
      <Field id="notes" label={tx('notes')} hint={tx('providerNotesExample')}><input id="notes" name="notes" className={ui.input} aria-describedby="notes-hint" /></Field>
    </PanelForm>
  )
  // the old "Service types" tab: add several at once, and the list with Remove
  const types = (
    <PanelForm action={addServiceTypesAction} submit={tx('add')} emptyAfter stay>
      <p className={l.lead}>{tx('servicesHint')}</p>
      <Field id="names" label={tx('serviceNames')} hint={tx('serviceNamesExample')}><input id="names" name="names" className={ui.input} aria-describedby="names-hint" required /></Field>
      {serviceTypes.length === 0 ? <p className={l.empty}>{tx('noServices')}</p> : (
        <ul className={l.rows}>
          {serviceTypes.map((t) => (
            <li key={t.id}>
              <span className={l.rowMain}>{t.name}</span>
              <ConfirmSubmitButton formAction={deleteServiceTypeAction.bind(null, t.id)} confirmMessage={tx('deleteServiceConfirm', { name: t.name })} className={buttonClass('text')} title={tx('removeNamed', { name: t.name })}>{tx('remove')}</ConfirmSubmitButton>
            </li>
          ))}
        </ul>
      )}
    </PanelForm>
  )

  // reading: the list, with Edit per row; its panel saves that row only, as the row's own Save button did (only_row)
  const view = (
    <div id="providers">
      <Table plain caption={tx('providers')} rows={providers} rowKey={(p) => p.id} empty={<p className={l.empty}>{tx('noProviders')}</p>} columns={[
        { key: 'name', label: tx('name'), part: 'name', render: (p) => <strong>{p.name}</strong> },
        { key: 'service', label: tx('service'), render: (p) => <span className={l.tag}>{p.service_type}</span> },
        { key: 'phone', label: tx('phone'), render: (p) => <a href={`tel:${p.phone.replace(/\s/g, '')}`}>{p.phone}</a> },
        { key: 'notes', label: tx('notes'), render: (p) => p.notes ?? '—' },
        { key: 'edit', label: '', part: 'status', render: (p) => (
          <SidePanel kind="text" label={tx('edit')} name={tx('editNamed', { name: p.name })} title={tx('editProvider')} sub={p.name}>
            <PanelForm action={updateProvidersAction} submit={tx('save')} name="only_row" value={p.id} side={remove(p)}>
              <Field id={`p-name-${p.id}`} label={tx('name')}><input id={`p-name-${p.id}`} name={`name_${p.id}`} className={ui.input} defaultValue={p.name} required /></Field>
              <Field id={`p-service-${p.id}`} label={tx('service')}>
                <select id={`p-service-${p.id}`} name={`service_type_${p.id}`} className={ui.select} defaultValue={p.service_type}>
                  {serviceOptions(serviceTypes, p.service_type).map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </Field>
              <Field id={`p-phone-${p.id}`} label={tx('phone')}><input id={`p-phone-${p.id}`} name={`phone_${p.id}`} type="tel" className={ui.input} defaultValue={p.phone} required /></Field>
              <Field id={`p-notes-${p.id}`} label={tx('notes')}><input id={`p-notes-${p.id}`} name={`notes_${p.id}`} className={ui.input} defaultValue={p.notes ?? ''} /></Field>
            </PanelForm>
          </SidePanel>
        ) },
      ]} />
    </div>
  )

  // editing as a table: the grid as it was, with Save all changes and Cancel
  const edit = providers.length === 0 ? null : (
    <KeepForm action={updateProvidersAction}>
      {/* Enter in a field saves the whole list, not the first row */}
      <button type="submit" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
      <div className={theme.tableScroll}>
        <table className={theme.table}>
          <thead>
            <tr>
              <th>{tx('name')}</th>
              <th>{tx('service')}</th>
              <th>{tx('phone')}</th>
              <th>{tx('notes')}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {providers.map((p) => (
              <tr key={JSON.stringify(p)}>
                <td><input name={`name_${p.id}`} aria-label={`${tx('name')}: ${p.name}`} className={ui.input} defaultValue={p.name} /></td>
                <td>
                  <select name={`service_type_${p.id}`} aria-label={`${tx('service')}: ${p.name}`} className={ui.select} defaultValue={p.service_type}>
                    {serviceOptions(serviceTypes, p.service_type).map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </td>
                <td><input name={`phone_${p.id}`} aria-label={`${tx('phone')}: ${p.name}`} type="tel" className={ui.input} defaultValue={p.phone} /></td>
                <td><input name={`notes_${p.id}`} aria-label={`${tx('notes')}: ${p.name}`} className={ui.input} defaultValue={p.notes ?? ''} /></td>
                <td>
                  <span className={l.actions}>
                    <button type="submit" name="only_row" value={p.id} className={theme.iconButton} title={tx('saveRow')} aria-label={tx('saveRow')}>
                      <IconDeviceFloppy size={20} stroke={1.75} />
                    </button>
                    <ConfirmSubmitButton formAction={deleteProviderAction.bind(null, p.id)} confirmMessage={tx('deleteCannotUndo', { name: p.name })} className={theme.iconButtonDanger} title={tx('deleteProvider')}>
                      <MaterialIcon name="delete" size={20} />
                    </ConfirmSubmitButton>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <EditBar save={tx('saveAllChanges')} />
    </KeepForm>
  )

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'providers')} line={tx('providersLine')} help={tx('providersIntro')} helpInHead>
        <SplitButton actions={[
          { id: 'add', label: tx('addProvider'), icon: 'plus', content: add, open: tab === 'add' },
          { id: 'service-types', label: tx('servicesCount', { n: serviceTypes.length }), title: tx('serviceTypes'), content: types, open: tab === 'service-types' },
        ]} />
      </PageTop>
      <EditableCard icon={['money', 'phone']} title={tx('providers')} line={providers.length === 1 ? tx('providerOne') : tx('providerCount', { n: providers.length })}
        find={providers.length > 0 ? <Find target="providers" label={tx('findProvider')} /> : undefined} editLabel={tx('editAsTable')} view={view} edit={edit} />
    </Kit>
  )
}

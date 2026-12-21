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
import Tabs from '../Tabs'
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

export default async function LivingServiceProvidersPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const tx = translator(COMM, lang)
  const [providers, serviceTypes] = await Promise.all([
    readAll<ServiceProvider>('the service providers', () => supabase.from('living_service_providers').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('service_type').order('id')),
    getServiceTypes(supabase),
  ])

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'providers')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {tx('providersIntro')}
      </p>

      <Tabs
        tabs={[
          {
            id: 'providers',
            label: tx('providers'),
            badge: providers.length,
            content: (
              <div className={theme.card}>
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
                            <td>
                              <input name={`name_${p.id}`} aria-label={`${tx('name')}: ${p.name}`} className={theme.input} defaultValue={p.name} />
                            </td>
                            <td>
                              <select name={`service_type_${p.id}`} aria-label={`${tx('service')}: ${p.name}`} className={theme.select} defaultValue={p.service_type}>
                                {serviceOptions(serviceTypes, p.service_type).map((name) => (
                                  <option key={name} value={name}>
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <input name={`phone_${p.id}`} aria-label={`${tx('phone')}: ${p.name}`} type="tel" className={theme.input} defaultValue={p.phone} />
                            </td>
                            <td>
                              <input name={`notes_${p.id}`} aria-label={`${tx('notes')}: ${p.name}`} className={theme.input} defaultValue={p.notes ?? ''} />
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '0.3rem' }}>
                                <button
                                  type="submit"
                                  name="only_row" value={p.id}
                                  className={theme.iconButton}
                                  title={tx('saveRow')}
                                  aria-label={tx('saveRow')}
                                >
                                  <IconDeviceFloppy size={20} stroke={1.75} />
                                </button>
                                <ConfirmSubmitButton
                                  formAction={deleteProviderAction.bind(null, p.id)}
                                  confirmMessage={tx('deleteCannotUndo', { name: p.name })}
                                  className={theme.iconButtonDanger}
                                  title={tx('deleteProvider')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {providers.length === 0 && (
                          <tr>
                            <td colSpan={5} className={theme.muted}>
                              {tx('noProviders')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {providers.length > 0 && (
                    <button type="submit" className={theme.button} style={{ marginTop: '1rem' }}>
                      {tx('saveAll')}
                    </button>
                  )}
                </KeepForm>
              </div>
            ),
          },
          {
            id: 'add',
            label: tx('addProvider'),
            content: (
              <div className={theme.card}>
                <KeepForm emptyAfter action={addProviderAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                    <label className={theme.label} htmlFor="name">
                      {tx('name')}
                    </label>
                    <input id="name" name="name" className={theme.input} placeholder={tx('providerNameExample')} required />
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0, minWidth: '9rem' }}>
                    <label className={theme.label} htmlFor="phone">
                      {tx('phone')}
                    </label>
                    <input id="phone" name="phone" type="tel" className={theme.input} placeholder="98765 43210" required />
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0, minWidth: '9rem' }}>
                    <label className={theme.label} htmlFor="service_type">
                      {tx('service')}
                    </label>
                    {serviceTypes.length > 0 ? (
                      <select id="service_type" name="service_type" className={theme.select} defaultValue="" required>
                        <option value="" disabled>
                          {tx('chooseService')}
                        </option>
                        {serviceTypes.map((t) => (
                          <option key={t.id} value={t.name}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input id="service_type" name="service_type" className={theme.input} placeholder={tx('serviceExample')} required />
                    )}
                  </div>
                  <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                    <label className={theme.label} htmlFor="notes">
                      {tx('notes')}
                    </label>
                    <input id="notes" name="notes" className={theme.input} placeholder={tx('providerNotesExample')} />
                  </div>
                  <button type="submit" className={theme.button}>
                    <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{tx('add')}
                  </button>
                </KeepForm>
                {serviceTypes.length === 0 && (
                  <p className={theme.muted} style={{ marginTop: '0.75rem' }}>
                    {tx('noServicesHint')}
                  </p>
                )}
              </div>
            ),
          },
          {
            id: 'service-types',
            label: tx('serviceTypes'),
            badge: serviceTypes.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={theme.label} style={{ fontSize: '1rem', marginBottom: '0.5rem' }}>
                    {tx('addServices')}
                  </h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {tx('servicesHint')}
                  </p>
                  <KeepForm emptyAfter action={addServiceTypesAction} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
                      <label className={theme.label} htmlFor="names">
                        {tx('serviceNames')}
                      </label>
                      <input id="names" name="names" className={theme.input} placeholder={tx('serviceNamesExample')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{tx('add')}
                    </button>
                  </KeepForm>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{tx('service')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {serviceTypes.map((t) => (
                          <tr key={t.id}>
                            <td>{t.name}</td>
                            <td>
                              <form>
                                <ConfirmSubmitButton
                                  formAction={deleteServiceTypeAction.bind(null, t.id)}
                                  confirmMessage={tx('deleteServiceConfirm', { name: t.name })}
                                  className={theme.iconButtonDanger}
                                  title={tx('deleteService')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </form>
                            </td>
                          </tr>
                        ))}
                        {serviceTypes.length === 0 && (
                          <tr>
                            <td colSpan={2} className={theme.muted}>
                              {tx('noServices')}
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

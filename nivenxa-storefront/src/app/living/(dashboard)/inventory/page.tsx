import { IconDeviceFloppy } from '@tabler/icons-react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { parseInventoryTemplate } from '@/lib/living/inventory'
import { getInventoryCategories, getInventoryUnits } from '@/lib/living/queries'
import type { InventoryItem } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import type { Lang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'

// Blank rows offered on the "Add Items" manual grid — leaving a row's Item
// field empty just skips it, so this is a convenience count, not a cap.
const ADD_ROWS = 5

/** The spreadsheet parser reports in English; show its known messages in the reader's language. */
function parserErrorText(message: string, lang: Lang): string {
  if (lang === 'en') return message
  const tx = translator(COMM, lang)
  if (message.startsWith('The uploaded file has no worksheet')) return tx('noWorksheet')
  if (message.startsWith('Could not find an "item_name" column')) return tx('noItemNameColumn')
  const m = /^Row (\d+): "(.*)" has a non-numeric quantity/.exec(message)
  if (m) return tx('rowBadQuantity', { n: m[1], name: m[2] })
  return dbErrorText(message, lang)
}

async function addInventoryItemsAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)

  const rows: {
    item_name: string
    quantity: number
    unit: string | null
    category: string | null
    location: string | null
    value: number | null
    purchased_on: string | null
    notes: string | null
  }[] = []

  for (let i = 0; i < ADD_ROWS; i++) {
    const itemName = String(formData.get(`item_name_${i}`) ?? '').trim()
    if (!itemName) continue
    const quantityRaw = formData.get(`quantity_${i}`)
    const valueRaw = formData.get(`value_${i}`)
    rows.push({
      item_name: itemName,
      quantity: quantityRaw ? Number(quantityRaw) || 1 : 1,
      unit: String(formData.get(`unit_${i}`) ?? '').trim() || null,
      category: String(formData.get(`category_${i}`) ?? '').trim() || null,
      location: String(formData.get(`location_${i}`) ?? '').trim() || null,
      value: valueRaw ? Number(valueRaw) : null,
      purchased_on: String(formData.get(`purchased_on_${i}`) ?? '').trim() || null,
      notes: String(formData.get(`notes_${i}`) ?? '').trim() || null,
    })
  }

  if (rows.length === 0) {
    await setLivingError(tx('needItemName'))
    return
  }

  const { error } = await supabase.from('living_inventory_items').insert(
    rows.map((row) => ({ apartment_id: apartment.id, created_by: userId, ...row }))
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(tx('itemsAdded', { n: rows.length }))
}

async function uploadInventoryTemplateAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const file = formData.get('file') as File | null
  if (!file || file.size === 0) {
    await setLivingError(tx('chooseFileFirst'))
    return
  }

  const { rows, errors } = await parseInventoryTemplate(await file.arrayBuffer())
  if (rows.length === 0) {
    await setLivingError(errors[0] ? parserErrorText(errors[0], lang) : tx('noItemsInFile'))
    return
  }

  const { error } = await supabase.from('living_inventory_items').insert(
    rows.map((row) => ({ apartment_id: apartment.id, created_by: userId, ...row }))
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(errors.length > 0 ? tx('itemsAddedSkipped', { n: rows.length, skipped: errors.length }) : tx('itemsAdded', { n: rows.length }))
}

/** Shared by the row-level Save icon and the bulk "Save changes" button — both post the same field names, just for a different set of ids. */
async function applyInventoryItemUpdate(supabase: SupabaseClient, id: string, formData: FormData) {
  const itemName = String(formData.get(`item_name_${id}`) ?? '').trim()
  if (!itemName) return { error: null, itemName: null }
  const quantityRaw = formData.get(`quantity_${id}`)
  const valueRaw = formData.get(`value_${id}`)
  const { error } = await supabase
    .from('living_inventory_items')
    .update({
      item_name: itemName,
      quantity: quantityRaw ? Number(quantityRaw) || 1 : 1,
      unit: String(formData.get(`unit_${id}`) ?? '').trim() || null,
      category: String(formData.get(`category_${id}`) ?? '').trim() || null,
      location: String(formData.get(`location_${id}`) ?? '').trim() || null,
      value: valueRaw ? Number(valueRaw) : null,
      purchased_on: String(formData.get(`purchased_on_${id}`) ?? '').trim() || null,
      notes: String(formData.get(`notes_${id}`) ?? '').trim() || null,
    })
    .eq('id', id)
  return { error, itemName }
}

async function updateInventoryItemsAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const { data } = await supabase.from('living_inventory_items').select('id').eq('apartment_id', apartment.id)
  const ids = (data ?? []).map((row) => row.id as string)

  for (const id of ids) {
    const { error, itemName } = await applyInventoryItemUpdate(supabase, id, formData)
    if (error) {
      await setLivingError(`${itemName}: ${dbErrorText(error.message, lang)}`)
      return
    }
  }
  await setLivingNotice(tx('itemsUpdated'))
}

async function updateSingleInventoryItemAction(id: string, formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const { error, itemName } = await applyInventoryItemUpdate(supabase, id, formData)
  if (error) {
    await setLivingError(`${itemName}: ${dbErrorText(error.message, lang)}`)
    return
  }
  await setLivingNotice(tx('saved'))
}

async function deleteInventoryItemAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const { error } = await supabase.from('living_inventory_items').delete().eq('id', id).eq('apartment_id', apartment.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

async function addCategoriesAction(formData: FormData) {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    await setLivingError(tx('needCategoryName'))
    return
  }

  const existing = await getInventoryCategories(supabase)
  const existingLower = new Set(existing.map((c) => c.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    await setLivingError(tx('categoriesExist'))
    return
  }

  const { error } = await supabase.from('living_inventory_categories').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  const skipped = requested.length - toAdd.length
  await setLivingNotice(
    skipped > 0 ? tx('categoriesAddedSkipped', { n: toAdd.length, skipped }) : tx('categoriesAdded', { n: toAdd.length })
  )
}

async function deleteCategoryAction(id: string) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const { error } = await supabase.from('living_inventory_categories').delete().eq('id', id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

async function addUnitsAction(formData: FormData) {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    await setLivingError(tx('needUnitName'))
    return
  }

  const existing = await getInventoryUnits(supabase)
  const existingLower = new Set(existing.map((u) => u.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    await setLivingError(tx('unitsExist'))
    return
  }

  const { error } = await supabase.from('living_inventory_units').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  const skipped = requested.length - toAdd.length
  await setLivingNotice(skipped > 0 ? tx('unitsAddedSkipped', { n: toAdd.length, skipped }) : tx('unitsAdded', { n: toAdd.length }))
}

async function deleteUnitAction(id: string) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const { error } = await supabase.from('living_inventory_units').delete().eq('id', id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

/** Option list for a master-data <select> — includes the row's current value even if it's since been removed from the master list, so saving without touching this field never silently changes it. */
function optionsWithCurrent(master: { name: string }[], currentValue: string | null) {
  const names = master.map((m) => m.name)
  const extra = currentValue && !names.includes(currentValue) ? [currentValue] : []
  return [...names, ...extra]
}

export default async function LivingInventoryPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const tx = translator(COMM, lang)
  const [{ data }, categories, units] = await Promise.all([
    supabase.from('living_inventory_items').select('*').eq('apartment_id', apartment.id).order('item_name'),
    getInventoryCategories(supabase),
    getInventoryUnits(supabase),
  ])
  const items = (data ?? []) as InventoryItem[]

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {tx('inventory')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {tx('inventoryIntro')}
      </p>

      <Tabs
        tabs={[
          {
            id: 'items',
            label: tx('items'),
            badge: items.length,
            content: (
              <div className={theme.card}>
                <form action={updateInventoryItemsAction}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{tx('item')}</th>
                          <th>{tx('category')}</th>
                          <th className={theme.num}>{tx('qty')}</th>
                          <th>{tx('unit')}</th>
                          <th>{tx('location')}</th>
                          <th className={theme.num}>{tx('value')}</th>
                          <th>{tx('purchased')}</th>
                          <th>{tx('notes')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => (
                          <tr key={item.id}>
                            <td>
                              <input name={`item_name_${item.id}`} aria-label={`${tx('item')}: ${item.item_name}`} className={theme.input} defaultValue={item.item_name} />
                            </td>
                            <td>
                              <select name={`category_${item.id}`} aria-label={`${tx('category')}: ${item.item_name}`} className={theme.select} defaultValue={item.category ?? ''}>
                                <option value="">{tx('none')}</option>
                                {optionsWithCurrent(categories, item.category).map((name) => (
                                  <option key={name} value={name}>
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <input
                                name={`quantity_${item.id}`}
                                aria-label={`${tx('qty')}: ${item.item_name}`}
                                type="number"
                                step="1"
                                min="0"
                                className={theme.input}
                                style={{ width: '4.5rem' }}
                                defaultValue={item.quantity}
                              />
                            </td>
                            <td>
                              <select name={`unit_${item.id}`} aria-label={`${tx('unit')}: ${item.item_name}`} className={theme.select} style={{ width: '6rem' }} defaultValue={item.unit ?? ''}>
                                <option value="">{tx('none')}</option>
                                {optionsWithCurrent(units, item.unit).map((name) => (
                                  <option key={name} value={name}>
                                    {name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <input name={`location_${item.id}`} aria-label={`${tx('location')}: ${item.item_name}`} className={theme.input} defaultValue={item.location ?? ''} />
                            </td>
                            <td>
                              <input
                                name={`value_${item.id}`}
                                aria-label={`${tx('value')}: ${item.item_name}`}
                                type="number"
                                step="0.01"
                                min="0"
                                className={theme.input}
                                style={{ width: '6rem' }}
                                defaultValue={item.value ?? ''}
                              />
                            </td>
                            <td>
                              <input
                                name={`purchased_on_${item.id}`}
                                aria-label={`${tx('purchased')}: ${item.item_name}`}
                                type="date"
                                className={theme.input}
                                defaultValue={item.purchased_on ?? ''}
                              />
                            </td>
                            <td>
                              <input name={`notes_${item.id}`} aria-label={`${tx('notes')}: ${item.item_name}`} className={theme.input} defaultValue={item.notes ?? ''} />
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '0.3rem' }}>
                                <button
                                  type="submit"
                                  formAction={updateSingleInventoryItemAction.bind(null, item.id)}
                                  className={theme.iconButton}
                                  title={tx('saveRow')}
                                  aria-label={tx('saveRow')}
                                >
                                  <IconDeviceFloppy size={20} stroke={1.75} />
                                </button>
                                <ConfirmSubmitButton
                                  formAction={deleteInventoryItemAction.bind(null, item.id)}
                                  confirmMessage={tx('deleteCannotUndo', { name: item.item_name })}
                                  className={theme.iconButtonDanger}
                                  title={tx('deleteItem')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {items.length === 0 && (
                          <tr>
                            <td colSpan={9} className={theme.muted}>
                              {tx('noItems')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  {items.length > 0 && (
                    <button type="submit" className={theme.button} style={{ marginTop: '1rem' }}>
                      {tx('saveAll')}
                    </button>
                  )}
                </form>
              </div>
            ),
          },
          {
            id: 'add',
            label: tx('addItems'),
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{tx('bulkUpload')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {tx('bulkUploadHint', { columns: 'item_name, quantity, unit, category, location, value, purchased_on, notes', required: 'item_name' })}
                  </p>
                  <form action={uploadInventoryTemplateAction}>
                    <div className={theme.field}>
                      <input type="file" name="file" accept=".xlsx" aria-label={tx('bulkUpload')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      {tx('upload')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <h2 className={homeStyles.sectionTitle}>{tx('addItems')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {tx('addItemsHint')}
                  </p>
                  <form action={addInventoryItemsAction}>
                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{tx('item')}</th>
                            <th>{tx('category')}</th>
                            <th className={theme.num}>{tx('qty')}</th>
                            <th>{tx('unit')}</th>
                            <th>{tx('location')}</th>
                            <th className={theme.num}>{tx('value')}</th>
                            <th>{tx('purchased')}</th>
                            <th>{tx('notes')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Array.from({ length: ADD_ROWS }).map((_, i) => (
                            <tr key={i}>
                              <td>
                                <input name={`item_name_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('item') })} className={theme.input} placeholder={tx('itemExample')} />
                              </td>
                              <td>
                                <select name={`category_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('category') })} className={theme.select} defaultValue="">
                                  <option value="">{tx('none')}</option>
                                  {categories.map((c) => (
                                    <option key={c.id} value={c.name}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td>
                                <input name={`quantity_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('qty') })} type="number" step="1" min="0" className={theme.input} style={{ width: '4.5rem' }} defaultValue={1} />
                              </td>
                              <td>
                                <select name={`unit_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('unit') })} className={theme.select} style={{ width: '6rem' }} defaultValue="">
                                  <option value="">{tx('none')}</option>
                                  {units.map((u) => (
                                    <option key={u.id} value={u.name}>
                                      {u.name}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td>
                                <input name={`location_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('location') })} className={theme.input} placeholder={tx('locationExample')} />
                              </td>
                              <td>
                                <input name={`value_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('value') })} type="number" step="0.01" min="0" className={theme.input} style={{ width: '6rem' }} />
                              </td>
                              <td>
                                <input name={`purchased_on_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('purchased') })} type="date" className={theme.input} />
                              </td>
                              <td>
                                <input name={`notes_${i}`} aria-label={tx('rowField', { n: i + 1, field: tx('notes') })} className={theme.input} placeholder={tx('itemNotesExample')} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <button type="submit" className={theme.button} style={{ marginTop: '1rem' }}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{tx('addItems')}
                    </button>
                  </form>
                </div>
              </>
            ),
          },
          {
            id: 'categories',
            label: tx('categories'),
            badge: categories.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{tx('addCategories')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {tx('inventoryCategoriesHint')}
                  </p>
                  <form action={addCategoriesAction} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
                      <label className={theme.label} htmlFor="names">
                        {tx('categoryNames')}
                      </label>
                      <input id="names" name="names" className={theme.input} placeholder={tx('inventoryCategoriesExample')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{tx('add')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{tx('category')}</th>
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
                                  formAction={deleteCategoryAction.bind(null, c.id)}
                                  confirmMessage={tx('deleteCategoryConfirm', { name: c.name })}
                                  className={theme.iconButtonDanger}
                                  title={tx('deleteCategory')}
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
                              {tx('noCategories')}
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
            id: 'units',
            label: tx('units'),
            badge: units.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{tx('addUnits')}</h2>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {tx('unitsHint')}
                  </p>
                  <form action={addUnitsAction} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
                      <label className={theme.label} htmlFor="unit_names">
                        {tx('unitNames')}
                      </label>
                      <input id="unit_names" name="names" className={theme.input} placeholder={tx('unitNamesExample')} required />
                    </div>
                    <button type="submit" className={theme.button}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{tx('add')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{tx('unit')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {units.map((u) => (
                          <tr key={u.id}>
                            <td>{u.name}</td>
                            <td>
                              <form>
                                <ConfirmSubmitButton
                                  formAction={deleteUnitAction.bind(null, u.id)}
                                  confirmMessage={tx('deleteUnitConfirm', { name: u.name })}
                                  className={theme.iconButtonDanger}
                                  title={tx('deleteUnit')}
                                >
                                  <MaterialIcon name="delete" size={20} />
                                </ConfirmSubmitButton>
                              </form>
                            </td>
                          </tr>
                        ))}
                        {units.length === 0 && (
                          <tr>
                            <td colSpan={2} className={theme.muted}>
                              {tx('noUnits')}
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

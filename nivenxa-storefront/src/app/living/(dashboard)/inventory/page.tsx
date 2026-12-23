import { IconDeviceFloppy } from '@tabler/icons-react'
import { requireMembership } from '@/lib/living/auth'
import { readAll, WITH_TOTAL, writeProblem } from '@/lib/living/readOrFail'
import { rowIds, saveRows, type RowUpdate } from '@/lib/living/rowUpdates'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formNumber } from '@/lib/living/formNumber'
import { GUARD } from '@/app/living/_ui/text/guard'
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
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import EditableCard, { EditBar } from '@/app/living/_ui/EditableCard'
import Find from '@/app/living/_ui/Find'
import FileBox from '@/app/living/_ui/FileBox'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText, Money } from '@/app/living/_ui/ui'
import { formatCurrency } from '@/lib/living/format'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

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

async function addInventoryItemsAction(formData: FormData): Promise<KeepResult> {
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
    if (!itemName) {
      // a row with other details but no name is not left out silently
      if (['unit', 'category', 'location', 'value', 'purchased_on', 'notes'].some((f) => String(formData.get(`${f}_${i}`) ?? '').trim())) return { error: tx('rowNeedsName', { n: i + 1 }) }
      continue
    }
    const quantity = figure(formData, `quantity_${i}`), value = figure(formData, `value_${i}`)
    if (quantity === null || quantity === 'bad') return { error: translator(GUARD, lang)('badNumber', { what: `${itemName}: ${tx('qty')}` }) }
    if (value === 'bad') return { error: translator(GUARD, lang)('badNumber', { what: `${itemName}: ${tx('value')}` }) }
    rows.push({
      item_name: itemName,
      quantity,
      unit: String(formData.get(`unit_${i}`) ?? '').trim() || null,
      category: String(formData.get(`category_${i}`) ?? '').trim() || null,
      location: String(formData.get(`location_${i}`) ?? '').trim() || null,
      value,
      purchased_on: String(formData.get(`purchased_on_${i}`) ?? '').trim() || null,
      notes: String(formData.get(`notes_${i}`) ?? '').trim() || null,
    })
  }

  if (rows.length === 0) {
    return { error: tx('needItemName') }
  }

  const { error } = await supabase.from('living_inventory_items').insert(
    rows.map((row) => ({ apartment_id: apartment.id, created_by: userId, ...row }))
  )
  if (error) {
    return { error: dbErrorText(error.message, lang) }
  }
  await setLivingNotice(tx('itemsAdded', { n: rows.length }))
}

async function uploadInventoryTemplateAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const file = formData.get('file') as File | null
  if (!file || file.size === 0) {
    return { error: tx('chooseFileFirst') }
  }

  const { rows, errors } = await parseInventoryTemplate(await file.arrayBuffer())
  if (rows.length === 0) {
    return { error: errors[0] ? parserErrorText(errors[0], lang) : tx('noItemsInFile') }
  }

  const { error } = await supabase.from('living_inventory_items').insert(
    rows.map((row) => ({ apartment_id: apartment.id, created_by: userId, ...row }))
  )
  if (error) {
    return { error: dbErrorText(error.message, lang) }
  }
  await setLivingNotice(errors.length > 0 ? tx('itemsAddedSkipped', { n: rows.length, skipped: errors.length }) : tx('itemsAdded', { n: rows.length }))
}

/** A quantity or value as typed: '' is 'nothing entered' (null), anything else must be a number that is not below 0. */
function figure(formData: FormData, name: string): number | null | 'bad' {
  if (String(formData.get(name) ?? '').trim() === '') return null
  const n = formNumber(formData, name)
  return n === null || n < 0 ? 'bad' : n
}

/** Saves the rows of the list: all of them, or the one whose own Save button was pressed (RV-09). An unfinished row stops everything before anything is written. */
async function updateInventoryItemsAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const only = String(formData.get('only_row') ?? ''), rows: RowUpdate[] = []
  for (const id of rowIds(formData, 'item_name_')) {
    if (only && id !== only) continue
    const text = (field: string) => String(formData.get(`${field}_${id}`) ?? '').trim() || null
    const name = text('item_name'), quantity = figure(formData, `quantity_${id}`), value = figure(formData, `value_${id}`)
    if (!name) return { error: tx('rowNeedsName', { n: rows.length + 1 }) }
    if (quantity === null || quantity === 'bad') return { error: translator(GUARD, lang)('badNumber', { what: `${name}: ${tx('qty')}` }) }
    if (value === 'bad') return { error: translator(GUARD, lang)('badNumber', { what: `${name}: ${tx('value')}` }) }
    const change = { item_name: name, quantity, unit: text('unit'), category: text('category'), location: text('location'), value, purchased_on: text('purchased_on'), notes: text('notes') }
    rows.push({ name, save: async () => writeProblem(await supabase.from('living_inventory_items').update(change).eq('id', id).eq('apartment_id', apartment.id).select('id')) })
  }
  if (rows.length === 0) return { error: tx('nothingToSave') }
  const { saved, failed } = await saveRows(rows)
  if (failed.length > 0) return { error: tx('partlySaved', { saved: saved.length, total: rows.length, problems: failed.map((f) => `${f.name}: ${f.problem ? dbErrorText(f.problem, lang) : tx('notConfirmed')}`).join('; ') }) }
  await setLivingNotice(only ? tx('saved') : tx('itemsUpdated'))
}

async function deleteInventoryItemAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const problem = writeProblem(await supabase.from('living_inventory_items').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

async function addCategoriesAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    return { error: tx('needCategoryName') }
  }

  const existing = await getInventoryCategories(supabase)
  const existingLower = new Set(existing.map((c) => c.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    return { error: tx('categoriesExist') }
  }

  const { error } = await supabase.from('living_inventory_categories').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    return { error: dbErrorText(error.message, lang) }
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
  const problem = writeProblem(await supabase.from('living_inventory_categories').delete().eq('id', id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
    return
  }
  await setLivingNotice(tx('removed'))
}

async function addUnitsAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const raw = String(formData.get('names') ?? '')
  const requested = Array.from(new Set(raw.split(/[,\n]/).map((n) => n.trim()).filter(Boolean)))
  if (requested.length === 0) {
    return { error: tx('needUnitName') }
  }

  const existing = await getInventoryUnits(supabase)
  const existingLower = new Set(existing.map((u) => u.name.toLowerCase()))
  const toAdd = requested.filter((n) => !existingLower.has(n.toLowerCase()))

  if (toAdd.length === 0) {
    return { error: tx('unitsExist') }
  }

  const { error } = await supabase.from('living_inventory_units').insert(toAdd.map((name) => ({ name, created_by: userId })))
  if (error) {
    return { error: dbErrorText(error.message, lang) }
  }
  const skipped = requested.length - toAdd.length
  await setLivingNotice(skipped > 0 ? tx('unitsAddedSkipped', { n: toAdd.length, skipped }) : tx('unitsAdded', { n: toAdd.length }))
}

async function deleteUnitAction(id: string) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), tx = translator(COMM, lang)
  const problem = writeProblem(await supabase.from('living_inventory_units').delete().eq('id', id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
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

export default async function LivingInventoryPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [{ supabase, apartment }, lang, { tab }] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang(), searchParams])
  const tx = translator(COMM, lang)
  const [items, categories, units] = await Promise.all([
    readAll<InventoryItem>('the inventory', () => supabase.from('living_inventory_items').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('item_name').order('id')),
    getInventoryCategories(supabase),
    getInventoryUnits(supabase),
  ])
  const total = items.reduce((sum, i) => sum + Number(i.value ?? 0), 0)   // shown only: the sum of the values typed in the list
  const remove = (item: InventoryItem) => <ConfirmSubmitButton formAction={deleteInventoryItemAction.bind(null, item.id)} confirmMessage={tx('deleteCannotUndo', { name: item.item_name })} className={buttonClass('text')} title={tx('removeNamed', { name: item.item_name })}>{tx('remove')}</ConfirmSubmitButton>
  const choices = (master: { name: string }[], current: string | null) => <><option value="">{tx('none')}</option>{optionsWithCurrent(master, current).map((name) => <option key={name} value={name}>{name}</option>)}</>
  const masterPanel = (action: (fd: FormData) => Promise<KeepResult>, hint: string, field: string, label: string, example: string, list: { id: string; name: string }[], none: string, del: (id: string) => Promise<void>, confirm: string) => (
    <PanelForm action={action} submit={tx('add')} emptyAfter stay>
      <p className={l.lead}>{hint}</p>
      <Field id={field} label={label} hint={example}><input id={field} name="names" className={ui.input} aria-describedby={`${field}-hint`} required /></Field>
      {list.length === 0 ? <p className={l.empty}>{none}</p> : (
        <ul className={l.rows}>
          {list.map((c) => (
            <li key={c.id}>
              <span className={l.rowMain}>{c.name}</span>
              <ConfirmSubmitButton formAction={del.bind(null, c.id)} confirmMessage={confirm.replace('{name}', c.name)} className={buttonClass('text')} title={tx('removeNamed', { name: c.name })}>{tx('remove')}</ConfirmSubmitButton>
            </li>
          ))}
        </ul>
      )}
    </PanelForm>
  )

  // the grid of the old "Add items" tab: five items, the same field names and action
  const add = (
    <PanelForm action={addInventoryItemsAction} submit={tx('addItems')} emptyAfter>
      <p className={l.lead}>{tx('addItemsHint')}</p>
      {Array.from({ length: ADD_ROWS }).map((_, i) => (
        <fieldset key={i} className={l.group}>
          <legend>{tx('itemRow', { n: i + 1 })}</legend>
          <Field id={`add-item-${i}`} label={tx('item')}><input id={`add-item-${i}`} name={`item_name_${i}`} className={ui.input} placeholder={tx('itemExample')} /></Field>
          <div className={l.two}>
            <Field id={`add-category-${i}`} label={tx('category')}><select id={`add-category-${i}`} name={`category_${i}`} className={ui.select} defaultValue="">{choices(categories, null)}</select></Field>
            <Field id={`add-location-${i}`} label={tx('location')}><input id={`add-location-${i}`} name={`location_${i}`} className={ui.input} placeholder={tx('locationExample')} /></Field>
            <Field id={`add-quantity-${i}`} label={tx('qty')}><input id={`add-quantity-${i}`} name={`quantity_${i}`} type="number" step="1" min="0" className={ui.input} defaultValue={1} /></Field>
            <Field id={`add-unit-${i}`} label={tx('unit')}><select id={`add-unit-${i}`} name={`unit_${i}`} className={ui.select} defaultValue="">{choices(units, null)}</select></Field>
            <Field id={`add-value-${i}`} label={tx('value')}><input id={`add-value-${i}`} name={`value_${i}`} type="number" step="0.01" min="0" className={ui.input} /></Field>
            <Field id={`add-purchased-${i}`} label={tx('purchased')}><input id={`add-purchased-${i}`} name={`purchased_on_${i}`} type="date" className={ui.input} /></Field>
          </div>
          <Field id={`add-notes-${i}`} label={tx('notes')}><input id={`add-notes-${i}`} name={`notes_${i}`} className={ui.input} placeholder={tx('itemNotesExample')} /></Field>
        </fieldset>
      ))}
    </PanelForm>
  )
  // the spreadsheet upload of the old "Add items" tab, the same field and action
  const upload = (
    <PanelForm action={uploadInventoryTemplateAction} submit={tx('upload')} emptyAfter>
      <p className={l.lead}>{tx('bulkUploadHint', { columns: 'item_name, quantity, unit, category, location, value, purchased_on, notes', required: 'item_name' })}</p>
      <FileBox name="file" accept=".xlsx" title={tx('chooseAFile')} choose={tx('chooseFile')} label={tx('bulkUpload')} required />
    </PanelForm>
  )

  // reading: the list, with Edit per row; its panel saves that row only, as the row's own Save button did (only_row)
  const view = (
    <div id="items">
      <Table plain caption={tx('items')} rows={items} rowKey={(i) => i.id} empty={<p className={l.empty}>{tx('noItems')}</p>} columns={[
        { key: 'item', label: tx('item'), part: 'name', render: (i) => <strong>{i.item_name}</strong> },
        { key: 'category', label: tx('category'), render: (i) => (i.category ? <span className={l.tag}>{i.category}</span> : '—') },
        { key: 'quantity', label: tx('quantity'), numeric: true, render: (i) => `${i.quantity}${i.unit ? ` ${i.unit}` : ''}` },
        { key: 'location', label: tx('location'), render: (i) => i.location ?? '—' },
        { key: 'value', label: tx('value'), numeric: true, part: 'amount', render: (i) => (i.value === null ? '—' : <Money value={i.value} />) },
        { key: 'bought', label: tx('bought'), render: (i) => <DateText value={i.purchased_on} locale={DATE_LOCALE[lang]} /> },
        { key: 'edit', label: '', part: 'status', render: (i) => (
          <SidePanel kind="text" label={tx('edit')} name={tx('editNamed', { name: i.item_name })} title={tx('editItem')} sub={i.item_name}>
            <PanelForm action={updateInventoryItemsAction} submit={tx('save')} name="only_row" value={i.id} side={remove(i)}>
              <Field id={`e-item-${i.id}`} label={tx('item')}><input id={`e-item-${i.id}`} name={`item_name_${i.id}`} className={ui.input} defaultValue={i.item_name} required /></Field>
              <div className={l.two}>
                <Field id={`e-category-${i.id}`} label={tx('category')}><select id={`e-category-${i.id}`} name={`category_${i.id}`} className={ui.select} defaultValue={i.category ?? ''}>{choices(categories, i.category)}</select></Field>
                <Field id={`e-location-${i.id}`} label={tx('location')}><input id={`e-location-${i.id}`} name={`location_${i.id}`} className={ui.input} defaultValue={i.location ?? ''} /></Field>
                <Field id={`e-quantity-${i.id}`} label={tx('qty')}><input id={`e-quantity-${i.id}`} name={`quantity_${i.id}`} type="number" step="1" min="0" className={ui.input} defaultValue={i.quantity} required /></Field>
                <Field id={`e-unit-${i.id}`} label={tx('unit')}><select id={`e-unit-${i.id}`} name={`unit_${i.id}`} className={ui.select} defaultValue={i.unit ?? ''}>{choices(units, i.unit)}</select></Field>
                <Field id={`e-value-${i.id}`} label={tx('value')}><input id={`e-value-${i.id}`} name={`value_${i.id}`} type="number" step="0.01" min="0" className={ui.input} defaultValue={i.value ?? ''} /></Field>
                <Field id={`e-purchased-${i.id}`} label={tx('purchased')}><input id={`e-purchased-${i.id}`} name={`purchased_on_${i.id}`} type="date" className={ui.input} defaultValue={i.purchased_on ?? ''} /></Field>
              </div>
              <Field id={`e-notes-${i.id}`} label={tx('notes')}><input id={`e-notes-${i.id}`} name={`notes_${i.id}`} className={ui.input} defaultValue={i.notes ?? ''} /></Field>
            </PanelForm>
          </SidePanel>
        ) },
      ]} />
    </div>
  )

  // editing as a table: the grid as it was, with Save all changes and Cancel
  const edit = items.length === 0 ? null : (
    <KeepForm action={updateInventoryItemsAction}>
      {/* Enter in a field saves the whole list, not the first row */}
      <button type="submit" style={{ display: 'none' }} tabIndex={-1} aria-hidden="true" />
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
              <tr key={JSON.stringify(item)}>
                <td><input name={`item_name_${item.id}`} aria-label={`${tx('item')}: ${item.item_name}`} className={ui.input} defaultValue={item.item_name} /></td>
                <td><select name={`category_${item.id}`} aria-label={`${tx('category')}: ${item.item_name}`} className={ui.select} defaultValue={item.category ?? ''}>{choices(categories, item.category)}</select></td>
                <td><input name={`quantity_${item.id}`} aria-label={`${tx('qty')}: ${item.item_name}`} type="number" step="1" min="0" className={ui.input} style={{ width: '4.5rem' }} defaultValue={item.quantity} /></td>
                <td><select name={`unit_${item.id}`} aria-label={`${tx('unit')}: ${item.item_name}`} className={ui.select} style={{ width: '6rem' }} defaultValue={item.unit ?? ''}>{choices(units, item.unit)}</select></td>
                <td><input name={`location_${item.id}`} aria-label={`${tx('location')}: ${item.item_name}`} className={ui.input} defaultValue={item.location ?? ''} /></td>
                <td><input name={`value_${item.id}`} aria-label={`${tx('value')}: ${item.item_name}`} type="number" step="0.01" min="0" className={ui.input} style={{ width: '6rem' }} defaultValue={item.value ?? ''} /></td>
                <td><input name={`purchased_on_${item.id}`} aria-label={`${tx('purchased')}: ${item.item_name}`} type="date" className={ui.input} defaultValue={item.purchased_on ?? ''} /></td>
                <td><input name={`notes_${item.id}`} aria-label={`${tx('notes')}: ${item.item_name}`} className={ui.input} defaultValue={item.notes ?? ''} /></td>
                <td>
                  <span className={l.actions}>
                    <button type="submit" name="only_row" value={item.id} className={theme.iconButton} title={tx('saveRow')} aria-label={tx('saveRow')}>
                      <IconDeviceFloppy size={20} stroke={1.75} />
                    </button>
                    <ConfirmSubmitButton formAction={deleteInventoryItemAction.bind(null, item.id)} confirmMessage={tx('deleteCannotUndo', { name: item.item_name })} className={theme.iconButtonDanger} title={tx('deleteItem')}>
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
      <PageTop title={navTitle(lang, 'inventory')} line={tx('inventoryLine')} help={tx('inventoryIntro')} helpInHead>
        <SplitButton actions={[
          { id: 'add', label: tx('addItems'), icon: 'plus', content: add, open: tab === 'add' },
          { id: 'upload', label: tx('uploadSpreadsheet'), title: tx('bulkUpload'), content: upload },
          { id: 'categories', label: tx('categoriesCount', { n: categories.length }), title: tx('categories'), open: tab === 'categories',
            content: masterPanel(addCategoriesAction, tx('inventoryCategoriesHint'), 'names', tx('categoryNames'), tx('inventoryCategoriesExample'), categories, tx('noCategories'), deleteCategoryAction, COMM.deleteCategoryConfirm[lang]) },
          { id: 'units', label: tx('unitsCount', { n: units.length }), title: tx('units'), open: tab === 'units',
            content: masterPanel(addUnitsAction, tx('unitsHint'), 'unit_names', tx('unitNames'), tx('unitNamesExample'), units, tx('noUnits'), deleteUnitAction, COMM.deleteUnitConfirm[lang]) },
        ]} />
      </PageTop>
      <EditableCard icon={['money', 'box']} title={tx('items')} line={items.length === 1 ? tx('itemsSummaryOne', { value: formatCurrency(total) }) : tx('itemsSummary', { n: items.length, value: formatCurrency(total) })}
        find={items.length > 0 ? <Find target="items" label={tx('findItem')} /> : undefined} editLabel={tx('editAsTable')} view={view} edit={edit} />
    </Kit>
  )
}

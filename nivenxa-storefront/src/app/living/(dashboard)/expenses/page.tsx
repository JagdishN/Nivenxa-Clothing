import Link from 'next/link'
import { removeIfUnreferenced } from '@/lib/living/storageCleanup'
import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { maintenanceGrandTotal, majeeraCostTotal, round2, tankerCostTotal } from '@/lib/living/billing'
import { formatActivityTimestamp, formatCurrency, formatPeriodLabel, monthKeyFor } from '@/lib/living/format'
import {
  countExpensesUsingCategory,
  getApartmentReimbursementsDue,
  getCategoryUsageCounts,
  getCurrentMaintenancePeriod,
  getEffectiveTankerRates,
  getExistingSourceRefs,
  getExpenseCategories,
  getExpensesForPeriod,
  getFlats,
  getOutstandingReimbursementExpenses,
  getReimbursementDetailForExpense,
  getWaterSupplyCost,
  isPeriodFinancialStatementLocked,
  sumExpenses,
  AUTO_NET_MARKER,
} from '@/lib/living/queries'
import type { Apartment, Expense, ExpensePaidBy, ExpenseSource, PaymentMethod } from '@/lib/living/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LX } from '@/app/living/_ui/text/legacyExpenses'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import RecordExpenseForm from './RecordExpenseForm'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']
const RECEIPT_BUCKET = 'expense-receipts'
const WATER_TANKER_CATEGORY = 'Water Tankers'
const MAJEERA_CATEGORY = 'Majeera Water'

async function recordExpenseAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) {
    await setLivingError(t('startPeriodFirst'))
    redirect('/living/expenses')
  }

  const description = String(formData.get('description') ?? '').trim()
  const amount = Number(formData.get('amount') ?? 0)
  const expenseDate = String(formData.get('expense_date') ?? '').trim()
  const category = String(formData.get('category') ?? '').trim()
  const paidTo = String(formData.get('paid_to') ?? '').trim()
  const method = String(formData.get('method') ?? 'other')
  const referenceNote = String(formData.get('reference_note') ?? '').trim()
  const expenseNotes = String(formData.get('expense_notes') ?? '').trim()
  const paidBy = String(formData.get('paid_by') ?? 'association') as ExpensePaidBy
  const residentFlatId = String(formData.get('resident_flat_id') ?? '').trim()
  const addToBilling = formData.get('add_to_billing') === 'yes'
  const billingMethod = String(formData.get('billing_method') ?? 'next_cycle')

  if (!description) {
    await setLivingError(t('describeExpense'))
    redirect('/living/expenses')
  }
  if (!amount || amount <= 0) {
    await setLivingError(t('amountAboveZero'))
    redirect('/living/expenses')
  }
  if (!expenseDate) {
    await setLivingError(t('pickDate'))
    redirect('/living/expenses')
  }
  if (!PAYMENT_METHODS.includes(method as PaymentMethod)) {
    await setLivingError(t('invalidMethod'))
    redirect('/living/expenses')
  }
  if (paidBy !== 'association' && paidBy !== 'resident') {
    await setLivingError(t('invalidPaidFrom'))
    redirect('/living/expenses')
  }
  if (paidBy === 'resident' && !residentFlatId) {
    await setLivingError(t('chooseFundingFlat'))
    redirect('/living/expenses')
  }

  // Who funded the expense (paid_by) and whether it's recovered from residents (carry-forward)
  // are independent decisions — a resident can fund an expense AND the association can still bill
  // the whole apartment for it, exactly like an association-funded one. Reimbursing the resident
  // for what they personally spent is a separate transaction, settled on the Reimbursements tab.
  // Billing target — independent of the expense's own date, so current- and future-month expenses
  // can be tracked here and billed in whichever cycle is chosen:
  //   this_cycle  → whole amount goes into the CURRENT period's maintenance now
  //   next_cycle  → whole amount goes into the next period when it starts (the old behaviour)
  //   spread      → amount ÷ N per cycle for N cycles, starting this cycle or next (spread_start)
  // `carryForwardRemaining` counts the cycles still to be applied when a new period starts, so a
  // portion applied to the current period right now is already taken off it.
  let carryForwardMonths: number | null = null
  let carryForwardRemaining: number | null = null
  let applyNowAmount = 0 // what to add to the current period's line items immediately
  let applyNowNote = ''
  if (addToBilling) {
    if (billingMethod === 'spread') {
      const months = Math.floor(Number(formData.get('split_months') ?? 0))
      if (!months || months < 2) {
        await setLivingError(t('spreadCycles'))
        redirect('/living/expenses')
      }
      carryForwardMonths = months
      if (String(formData.get('spread_start') ?? 'next_cycle') === 'this_cycle') {
        carryForwardRemaining = months - 1
        applyNowAmount = round2(amount / months)
        applyNowNote = `${description} ₹${amount.toLocaleString('en-IN')} spread over ${months} billing cycles — 1 of ${months} (₹${applyNowAmount.toLocaleString('en-IN')}).`
      } else {
        carryForwardRemaining = months
      }
    } else if (billingMethod === 'this_cycle') {
      carryForwardMonths = 1
      carryForwardRemaining = null // already applied below — nothing left for a later period to pick up
      applyNowAmount = round2(amount)
      applyNowNote = `${description} ₹${amount.toLocaleString('en-IN')} added to this billing cycle.`
    } else {
      carryForwardMonths = 1
      carryForwardRemaining = 1
    }
    if (applyNowAmount > 0 && (await isPeriodFinancialStatementLocked(supabase, apartment.id, current.id))) {
      await setLivingError(t('statementLockedChooseNext'))
      redirect('/living/expenses')
    }
  }

  let receiptPath: string | null = null
  const receiptFile = formData.get('receipt') as File | null
  if (receiptFile && receiptFile.size > 0) {
    const path = `${apartment.id}/${Date.now()}-${receiptFile.name}`
    const { error: uploadError } = await supabase.storage.from(RECEIPT_BUCKET).upload(path, receiptFile)
    if (uploadError) {
      await setLivingError(dbErrorText(uploadError.message, lang))
      redirect('/living/expenses')
    }
    receiptPath = path
  }

  const categories = await getExpenseCategories(supabase, apartment.id)
  const matchedCategory = categories.find((c) => c.name === category)

  const { data: insertedExpense, error } = await supabase.from('living_expenses').insert({
    apartment_id: apartment.id,
    maintenance_month_id: current.id,
    expense_date: expenseDate,
    category: category || null,
    description,
    amount,
    paid_to: paidTo || null,
    method,
    reference_note: referenceNote || null,
    expense_notes: expenseNotes || null,
    paid_by: paidBy,
    resident_flat_id: paidBy === 'resident' ? residentFlatId : null,
    receipt_path: receiptPath,
    approved_by: userId,
    approved_at: new Date().toISOString(),
    source: 'manual',
    is_recurring: matchedCategory?.is_recurring ?? null,
    carry_forward_months: carryForwardMonths,
    carry_forward_remaining: carryForwardRemaining,
    recorded_by: userId,
  }).select('id').single()
  if (error || !insertedExpense) {
    if (receiptPath) await removeIfUnreferenced(supabase, RECEIPT_BUCKET, receiptPath, 'living_expenses', 'receipt_path')   // CR-07: no orphaned receipt
    await setLivingError(error?.message ? dbErrorText(error.message, lang) : t('couldNotRecordExpense'))
    redirect('/living/expenses')
  }

  // Bill the first portion in the current cycle right now, the same way startPeriodAction adds a
  // carried-forward expense to a new period: onto the matching line item, or as a new one.
  if (applyNowAmount > 0) {
    const label = (category || description).trim()
    const lineItems = current.line_items.map((item) => ({ ...item }))
    const existingItem = lineItems.find((item) => item.description.trim().toLowerCase() === label.toLowerCase())
    if (existingItem) {
      existingItem.amount = round2(existingItem.amount + applyNowAmount)
      existingItem.comment = [existingItem.comment, applyNowNote].filter((s) => s && s.trim()).join(' ')
    } else {
      lineItems.push({ description: label, amount: applyNowAmount, comment: applyNowNote, category: '' })
    }
    const { error: lineError } = await supabase.from('living_maintenance_months').update({ line_items: lineItems }).eq('id', current.id)
    if (lineError) {
      // Don't leave an expense that claims to be billed but isn't.
      await supabase.from('living_expenses').delete().eq('id', insertedExpense.id)
      if (receiptPath) await removeIfUnreferenced(supabase, RECEIPT_BUCKET, receiptPath, 'living_expenses', 'receipt_path')   // CR-07: only once the expense is really gone
      await setLivingError(t('couldNotAddToCycle', { reason: dbErrorText(lineError.message, lang) }))
      redirect('/living/expenses')
    }
    await setLivingNotice(
      carryForwardRemaining
        ? t('recordedAndAddedMore', { amount: formatCurrency(applyNowAmount), n: carryForwardRemaining })
        : t('recordedAndAdded', { amount: formatCurrency(applyNowAmount) })
    )
    redirect('/living/expenses')
  }
  await setLivingNotice(t('expenseRecorded'))
  redirect('/living/expenses')
}

interface SyncCandidate {
  sourceRef: string
  source: ExpenseSource
  category: string
  amount: number
}

/** Shared by the page render (preview list) and the sync action itself (what actually gets inserted) so they can't drift. */
async function computeSyncCandidates(supabase: SupabaseClient, apartment: Apartment, current: { id: string; line_items: { description: string; amount: number }[] }): Promise<SyncCandidate[]> {
  const month = monthKeyFor(new Date())
  const [existingRefs, supplyCost, tankerRates] = await Promise.all([
    getExistingSourceRefs(supabase, current.id),
    getWaterSupplyCost(supabase, apartment.id, month),
    getEffectiveTankerRates(supabase, apartment.id, month),
  ])

  const rows: SyncCandidate[] = []
  for (const item of current.line_items) {
    if (item.amount <= 0) continue
    const sourceRef = `maintenance:${item.description}`
    if (existingRefs.has(sourceRef)) continue
    rows.push({ sourceRef, source: 'maintenance_sync', category: item.description, amount: item.amount })
  }
  if (supplyCost) {
    const tankerAmount = tankerRates ? tankerCostTotal(supplyCost, tankerRates) : 0
    if (tankerAmount > 0 && !existingRefs.has('water:tanker')) rows.push({ sourceRef: 'water:tanker', source: 'water_sync', category: WATER_TANKER_CATEGORY, amount: tankerAmount })
    const majeeraAmount = majeeraCostTotal(supplyCost)
    if (majeeraAmount > 0 && !existingRefs.has('water:majeera')) rows.push({ sourceRef: 'water:majeera', source: 'water_sync', category: MAJEERA_CATEGORY, amount: majeeraAmount })
  }
  return rows
}

async function syncMaintenanceWaterExpensesAction() {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) {
    await setLivingError(t('startPeriodFirst'))
    redirect('/living/expenses')
  }

  const rows = await computeSyncCandidates(supabase, apartment, current)
  if (rows.length === 0) {
    await setLivingError(t('nothingToSync'))
    redirect('/living/expenses')
  }

  const now = new Date().toISOString()
  const { error } = await supabase.from('living_expenses').insert(
    rows.map((row) => ({
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      expense_date: current.month,
      category: row.category,
      description: row.category,
      amount: row.amount,
      method: 'other',
      reference_note: 'Synced from Maintenance / Water',
      source: row.source,
      source_ref: row.sourceRef,
      recorded_by: userId,
      approved_by: userId,
      approved_at: now,
    }))
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('synced', { n: rows.length }))
  redirect('/living/expenses')
}

// Delete/Reverse both live on the expense detail page (/living/expenses/[id]) now, not the Log row
// — item 12/13's redesign moved that decision (and its "is this expense already referenced
// elsewhere" gate) off the list and onto the record itself.

async function addExpenseCategoryAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const name = String(formData.get('name') ?? '').trim()
  if (!name) {
    await setLivingError(t('enterCategoryName'))
    redirect('/living/expenses')
  }
  const { error } = await supabase.from('living_expense_categories').insert({ name, apartment_id: apartment.id, created_by: userId })
  if (error) {
    await setLivingError(error.code === '23505' ? t('categoryExists') : dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('categoryAdded'))
  redirect('/living/expenses')
}

async function renameExpenseCategoryAction(id: string, formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const oldName = String(formData.get('old_name') ?? '').trim()
  const newName = String(formData.get('new_name') ?? '').trim()
  if (!newName) {
    await setLivingError(t('enterNewName'))
    redirect('/living/expenses')
  }
  if (newName === oldName) {
    await setLivingNotice(t('noChange'))
    redirect('/living/expenses')
  }
  const { error: renameError } = await supabase.from('living_expense_categories').update({ name: newName }).eq('id', id).eq('apartment_id', apartment.id)
  if (renameError) {
    await setLivingError(renameError.code === '23505' ? t('nameUsed') : dbErrorText(renameError.message, lang))
    redirect('/living/expenses')
  }
  // Categories are matched by name string, not a foreign key — every existing expense already
  // filed under the old name needs to move with it, or they'd silently fall out of the category.
  if (oldName) {
    await supabase.from('living_expenses').update({ category: newName }).eq('apartment_id', apartment.id).eq('category', oldName)
  }
  await setLivingNotice(t('categoryRenamed'))
  redirect('/living/expenses')
}

async function toggleExpenseCategoryActiveAction(id: string, nextActive: boolean) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const { error } = await supabase.from('living_expense_categories').update({ is_active: nextActive }).eq('id', id).eq('apartment_id', apartment.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(nextActive ? t('categoryReactivated') : t('categoryDeactivated'))
  redirect('/living/expenses')
}

async function deleteExpenseCategoryAction(id: string, name: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const usageCount = await countExpensesUsingCategory(supabase, apartment.id, name)
  if (usageCount > 0) {
    await setLivingError(t('categoryInUse', { name, n: usageCount }))
    redirect('/living/expenses')
  }
  const { error } = await supabase.from('living_expense_categories').delete().eq('id', id).eq('apartment_id', apartment.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('categoryRemoved'))
  redirect('/living/expenses')
}

async function settleReimbursementAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const expenseId = String(formData.get('expense_id') ?? '').trim()
  const settlementType = String(formData.get('settlement_type') ?? '')
  const amount = Number(formData.get('amount') ?? 0)
  const note = String(formData.get('note') ?? '').trim()

  if (!expenseId) {
    await setLivingError(t('chooseSettledExpense'))
    redirect('/living/expenses')
  }
  if (settlementType !== 'cash' && settlementType !== 'bill_adjustment') {
    await setLivingError(t('chooseSettlementMethod'))
    redirect('/living/expenses')
  }
  if (!amount || amount <= 0) {
    await setLivingError(t('amountAboveZero'))
    redirect('/living/expenses')
  }

  const detail = await getReimbursementDetailForExpense(supabase, expenseId)
  if (!detail || detail.expense.apartment_id !== apartment.id) {
    await setLivingError(t('expenseNotFound'))
    redirect('/living/expenses')
  }
  if (!detail.expense.resident_flat_id) {
    await setLivingError(t('noResidentFlat'))
    redirect('/living/expenses')
  }
  if (amount > detail.remaining + 0.005) {
    await setLivingError(t('moreThanRemaining', { amount: formatCurrency(detail.remaining) }))
    redirect('/living/expenses')
  }

  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const { error } = await supabase.from('living_reimbursement_settlements').insert({
    apartment_id: apartment.id,
    expense_id: expenseId,
    flat_id: detail.expense.resident_flat_id,
    settlement_type: settlementType,
    amount,
    maintenance_month_id: current?.id ?? null,
    // "Keep matched to the bill" — see AUTO_NET_MARKER; only meaningful for a bill adjustment.
    note: (settlementType === 'bill_adjustment' && formData.get('auto_net') === 'on' ? `${AUTO_NET_MARKER} ${note}`.trim() : note) || null,
    settled_by: userId,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(settlementType === 'cash' ? t('reimbursementRecorded') : t('adjustedAgainstBill'))
  redirect('/living/expenses')
}

function categoryBreakdown(expenses: Expense[]): { category: string; total: number; percent: number }[] {
  const active = expenses.filter((e) => !e.voided_at)
  const totals = new Map<string, number>()
  for (const e of active) {
    const key = e.category || '' // '' = no category; the page names it in the reader's language
    totals.set(key, (totals.get(key) ?? 0) + e.amount)
  }
  const grandTotal = active.reduce((sum, e) => sum + e.amount, 0)
  return Array.from(totals, ([category, total]) => ({ category, total, percent: grandTotal > 0 ? (total / grandTotal) * 100 : 0 })).sort((a, b) => b.total - a.total)
}

function paidByLabel(e: Expense, flatsById: Map<string, { flat_no: string }>, t: T<typeof LX>): string {
  if (e.paid_by !== 'resident') return t('association')
  const flat = e.resident_flat_id ? flatsById.get(e.resident_flat_id) : undefined
  return flat ? t('flatNo', { flat: flat.flat_no }) : t('resident')
}

type ExpenseStatusFilter = 'all' | 'recorded' | 'reversed'

function expensesFilterHref(q: string, status: ExpenseStatusFilter): string {
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  if (status !== 'all') params.set('status', status)
  const qs = params.toString()
  return qs ? `/living/expenses?${qs}` : '/living/expenses'
}

export default async function LivingExpensesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/expenses')
  const { q: qParam, status: statusParam } = await searchParams
  const q = (qParam ?? '').trim()
  const status: ExpenseStatusFilter = statusParam === 'recorded' || statusParam === 'reversed' ? statusParam : 'all'

  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LX, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const [categories, flats] = await Promise.all([getExpenseCategories(supabase, apartment.id), getFlats(supabase, apartment.id)])
  const expenses = current ? await getExpensesForPeriod(supabase, current.id) : []
  const totalExpenses = sumExpenses(expenses)
  const totalMaintenanceBilled = current ? maintenanceGrandTotal(current.line_items) : 0
  const todayIso = new Date().toISOString().slice(0, 10)
  const flatsById = new Map(flats.map((f) => [f.id, f]))

  const qLower = q.toLowerCase()
  const visibleExpenses = expenses.filter((e) => {
    if (status === 'recorded' && e.voided_at) return false
    if (status === 'reversed' && !e.voided_at) return false
    if (qLower && !e.description.toLowerCase().includes(qLower) && !(e.category ?? '').toLowerCase().includes(qLower)) return false
    return true
  })

  // Maintenance line items never include tanker/Majeera spend — that's its own pool on the Water
  // page (living_water_supply_costs) — so comparing Maintenance billed alone against Actual expenses
  // (which DOES include Water Tankers/Majeera Water once synced) made Difference misleading. Fold
  // this month's water supply cost in too so the comparison is apples to apples.
  const month = monthKeyFor(new Date())
  const [supplyCost, tankerRates] = current
    ? await Promise.all([getWaterSupplyCost(supabase, apartment.id, month), getEffectiveTankerRates(supabase, apartment.id, month)])
    : [null, null]
  const totalWaterBilled = supplyCost ? (tankerRates ? tankerCostTotal(supplyCost, tankerRates) : 0) + majeeraCostTotal(supplyCost) : 0
  const totalBilled = totalMaintenanceBilled + totalWaterBilled
  const diff = round2(totalBilled - totalExpenses)
  const diffIsZero = Math.abs(diff) < 0.005

  const syncCandidates = current ? await computeSyncCandidates(supabase, apartment, current) : []
  const lastSyncedAt = expenses
    .filter((e) => e.source !== 'manual')
    .reduce((latest: string | null, e) => (!latest || e.created_at > latest ? e.created_at : latest), null as string | null)

  const categoryRows = categoryBreakdown(expenses)
  const attentionRow = categoryRows.find((r) => r.percent > 15 && (r.category === '' || /uncategorized|miscellaneous/i.test(r.category)))
  const categoryText = (name: string) => name || t('uncategorized')

  const isStale = current ? current.period_end < todayIso : false
  const billingCycleLabel = current ? formatPeriodLabel(current.month, current.period_end, lang) : ''

  const systemCategories = categories.filter((c) => c.apartment_id === null)
  const apartmentCategories = categories.filter((c) => c.apartment_id !== null)
  const [usageCounts, reimbursementsDue, outstandingReimbursements] = await Promise.all([
    getCategoryUsageCounts(supabase, apartment.id),
    getApartmentReimbursementsDue(supabase, apartment.id, flats),
    getOutstandingReimbursementExpenses(supabase, apartment.id, flats),
  ])

  const categoryOptionNames = Array.from(
    new Set([...apartmentCategories.filter((c) => c.is_active).map((c) => c.name), ...systemCategories.map((c) => c.name), ...(current?.line_items.map((i) => i.description) ?? [])])
  )

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {t('expenses')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('expensesIntro')}
      </p>

      {!current ? (
        <div className={theme.card}>
          <p className={theme.muted}>{t('startPeriodFirst')}</p>
        </div>
      ) : (
        <Tabs
          defaultTab={q || status !== 'all' ? 'expenses' : undefined}
          tabs={[
            {
              id: 'overview',
              label: t('overview'),
              content: (
                <>
                  <p className={theme.muted} style={{ marginBottom: '0.4rem' }}>
                    {t('recoveryPeriod')} <strong style={{ color: 'var(--living-ink)' }}>{billingCycleLabel}</strong>
                  </p>
                  {isStale && (
                    <p className={theme.alert} style={{ marginBottom: '1rem' }}>
                      {t('periodEndedStale', { date: new Date(current.period_end).toLocaleDateString(DATE_LOCALE[lang]) })}
                    </p>
                  )}

                  <div className={homeStyles.grid} style={{ marginBottom: '1.5rem' }}>
                    <div className={theme.card}>
                      <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                        {t('billedToResidents')}
                      </p>
                      <p className={theme.num} style={{ fontSize: '1.4rem' }}>
                        {formatCurrency(totalBilled)}
                      </p>
                      <p className={theme.muted} style={{ fontSize: '0.8rem', marginTop: '0.3rem' }}>
                        {t('billedSplit', { maintenance: formatCurrency(totalMaintenanceBilled), water: formatCurrency(totalWaterBilled) })}
                      </p>
                    </div>
                    <div className={theme.card}>
                      <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                        {t('actualExpenses')}
                      </p>
                      <p className={theme.num} style={{ fontSize: '1.4rem' }}>
                        {formatCurrency(totalExpenses)}
                      </p>
                    </div>
                    <div className={theme.card}>
                      <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                        {t('difference')}
                      </p>
                      <p className={diffIsZero ? theme.muted : diff > 0 ? theme.creditText : theme.warnText} style={{ fontSize: '1.4rem' }}>
                        {diffIsZero ? t('onBudget') : t(diff > 0 ? 'underBy' : 'overBy', { amount: formatCurrency(Math.abs(diff)) })}
                      </p>
                    </div>
                  </div>

                  <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('syncTitle')}</h2>
                    <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
                      {t('syncIntroBefore')} <Link href="/living/water">{t('waterPage')}</Link>{' '}
                      {t('syncIntroAfter')}
                    </p>
                    {syncCandidates.length > 0 ? (
                      <div style={{ marginBottom: '1rem' }}>
                        <p className={theme.muted} style={{ marginBottom: '0.4rem' }}>
                          {t('willPullIn')}
                        </p>
                        <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                          {syncCandidates.map((row) => (
                            <li key={row.sourceRef} className={theme.muted}>
                              {row.category} — {formatCurrency(row.amount)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                        {t('everythingSynced')}
                      </p>
                    )}
                    <form action={syncMaintenanceWaterExpensesAction}>
                      <button type="submit" className={theme.buttonGhost} disabled={syncCandidates.length === 0}>
                        {t('syncButton')}
                      </button>
                    </form>
                    {lastSyncedAt && (
                      <p className={theme.muted} style={{ marginTop: '0.6rem', fontSize: '0.8rem' }}>
                        {t('lastSynced', { when: formatActivityTimestamp(lastSyncedAt, lang) })}
                      </p>
                    )}
                  </div>

                  <div className={theme.card}>
                    <h2 className={homeStyles.sectionTitle}>{t('byCategory')}</h2>
                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{t('category')}</th>
                            <th className={theme.num}>{t('spent')}</th>
                            <th className={theme.num}>{t('percentOfTotal')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {categoryRows.map((row) => (
                            <tr key={row.category}>
                              <td>{categoryText(row.category)}</td>
                              <td className={theme.num}>{formatCurrency(row.total)}</td>
                              <td className={theme.num}>{row.percent.toFixed(1)}%</td>
                            </tr>
                          ))}
                          {categoryRows.length === 0 && (
                            <tr>
                              <td colSpan={3} className={theme.muted}>
                                {t('nothingThisPeriod')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    {attentionRow && (
                      <p className={theme.muted} style={{ marginTop: '0.75rem', fontSize: '0.85rem' }}>
                        {t('attention', { amount: formatCurrency(attentionRow.total), category: categoryText(attentionRow.category) })}
                      </p>
                    )}
                  </div>
                </>
              ),
            },
            {
              id: 'record',
              label: t('recordExpense'),
              content: (
                <div className={theme.card}>
                  <RecordExpenseForm action={recordExpenseAction} flats={flats} categoryOptionNames={categoryOptionNames} todayIso={todayIso} />
                </div>
              ),
            },
            {
              id: 'expenses',
              label: t('expenses'),
              badge: expenses.length,
              content: (
                <>
                  <h2 className={homeStyles.sectionTitle}>{t('expenseHistory')}</h2>
                  <div className={theme.filterBar} role="group" aria-label={t('showExpenses')}>
                    <form method="GET" className={theme.searchForm}>
                      <input type="hidden" name="status" value={status} />
                      <input type="search" name="q" defaultValue={q} placeholder={t('searchExpenses')} aria-label={t('searchExpenses')} className={theme.searchInput} />
                      <button type="submit" className={theme.buttonGhost}>
                        {t('search')}
                      </button>
                    </form>
                    <Link href={expensesFilterHref(q, 'all')} aria-current={status === 'all' ? 'page' : undefined} className={status === 'all' ? theme.filterChipActive : theme.filterChip}>
                      {t('filterAll')}
                    </Link>
                    <Link href={expensesFilterHref(q, 'recorded')} aria-current={status === 'recorded' ? 'page' : undefined} className={status === 'recorded' ? theme.filterChipActive : theme.filterChip}>
                      {t('recorded')}
                    </Link>
                    <Link href={expensesFilterHref(q, 'reversed')} aria-current={status === 'reversed' ? 'page' : undefined} className={status === 'reversed' ? theme.filterChipActive : theme.filterChip}>
                      {t('reversed')}
                    </Link>
                  </div>
                  <div className={theme.card}>
                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{t('date')}</th>
                            <th>{t('expense')}</th>
                            <th>{t('category')}</th>
                            <th>{t('paidBy')}</th>
                            <th className={theme.num}>{t('amount')}</th>
                            <th>{t('status')}</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleExpenses.map((e) => (
                            <tr key={e.id} style={e.voided_at ? { opacity: 0.55 } : undefined}>
                              <td style={e.voided_at ? { textDecoration: 'line-through' } : undefined}>{new Date(e.expense_date).toLocaleDateString(DATE_LOCALE[lang])}</td>
                              <td style={e.voided_at ? { textDecoration: 'line-through' } : undefined}>{e.description}</td>
                              <td>{e.category ?? '—'}</td>
                              <td>{paidByLabel(e, flatsById, t)}</td>
                              <td className={theme.num}>{formatCurrency(e.amount)}</td>
                              <td>{e.voided_at ? t('reversed') : t('recorded')}</td>
                              <td>
                                <Link href={`/living/expenses/${e.id}`} className={theme.muted}>
                                  {t('details')}
                                </Link>
                              </td>
                            </tr>
                          ))}
                          {visibleExpenses.length === 0 && (
                            <tr>
                              <td colSpan={7} className={theme.muted}>
                                {expenses.length === 0 ? t('noExpensesPeriod') : t('noExpensesMatch')}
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
              id: 'reimbursements',
              label: t('reimbursements'),
              badge: outstandingReimbursements.length || undefined,
              content: (
                <>
                  <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                    <p className={theme.muted} style={{ marginBottom: '0.3rem' }}>
                      {t('owesResidentsTotal')}
                    </p>
                    <p className={theme.num} style={{ fontSize: '1.4rem' }}>
                      {formatCurrency(reimbursementsDue.total)}
                    </p>
                    <p className={theme.muted} style={{ fontSize: '0.85rem', marginTop: '0.3rem' }}>
                      {t('flatsOwed', { n: reimbursementsDue.flatCount })}
                    </p>
                  </div>

                  <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('outstandingReimbursements')}</h2>
                    <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                      {t('outstandingIntro')}
                    </p>
                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{t('flat')}</th>
                            <th>{t('resident')}</th>
                            <th>{t('expense')}</th>
                            <th className={theme.num}>{t('amount')}</th>
                            <th className={theme.num}>{t('settled')}</th>
                            <th className={theme.num}>{t('remaining')}</th>
                            <th>{t('date')}</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {outstandingReimbursements.map((row) => (
                            <tr key={row.expense.id}>
                              <td>{t('flatNo', { flat: row.flat.flat_no })}</td>
                              <td>{row.flat.owner_name ?? '—'}</td>
                              <td>
                                <Link href={`/living/expenses/${row.expense.id}`}>{row.expense.description}</Link>
                              </td>
                              <td className={theme.num}>{formatCurrency(row.expense.amount)}</td>
                              <td className={theme.num}>{formatCurrency(row.settled)}</td>
                              <td className={theme.num}>{formatCurrency(row.remaining)}</td>
                              <td>{new Date(row.expense.expense_date).toLocaleDateString(DATE_LOCALE[lang])}</td>
                              <td>
                                <Link href={`/living/billing/ledgers/${row.flat.id}`} className={theme.muted}>
                                  {t('viewLedger')}
                                </Link>
                              </td>
                            </tr>
                          ))}
                          {outstandingReimbursements.length === 0 && (
                            <tr>
                              <td colSpan={8} className={theme.muted}>
                                {t('nothingOutstanding')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {outstandingReimbursements.length > 0 && (
                    <div className={theme.card}>
                      <h2 className={homeStyles.sectionTitle}>{t('settleTitle')}</h2>
                      <form action={settleReimbursementAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <div className={theme.field} style={{ marginBottom: 0, flex: 2, minWidth: '16rem' }}>
                          <label className={theme.label} htmlFor="expense_id">
                            {t('expense')}
                          </label>
                          <select id="expense_id" name="expense_id" className={theme.select} required defaultValue="">
                            <option value="" disabled>
                              {t('chooseExpense')}
                            </option>
                            {outstandingReimbursements.map((row) => (
                              <option key={row.expense.id} value={row.expense.id}>
                                {t('expenseOption', { flat: row.flat.flat_no, what: row.expense.description, amount: formatCurrency(row.remaining) })}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className={theme.field} style={{ marginBottom: 0, minWidth: '12rem' }}>
                          <label className={theme.label} htmlFor="settlement_type">
                            {t('settleBy')}
                          </label>
                          <select id="settlement_type" name="settlement_type" className={theme.select} defaultValue="cash">
                            <option value="cash">{t('settleCash')}</option>
                            <option value="bill_adjustment">{t('settleBill')}</option>
                          </select>
                        </div>
                        <div className={theme.field} style={{ marginBottom: 0 }}>
                          <label className={theme.label} htmlFor="settle_amount">
                            {t('amount')}
                          </label>
                          <input id="settle_amount" name="amount" type="number" step="0.01" min="0.01" className={theme.input} required />
                        </div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem', flexBasis: '100%' }}>
                          <input type="checkbox" name="auto_net" />
                          {t('autoNet')}
                        </label>
                        <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '10rem' }}>
                          <label className={theme.label} htmlFor="settle_note">
                            {t('noteOptional')}
                          </label>
                          <input id="settle_note" name="note" className={theme.input} />
                        </div>
                        <button type="submit" className={theme.button}>
                          {t('recordSettlement')}
                        </button>
                      </form>
                    </div>
                  )}
                </>
              ),
            },
            {
              id: 'categories',
              label: t('categories'),
              content: (
                <>
                  <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('systemCategories')}</h2>
                    <p className={theme.muted} style={{ marginBottom: '0.75rem' }}>
                      {t('systemCategoriesIntro')}
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      {systemCategories.map((c) => (
                        <span key={c.id} className={theme.pill}>
                          {c.name}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className={theme.card}>
                    <h2 className={homeStyles.sectionTitle}>{t('apartmentCategories', { name: apartment.name })}</h2>
                    <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                      {t('apartmentCategoriesIntro')}
                    </p>
                    <form action={addExpenseCategoryAction} style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', marginBottom: '1.25rem' }}>
                      <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '16rem' }}>
                        <label className={theme.label} htmlFor="name">
                          {t('categoryName')}
                        </label>
                        <input id="name" name="name" className={theme.input} placeholder={t('categoryExample')} required />
                      </div>
                      <button type="submit" className={theme.button}>
                        <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
                        {t('add')}
                      </button>
                    </form>

                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{t('category')}</th>
                            <th className={theme.num}>{t('usedBy')}</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {apartmentCategories.map((c) => (
                            <tr key={c.id}>
                              <td>
                                {c.name}
                                {!c.is_active && <span className={theme.muted}> · {t('inactive')}</span>}
                              </td>
                              <td className={theme.num}>{usageCounts.get(c.name) ?? 0}</td>
                              <td>
                                <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', justifyContent: 'flex-end' }}>
                                  <form action={renameExpenseCategoryAction.bind(null, c.id)} style={{ display: 'flex', gap: '0.3rem' }}>
                                    <input type="hidden" name="old_name" value={c.name} />
                                    <input name="new_name" aria-label={t('newNameFor', { name: c.name })} defaultValue={c.name} className={theme.input} style={{ width: '9rem' }} />
                                    <button type="submit" className={theme.iconButton} title={t('rename')} aria-label={t('rename')}>
                                      <MaterialIcon name="edit" size={18} />
                                    </button>
                                  </form>
                                  <form action={toggleExpenseCategoryActiveAction.bind(null, c.id, !c.is_active)}>
                                    <button type="submit" className={theme.iconButton} title={c.is_active ? t('deactivate') : t('reactivate')} aria-label={c.is_active ? t('deactivate') : t('reactivate')}>
                                      <MaterialIcon name={c.is_active ? 'visibility_off' : 'visibility'} size={18} />
                                    </button>
                                  </form>
                                  <form>
                                    <ConfirmSubmitButton
                                      formAction={deleteExpenseCategoryAction.bind(null, c.id, c.name)}
                                      confirmMessage={t('deleteCategoryConfirm', { name: c.name })}
                                      className={theme.iconButtonDanger}
                                      title={t('deleteCategory')}
                                    >
                                      <MaterialIcon name="delete" size={18} />
                                    </ConfirmSubmitButton>
                                  </form>
                                </div>
                              </td>
                            </tr>
                          ))}
                          {apartmentCategories.length === 0 && (
                            <tr>
                              <td colSpan={3} className={theme.muted}>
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
      )}
    </>
  )
}

import Link from 'next/link'
import { removeIfUnreferenced } from '@/lib/living/storageCleanup'
import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import { requireMembership } from '@/lib/living/auth'
import { getApartmentRegion } from '@/lib/living/region'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { maintenanceGrandTotal, round2 } from '@/lib/living/billing'
import { billedWater, computeSyncCandidates, expenseWaterMonth, type SyncPlan } from '@/lib/living/expenseSync'
import { formatActivityTimestamp, formatCurrency, formatMonthLabel, formatPeriodLabel } from '@/lib/living/format'
import {
  countExpensesUsingCategory,
  getApartmentReimbursementsDue,
  getCategoryUsageCounts,
  getCurrentMaintenancePeriod,
  getExpenseCategories,
  getExpensesForPeriod,
  getFlats,
  getOutstandingReimbursementExpenses,
  getReimbursementDetailForExpense,
  isPeriodFinancialStatementLocked,
  sumExpenses,
  AUTO_NET_MARKER,
} from '@/lib/living/queries'
import type { Expense, ExpensePaidBy, PaymentMethod } from '@/lib/living/types'
import { getLang, type Lang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { writeProblem, writeError, readOne } from '@/lib/living/readOrFail'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LX } from '@/app/living/_ui/text/legacyExpenses'
import KeepForm, { type KeepResult } from '../../_ui/KeepForm'
import { isApartmentId } from '@/lib/living/apartmentContextRules'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import RecordExpenseForm from './RecordExpenseForm'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
import { getApartmentToday } from '@/lib/living/today'

const PAYMENT_METHODS: PaymentMethod[] = ['cash', 'upi', 'bank_transfer', 'cheque', 'other']
const RECEIPT_BUCKET = 'expense-receipts'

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

  // read before anything is stored: a failed read here leaves no receipt file behind
  const matchedCategory = (await getExpenseCategories(supabase, apartment.id)).find((c) => c.name === category)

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

  // One database transaction: the expense, and (when it is billed now) its amount on the current bill: onto the matching line item or as a new one. Both or neither.
  const { data: expenseId, error } = await supabase.rpc('living_record_expense', {
    p_apartment: apartment.id,
    p_period: current.id,
    p_expense: {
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
      is_recurring: matchedCategory?.is_recurring ?? null,
      carry_forward_months: carryForwardMonths,
      carry_forward_remaining: carryForwardRemaining,
    },
    p_bill_amount: applyNowAmount > 0 ? applyNowAmount : null,
    p_bill_label: (category || description).trim(),
    p_bill_note: applyNowNote,
  })
  if (error || !expenseId) {
    if (receiptPath) await removeIfUnreferenced(supabase, RECEIPT_BUCKET, receiptPath, 'living_expenses', 'receipt_path')   // CR-07: no orphaned receipt
    await setLivingError(error?.message ? dbErrorText(error.message, lang) : t('couldNotRecordExpense'))
    redirect('/living/expenses')
  }
  if (applyNowAmount > 0) {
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

/** Why the water costs cannot be taken over yet, in the reader's language. */
const syncStopText = (plan: Extract<SyncPlan, { ok: false }>, t: T<typeof LX>, lang: Lang) => t(plan.why === 'no_rates' ? 'syncNoRates' : plan.why === 'no_quantity' ? 'syncNoQuantity' : 'syncMonthUnknown', { month: formatMonthLabel(plan.waterMonth, lang) })

async function syncMaintenanceWaterExpensesAction() {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) {
    await setLivingError(t('startPeriodFirst'))
    redirect('/living/expenses')
  }

  const plan = await computeSyncCandidates(supabase, apartment.id, current)
  if (!plan.ok) {
    await setLivingError(syncStopText(plan, t, lang))
    redirect('/living/expenses')
  }
  const rows = plan.rows
  if (rows.length === 0) {
    await setLivingError(t('nothingToSync'))
    redirect('/living/expenses')
  }

  const now = new Date().toISOString()
  const saved = await supabase.from('living_expenses').insert(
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
  ).select('id')
  const problem = saved.error?.code === '23505' ? t('syncedMeanwhile') : writeProblem(saved)
  if (problem) {
    await setLivingError(saved.error?.code === '23505' ? problem : dbErrorText(problem, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('synced', { n: saved.data?.length ?? 0 }))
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
  const { supabase } = await requireMembership(['admin', 'treasurer'])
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
  // Categories are matched by name string, not a foreign key: the category and every expense filed under it are renamed in one database transaction.
  const { error: renameError } = await supabase.rpc('living_rename_expense_category', { p_category: id, p_name: newName })
  if (renameError) {
    await setLivingError(renameError.code === '23505' ? t('nameUsed') : dbErrorText(renameError.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('categoryRenamed'))
  redirect('/living/expenses')
}

async function toggleExpenseCategoryActiveAction(id: string, nextActive: boolean) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const error = writeError(await supabase.from('living_expense_categories').update({ is_active: nextActive }).eq('id', id).eq('apartment_id', apartment.id).select('id'))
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
  const error = writeError(await supabase.from('living_expense_categories').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/expenses')
  }
  await setLivingNotice(t('categoryRemoved'))
  redirect('/living/expenses')
}

/** One entry of the form (request_id) is one repayment, however often it is sent. The database refuses more than is still owed, also when two people pay the same expense back at the same moment (package 7u). */
async function settleReimbursementAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LX, lang)
  const expenseId = String(formData.get('expense_id') ?? '').trim()
  const settlementType = String(formData.get('settlement_type') ?? '')
  const amount = Number(formData.get('amount') ?? 0)
  const note = String(formData.get('note') ?? '').trim()
  const requestId = String(formData.get('request_id') ?? '')

  if (!isApartmentId(requestId)) return { error: t('settlementNotSent') }
  if (!expenseId) return { error: t('chooseSettledExpense') }
  if (settlementType !== 'cash' && settlementType !== 'bill_adjustment') return { error: t('chooseSettlementMethod') }
  if (!amount || amount <= 0) return { error: t('amountAboveZero') }

  // sent before and recorded, but the answer did not arrive
  const recordedBefore = async (): Promise<KeepResult | null> => {
    const earlier = readOne(await supabase.from('living_reimbursement_settlements').select('id, expense_id, amount, settlement_type').eq('apartment_id', apartment.id).eq('id', requestId).maybeSingle(), 'the reimbursement')
    if (!earlier) return null
    if (earlier.expense_id !== expenseId || earlier.settlement_type !== settlementType) return { error: t('settlementNotSent') }
    await setLivingNotice(t('alreadyRecordedOnce', { amount: formatCurrency(Number(earlier.amount)) }))
    redirect('/living/expenses')
  }
  const before = await recordedBefore()
  if (before) return before

  const detail = await getReimbursementDetailForExpense(supabase, expenseId)
  if (!detail || detail.expense.apartment_id !== apartment.id) return { error: t('expenseNotFound') }
  if (!detail.expense.resident_flat_id) return { error: t('noResidentFlat') }
  if (amount > detail.remaining + 0.005) return { error: t('moreThanRemaining', { amount: formatCurrency(detail.remaining) }) }

  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const { error } = await supabase.from('living_reimbursement_settlements').insert({
    id: requestId,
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
  if (error) return (error.code === '23505' ? await recordedBefore() : null) ?? { error: dbErrorText(error.message, lang) }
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
  const todayIso = await getApartmentToday(supabase, apartment.id), { zone } = await getApartmentRegion(supabase, apartment.id, todayIso)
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
  // the period's own water supply cost in too so the comparison is apples to apples.
  const waterMonth = current ? expenseWaterMonth(current) : null   // the period's own month (RV-03), not today's
  const water = waterMonth ? await billedWater(supabase, apartment.id, waterMonth) : { tankers: 0, majeera: 0 }
  const totalWaterBilled = water.tankers + water.majeera
  const totalBilled = totalMaintenanceBilled + totalWaterBilled
  const diff = round2(totalBilled - totalExpenses)
  const diffIsZero = Math.abs(diff) < 0.005

  const syncPlan: SyncPlan = current ? await computeSyncCandidates(supabase, apartment.id, current) : { ok: true, waterMonth: '', rows: [] }
  const syncCandidates = syncPlan.ok ? syncPlan.rows : []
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
                    {!syncPlan.ok ? (
                      <p className={theme.alert} style={{ marginBottom: '1rem' }}>
                        {syncStopText(syncPlan, t, lang)}
                      </p>
                    ) : syncCandidates.length > 0 ? (
                      <div style={{ marginBottom: '1rem' }}>
                        <p className={theme.muted} style={{ marginBottom: '0.4rem' }}>
                          {t('willPullIn')} {t('syncWaterOf', { month: formatMonthLabel(syncPlan.waterMonth, lang) })}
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
                        {t('lastSynced', { when: formatActivityTimestamp(lastSyncedAt, lang, zone, todayIso) })}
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
                      <KeepForm emptyAfter once="request_id" action={settleReimbursementAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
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
                      </KeepForm>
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

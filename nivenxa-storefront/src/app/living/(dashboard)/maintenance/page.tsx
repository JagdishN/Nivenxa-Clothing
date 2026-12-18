import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency, formatPeriodLabel, monthKeyFor } from '@/lib/living/format'
import { maintenanceGrandTotal, round2, splitMaintenance } from '@/lib/living/billing'
import { buildRecoveryLines, RECOVERY_CONSUMPTION_AT_PUBLICATION } from '@/lib/living/recovery/instalments'
import { getCarryForwardExpenses } from '@/lib/living/recovery/openExpenses'
import { publishCurrentPeriod } from '@/lib/living/maintenance/publishPeriod'
import { computeBillForFlat, seedCarryForwardForPeriod, getAdvanceTransfers, getBillableFlats,  getCommonWaterChargeForPeriod, getCurrentMaintenancePeriod, getFlatLedger, getFlats, getRelevantWaterMonth, isPeriodFinancialStatementLocked, syncAdvanceApplicationPayment } from '@/lib/living/queries'
import type { Apartment, AdvanceTransfer, MaintenanceLineItem, MaintenanceMonth } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
import EditPeriodForm from './EditPeriodForm'
import PublishButton from './PublishButton'
import StartPeriodForm from './StartPeriodForm'

// "Common Water Bill" (the shared/common meter's own charge) and "Majeera
// water pipeline repairing" (a one-off repair line item) are real
// maintenance expenses, distinct from the tanker/Majeera-supply cost that
// lives on the Water page only.
const TEMPLATE_DESCRIPTIONS = [
  'Watchman Salary',
  'Electricity Bill',
  'Diesel',
  'Lift Maintenance',
  'Cleaning',
  'Garbage',
  'Common Water Bill',
  'Generator Maintenance',
  'Common Electrical',
  'Majeera water pipeline repairing',
  'Bore Motor',
  'General Motor',
  'Miscellaneous',
  'Dusser Mamulu',
  'Corpus Fund Recovery',
]

const COMMON_WATER_BILL_DESCRIPTION = 'Common Water Bill'

/**
 * Overwrites the "Common Water Bill" line item's amount with the shared
 * meter's computed charge for THIS period (see getCommonWaterChargeForPeriod
 * — period-relevant month, not blindly "today"), if there's a flat marked as
 * one — called from every write action so it's always the fresh, computed
 * number rather than whatever the last manual edit left behind (the UI also
 * disables that one input, but this is the actual enforcement).
 */
function syncCommonWaterAmount(lineItems: MaintenanceLineItem[], commonWaterCharge: number | null): MaintenanceLineItem[] {
  if (commonWaterCharge === null) return lineItems
  return lineItems.map((item) =>
    item.description.trim().toLowerCase() === COMMON_WATER_BILL_DESCRIPTION.toLowerCase() ? { ...item, amount: commonWaterCharge } : item
  )
}

/**
 * Guard called at the top of every action that mutates a maintenance
 * period's own bill (line items, ledger, advance transfers, dates) —
 * redirects with an error and never writes if that period's Financial
 * Statement has already been published. New Payments are the one thing
 * that intentionally does NOT call this (see isPeriodFinancialStatementLocked).
 */
async function assertPeriodNotFinalized(supabase: SupabaseClient, apartment: Apartment, maintenanceMonthId: string) {
  if (await isPeriodFinancialStatementLocked(supabase, apartment.id, maintenanceMonthId)) {
    await setLivingError(translator(LMT, await getLang())('periodLocked'))
    redirect('/living/maintenance')
  }
}

/**
 * Starts a brand-new billing period with an Admin-chosen date range — not
 * required to be a calendar month, or to pick up right after the previous
 * period ended. Becomes "the current period" immediately (getCurrentMaintenancePeriod
 * is just "most recently started"); the old one stays in the database, just
 * no longer the one shown/edited by default.
 *
 * Line items (description + amount + category) carry forward from the period
 * being superseded, since most months' costs repeat — freely editable
 * afterward like any other field. Comments reset to blank since they tend to
 * be period-specific notes, not recurring values. The very first period for
 * an apartment (no prior period) falls back to TEMPLATE_DESCRIPTIONS at 0.
 *
 * Also folds in every Expense (from any prior period) still owed a future
 * billing cycle — "Include in next bill cycle" or "Split across months" was
 * checked when it was recorded. Each contributes amount / carry_forward_months
 * as a new line item (added to an existing line item with a matching
 * description instead of duplicating it), and its carry_forward_remaining
 * counter is decremented by one — so a 3-month split really only shows up on
 * the next 3 periods, not forever. An expense with neither box checked never
 * affects Maintenance at all.
 *
 * Also seeds each billable flat's new previous_due from what was left unpaid
 * (getPreviousDueSuggestion) and its new advance_payment from whatever
 * advance went unused (getAdvanceCarryForwardSuggestion) on the period being
 * superseded — a one-time carry-forward each direction, not a live sync; the
 * Admin can edit either afterward like any other ledger field.
 */
async function startPeriodAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LMT, lang)
  const periodStart = String(formData.get('period_start') ?? '').trim()
  const periodEnd = String(formData.get('period_end') ?? '').trim()
  if (!periodStart || !periodEnd) {
    await setLivingError(t('pickBothDates'))
    redirect('/living/maintenance')
  }
  if (periodEnd < periodStart) {
    await setLivingError(t('endBeforeStart'))
    redirect('/living/maintenance')
  }

  const priorPeriod = await getCurrentMaintenancePeriod(supabase, apartment.id)

  const lineItems: MaintenanceLineItem[] = priorPeriod
    ? priorPeriod.line_items.map((item) => ({ ...item, comment: '' }))
    : TEMPLATE_DESCRIPTIONS.map((description) => ({ description, amount: 0, comment: '', category: '' }))

  // Recovery instalments are OFFERED here (built into the draft's lines) but NOT consumed: the counters change only when the period is published,
  // inside one database transaction (living_publish_period). An abandoned or superseded draft therefore uses nothing up.
  const carryForwardExpenses = await getCarryForwardExpenses(supabase, apartment.id)
  const recovery = buildRecoveryLines(lineItems, carryForwardExpenses, round2)
  lineItems.splice(0, lineItems.length, ...recovery.lineItems)
  if (recovery.skipped.length > 0) {
    await setLivingError(t('recoverySkipped', { n: recovery.skipped.length }))
  }

  const { data: inserted, error } = await supabase
    .from('living_maintenance_months')
    .insert({
      apartment_id: apartment.id,
      month: periodStart,
      period_end: periodEnd,
      line_items: lineItems,
      created_by: userId,
      recovery_consumption: RECOVERY_CONSUMPTION_AT_PUBLICATION,
    })
    .select()
    .single()
  if (error || !inserted) {
    await setLivingError(error?.message ? dbErrorText(error.message, lang) : t('couldNotStart'))
    redirect('/living/maintenance')
  }

  if (priorPeriod) {
    const { failedFlats } = await seedCarryForwardForPeriod(supabase, apartment, inserted as MaintenanceMonth, priorPeriod, userId)
    if (failedFlats.length > 0) {
      await setLivingError(t('carryForwardFailed', { flats: failedFlats.join(', ') }))
    }
  }
  redirect('/living/maintenance')
}

/**
 * Edits the CURRENT period's own dates in place (no new row) — the client
 * form (EditPeriodForm) gates this behind a window.confirm() first, since
 * changing dates on a period that may already be published/shared is worth
 * a deliberate second look, not a plain click.
 */
async function updatePeriodDatesAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)

  const periodStart = String(formData.get('period_start') ?? '').trim()
  const periodEnd = String(formData.get('period_end') ?? '').trim()
  if (!periodStart || !periodEnd) {
    await setLivingError(t('pickBothDates'))
    redirect('/living/maintenance')
  }
  if (periodEnd < periodStart) {
    await setLivingError(t('endBeforeStart'))
    redirect('/living/maintenance')
  }

  const { error } = await supabase
    .from('living_maintenance_months')
    .update({ month: periodStart, period_end: periodEnd })
    .eq('id', current.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/maintenance')
  }
  await setLivingNotice(t('cycleUpdated'))
  redirect('/living/maintenance')
}

async function saveAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)

  const lineItems: MaintenanceLineItem[] = current.line_items.map((item, i) => ({
    description: item.description,
    amount: Number(formData.get(`item_amount_${i}`) ?? 0) || 0,
    comment: String(formData.get(`item_comment_${i}`) ?? ''),
    // Category has no input on this screen (hidden — no reporting view reads
    // it yet) — carry whatever was already there forward unchanged instead
    // of reading a form field that no longer exists.
    category: item.category ?? '',
  }))

  // Once this period is published (visible to residents), any amount change
  // on an existing line item requires a comment explaining why — the comment
  // field already exists on this form, this just makes it mandatory for a
  // published period instead of optional, per the "admin can still correct
  // published data, but only with a reason on record" rule.
  if (current.status === 'published') {
    for (let i = 0; i < current.line_items.length; i++) {
      const newAmount = lineItems[i].amount
      const oldAmount = current.line_items[i].amount
      if (newAmount !== oldAmount && !(lineItems[i].comment ?? '').trim()) {
        await setLivingError(t('needComment', { item: current.line_items[i].description, from: formatCurrency(oldAmount), to: formatCurrency(newAmount) }))
        redirect('/living/maintenance')
      }
    }
  }

  const syncedLineItems = syncCommonWaterAmount(lineItems, await getCommonWaterChargeForPeriod(supabase, apartment, current))
  const { error } = await supabase.from('living_maintenance_months').update({ line_items: syncedLineItems }).eq('id', current.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/maintenance')
  }
  await setLivingNotice(t('saved'))
  redirect('/living/maintenance')
}

async function addItemAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)

  const description = String(formData.get('description') ?? '').trim()
  if (!description) {
    await setLivingError(t('needItemDescription'))
    redirect('/living/maintenance')
  }

  const lineItems = syncCommonWaterAmount(
    [...current.line_items, { description, amount: Number(formData.get('amount') ?? 0) || 0, comment: '', category: '' }],
    await getCommonWaterChargeForPeriod(supabase, apartment, current)
  )
  const { error } = await supabase.from('living_maintenance_months').update({ line_items: lineItems }).eq('id', current.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/maintenance')
  }
  redirect('/living/maintenance')
}

async function removeItemAction(index: number) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang()

  const lineItems = syncCommonWaterAmount(
    current.line_items.filter((_, i) => i !== index),
    await getCommonWaterChargeForPeriod(supabase, apartment, current)
  )
  const { error } = await supabase.from('living_maintenance_months').update({ line_items: lineItems }).eq('id', current.id)
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/maintenance')
  }
  redirect('/living/maintenance')
}

/**
 * One flat at a time — this used to be a single form submitting ALL billable
 * flats' advance/late-fee/previous-due together (one bulk upsert per flat,
 * looped). That meant every Save silently rewrote every OTHER flat's row
 * back to whatever its input's defaultValue was when the page first loaded
 * — if that page had been open since before some other change touched the
 * ledger (another admin's save, a data correction, anything), saving one
 * flat's edit would quietly stomp every other flat back to stale values.
 * Scoping the save to a single flat_id removes that entire failure mode:
 * editing flat 101 can now never touch flat 102's row, stale page or not.
 */
async function saveLedgerRowAction(flatId: string, formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)

  const allFlats = await getFlats(supabase, apartment.id)
  const flat = getBillableFlats(allFlats).find((f) => f.id === flatId)
  if (!flat) redirect('/living/maintenance')

  const advancePayment = Number(formData.get('advance') ?? 0) || 0
  const lang = await getLang(), t = translator(LMT, lang)
  const lateFee = Number(formData.get('late_fee') ?? 0) || 0
  const previousDue = Number(formData.get('previous_due') ?? 0) || 0

  const { error } = await supabase.from('living_flat_ledger').upsert(
    {
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      flat_id: flat.id,
      advance_payment: advancePayment,
      late_fee: lateFee,
      previous_due: previousDue,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'maintenance_month_id,flat_id' }
  )
  if (error) {
    await setLivingError(t('flatError', { flat: flat.flat_no, reason: dbErrorText(error.message, lang) }))
    redirect('/living/maintenance')
  }

  await syncAdvanceApplicationPayment(supabase, apartment, flat, current, userId)
  await setLivingNotice(t('flatUpdated', { flat: flat.flat_no }))
  redirect('/living/maintenance')
}

/** Moves part or all of one flat's advance balance to another flat, for the current period — the source flat must have a positive advance to move from. */
async function transferAdvanceAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)

  const fromFlatId = String(formData.get('from_flat_id'))
  const lang = await getLang(), t = translator(LMT, lang)
  const toFlatId = String(formData.get('to_flat_id'))
  const amount = round2(Number(formData.get('transfer_amount') ?? 0) || 0)

  if (!fromFlatId || !toFlatId || fromFlatId === toFlatId) {
    await setLivingError(t('pickTwoFlats'))
    redirect('/living/maintenance')
  }
  if (amount <= 0) {
    await setLivingError(t('transferAboveZero'))
    redirect('/living/maintenance')
  }

  const [fromLedger, toLedger] = await Promise.all([getFlatLedger(supabase, current.id, fromFlatId), getFlatLedger(supabase, current.id, toFlatId)])
  const fromAdvance = fromLedger?.advance_payment ?? 0
  if (fromAdvance <= 0) {
    await setLivingError(t('noAdvanceOnFlat'))
    redirect('/living/maintenance')
  }
  if (amount > fromAdvance) {
    await setLivingError(t('onlyAvailable', { amount: formatCurrency(fromAdvance) }))
    redirect('/living/maintenance')
  }

  const { error: fromError } = await supabase.from('living_flat_ledger').upsert(
    {
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      flat_id: fromFlatId,
      advance_payment: round2(fromAdvance - amount),
      late_fee: fromLedger?.late_fee ?? 0,
      previous_due: fromLedger?.previous_due ?? 0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'maintenance_month_id,flat_id' }
  )
  if (fromError) {
    await setLivingError(dbErrorText(fromError.message, lang))
    redirect('/living/maintenance')
  }

  const { error: toError } = await supabase.from('living_flat_ledger').upsert(
    {
      apartment_id: apartment.id,
      maintenance_month_id: current.id,
      flat_id: toFlatId,
      advance_payment: round2((toLedger?.advance_payment ?? 0) + amount),
      late_fee: toLedger?.late_fee ?? 0,
      previous_due: toLedger?.previous_due ?? 0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'maintenance_month_id,flat_id' }
  )
  if (toError) {
    await setLivingError(dbErrorText(toError.message, lang))
    redirect('/living/maintenance')
  }

  const allFlats = await getFlats(supabase, apartment.id)
  const fromFlat = allFlats.find((f) => f.id === fromFlatId)
  const toFlat = allFlats.find((f) => f.id === toFlatId)
  if (fromFlat) await syncAdvanceApplicationPayment(supabase, apartment, fromFlat, current, userId)
  if (toFlat) await syncAdvanceApplicationPayment(supabase, apartment, toFlat, current, userId)

  const { error: logError } = await supabase.from('living_advance_transfers').insert({
    apartment_id: apartment.id,
    maintenance_month_id: current.id,
    from_flat_id: fromFlatId,
    to_flat_id: toFlatId,
    amount,
    transferred_by: userId,
  })
  if (logError) {
    await setLivingError(dbErrorText(logError.message, lang))
    redirect('/living/maintenance')
  }

  await setLivingNotice(t('transferred', { amount: formatCurrency(amount) }))
  redirect('/living/maintenance')
}

/** Reverses one logged transfer (adds the amount back to the source flat, takes it back off the destination) and removes the log entry — an undo, not just a record delete. */
async function deleteAdvanceTransferAction(id: string) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LMT, lang)

  const { data: transfer } = await supabase.from('living_advance_transfers').select('*').eq('id', id).eq('apartment_id', apartment.id).maybeSingle<AdvanceTransfer>()
  if (!transfer) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, transfer.maintenance_month_id)

  const [fromLedger, toLedger] = await Promise.all([
    getFlatLedger(supabase, transfer.maintenance_month_id, transfer.from_flat_id),
    getFlatLedger(supabase, transfer.maintenance_month_id, transfer.to_flat_id),
  ])

  const { error: fromError } = await supabase.from('living_flat_ledger').upsert(
    {
      apartment_id: apartment.id,
      maintenance_month_id: transfer.maintenance_month_id,
      flat_id: transfer.from_flat_id,
      advance_payment: round2((fromLedger?.advance_payment ?? 0) + transfer.amount),
      late_fee: fromLedger?.late_fee ?? 0,
      previous_due: fromLedger?.previous_due ?? 0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'maintenance_month_id,flat_id' }
  )
  if (fromError) {
    await setLivingError(dbErrorText(fromError.message, lang))
    redirect('/living/maintenance')
  }

  const { error: toError } = await supabase.from('living_flat_ledger').upsert(
    {
      apartment_id: apartment.id,
      maintenance_month_id: transfer.maintenance_month_id,
      flat_id: transfer.to_flat_id,
      advance_payment: round2((toLedger?.advance_payment ?? 0) - transfer.amount),
      late_fee: toLedger?.late_fee ?? 0,
      previous_due: toLedger?.previous_due ?? 0,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'maintenance_month_id,flat_id' }
  )
  if (toError) {
    await setLivingError(dbErrorText(toError.message, lang))
    redirect('/living/maintenance')
  }

  const { data: maintenanceMonth } = await supabase
    .from('living_maintenance_months')
    .select('*')
    .eq('id', transfer.maintenance_month_id)
    .maybeSingle<MaintenanceMonth>()
  const allFlats = await getFlats(supabase, apartment.id)
  const fromFlat = allFlats.find((f) => f.id === transfer.from_flat_id)
  const toFlat = allFlats.find((f) => f.id === transfer.to_flat_id)
  if (maintenanceMonth && fromFlat) await syncAdvanceApplicationPayment(supabase, apartment, fromFlat, maintenanceMonth, userId)
  if (maintenanceMonth && toFlat) await syncAdvanceApplicationPayment(supabase, apartment, toFlat, maintenanceMonth, userId)

  const { error: deleteError } = await supabase.from('living_advance_transfers').delete().eq('id', id).eq('apartment_id', apartment.id)
  if (deleteError) {
    await setLivingError(dbErrorText(deleteError.message, lang))
    redirect('/living/maintenance')
  }

  await setLivingNotice(t('transferUndone'))
  redirect('/living/maintenance')
}

async function publishAction() {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  // A thin adapter: the rules live in the backend service (lib/living/maintenance/publishPeriod.ts), which the versioned API endpoint also calls.
  const result = await publishCurrentPeriod({ supabase, apartment, userId })
  const lang = await getLang(), t = translator(LMT, lang)
  if (!result.ok) {
    await setLivingError(dbErrorText(result.error.message, lang))
    redirect('/living/maintenance')
  }
  const skipped = result.value.skippedVoidedExpenses.length
  if (skipped > 0) await setLivingError(t('publishedSkipped', { n: skipped }))
  await setLivingNotice(t('publishedNotice'))
  redirect('/living/maintenance')
}

export default async function LivingMaintenancePage() {
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/maintenance')
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LMT, lang)
  const thisMonth = monthKeyFor(new Date())
  const [maintenanceMonth, allFlats] = await Promise.all([getCurrentMaintenancePeriod(supabase, apartment.id), getFlats(supabase, apartment.id)])
  const flats = getBillableFlats(allFlats)
  const isFinalized = maintenanceMonth ? await isPeriodFinancialStatementLocked(supabase, apartment.id, maintenanceMonth.id) : false

  // Computed from THIS period's own relevant month (see getCommonWaterChargeForPeriod)
  // — not blindly "today," which would be wrong for any period reviewed after its own
  // range already ended (the normal case: you review last month's bill this month).
  const commonWaterCharge = maintenanceMonth ? await getCommonWaterChargeForPeriod(supabase, apartment, maintenanceMonth) : null

  // Warns before starting a new cycle if the one it's about to supersede
  // isn't actually finished — not published to Owners yet, or published but
  // never closed out with a Financial Statement (isFinalized). Null means
  // "fully finished, no warning needed" — the normal case once an admin
  // publishes both before moving on.
  const previousPeriodWarning = !maintenanceMonth
    ? null
    : maintenanceMonth.status !== 'published'
      ? t('warnUnpublished', { period: formatPeriodLabel(maintenanceMonth.month, maintenanceMonth.period_end, lang) })
      : !isFinalized
        ? t('warnNoStatement', { period: formatPeriodLabel(maintenanceMonth.month, maintenanceMonth.period_end, lang) })
        : null

  const ledgerRows = maintenanceMonth
    ? await Promise.all(
        flats.map(async (flat) => ({
          flat,
          ledger: await getFlatLedger(supabase, maintenanceMonth.id, flat.id),
          // Read-only, live — how much of the entered Advance is still left (or
          // still owed) once THIS period's own bill is applied against it. The
          // Advance/Previous due INPUTS below stay exactly what was entered —
          // total_due is computed from those entered figures, so collapsing an
          // input down to its own remaining would double-apply it (the bill
          // would look unpaid again even though the original entered amount
          // already fully covered it). This column exists so that doesn't have
          // to be worked out by hand.
          bill: await computeBillForFlat(supabase, apartment, flat, getRelevantWaterMonth(maintenanceMonth, thisMonth), { allFlats, maintenanceMonth }),
        }))
      )
    : []
  const flatsWithAdvance = ledgerRows.filter((row) => (row.ledger?.advance_payment ?? 0) > 0)
  const advanceTransfers = maintenanceMonth ? await getAdvanceTransfers(supabase, maintenanceMonth.id) : []
  const flatNoById = new Map(allFlats.map((f) => [f.id, f.flat_no]))

  // Default the "start a new period" form to the day after the current
  // period ends (or today's month, if none exists yet) — a sane one-click
  // default for the common case, freely overridden for a longer span.
  const defaultStart = maintenanceMonth ? addDays(maintenanceMonth.period_end, 1) : `${thisMonth}`
  const defaultEnd = lastDayOfMonth(defaultStart)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {maintenanceMonth ? t('maintenanceFor', { period: formatPeriodLabel(maintenanceMonth.month, maintenanceMonth.period_end, lang) }) : t('maintenance')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('waterMovedBefore')} <Link href="/living/water">{t('water')}</Link> {t('waterMovedAfter')}
      </p>

      {!maintenanceMonth && (
        <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
          <p className={theme.muted} style={{ marginBottom: '1rem' }}>
            {t('nothingEntered')}
          </p>
        </div>
      )}

      {maintenanceMonth && maintenanceMonth.status !== 'published' && !isFinalized && (
        <div
          className={theme.card}
          style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}
        >
          <div>
            <p className={theme.label} style={{ marginBottom: '0.3rem' }}>
              {t('readyToPublish')}
            </p>
            <p className={theme.muted}>{t('stillDraft')}</p>
          </div>
          <PublishButton action={publishAction} />
        </div>
      )}

      {maintenanceMonth && isFinalized && (
        <div className={theme.alertInfo} style={{ marginBottom: '1.5rem' }}>
          {t('finalizedNotice')}
        </div>
      )}

      {maintenanceMonth && (
        <Tabs
          tabs={[
            {
              id: 'items',
              label: t('lineItems'),
              content: (
                <>
                  {maintenanceMonth.status === 'published' && !isFinalized && (
                    <div className={theme.alertInfo}>
                      {t('publishedEditable')}
                    </div>
                  )}

                  <form action={saveAction}>
                    <div className={theme.card} style={{ marginBottom: '1rem' }}>
                      <div className={theme.tableScroll}>
                        <table className={theme.table}>
                          <thead>
                            <tr>
                              <th>{t('item')}</th>
                              <th className={theme.num}>{t('amount')}</th>
                              <th>{t('comment')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {maintenanceMonth.line_items.map((item, i) => {
                              const isCommonWaterItem = item.description.trim().toLowerCase() === COMMON_WATER_BILL_DESCRIPTION.toLowerCase()
                              const isCommonWaterLive = commonWaterCharge !== null && isCommonWaterItem
                              return (
                                <tr key={i}>
                                  <td>{item.description}</td>
                                  <td>
                                    <input
                                      name={`item_amount_${i}`}
                                      aria-label={t('amountFor', { item: item.description })}
                                      className={theme.input}
                                      type="number"
                                      step="0.01"
                                      value={isCommonWaterLive ? (commonWaterCharge as number) : undefined}
                                      defaultValue={isCommonWaterLive ? undefined : item.amount}
                                      disabled={isCommonWaterLive || isFinalized}
                                    />
                                    {isCommonWaterLive && (
                                      <p className={theme.muted} style={{ marginTop: '0.2rem' }}>
                                        {t('autoFilled')}
                                      </p>
                                    )}
                                    {isCommonWaterItem && commonWaterCharge === null && !isFinalized && (
                                      <p className={theme.muted} style={{ marginTop: '0.2rem' }}>
                                        {t('noSharedReading')}
                                      </p>
                                    )}
                                  </td>
                                  <td>
                                    <input name={`item_comment_${i}`} aria-label={t('commentFor', { item: item.description })} className={theme.input} defaultValue={item.comment ?? ''} disabled={isFinalized} />
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                      <button type="submit" className={theme.button} style={{ marginTop: '1rem' }} disabled={isFinalized}>
                        {t('save')}
                      </button>
                    </div>
                  </form>

                  <div className={theme.card} style={{ marginBottom: '1rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('addItem')}</h2>
                    <form action={addItemAction} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <div className={theme.field} style={{ marginBottom: 0, flex: 2 }}>
                        <label className={theme.label} htmlFor="new_item_description">{t('description')}</label>
                        <input id="new_item_description" name="description" className={theme.input} required disabled={isFinalized} />
                      </div>
                      <div className={theme.field} style={{ marginBottom: 0 }}>
                        <label className={theme.label} htmlFor="new_item_amount">{t('amount')}</label>
                        <input id="new_item_amount" name="amount" type="number" step="0.01" className={theme.input} disabled={isFinalized} />
                      </div>
                      <button type="submit" className={theme.buttonGhost} disabled={isFinalized}>
                        <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
                        {t('add')}
                      </button>
                    </form>

                    {!isFinalized && (
                      <>
                        <h2 className={homeStyles.sectionTitle} style={{ marginTop: '1.25rem' }}>
                          {t('removeItemTitle')}
                        </h2>
                        <div className={homeStyles.rowList}>
                          {maintenanceMonth.line_items.map((item, i) => (
                            <div key={i} className={homeStyles.row}>
                              <span>{item.description}</span>
                              <ConfirmSubmitButton
                                formAction={removeItemAction.bind(null, i)}
                                confirmMessage={t('removeItemConfirm', { item: item.description })}
                                className={theme.iconButtonDanger}
                                title={t('removeItem')}
                              >
                                <MaterialIcon name="delete" size={18} />
                              </ConfirmSubmitButton>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  <div className={theme.card}>
                    <div className={homeStyles.billLine}>
                      <span>{t('grandTotal')}</span>
                      <span className={theme.num}>{formatCurrency(maintenanceGrandTotal(maintenanceMonth.line_items))}</span>
                    </div>
                    {flats.length > 0 && (
                      <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                        {apartment.flat_split !== 'equal'
                          ? t('weightedSplit', { n: flats.length })
                          : apartment.shared_cost_divisor
                            ? t('equalSplitOverride', { n: apartment.shared_cost_divisor })
                            : t('equalSplit', { n: flats.length })}
                        {' · '}
                        {t('splitExample', {
                          flat: flats[0].flat_no,
                          amount: formatCurrency(
                            splitMaintenance(maintenanceGrandTotal(maintenanceMonth.line_items), flats, apartment.flat_split, apartment.shared_cost_divisor).get(flats[0].id) ?? 0
                          ),
                        })}
                      </p>
                    )}
                  </div>
                </>
              ),
            },
            {
              id: 'ledger',
              label: t('advanceDues'),
              content: (
                <>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {t('advanceDuesIntro')}
                  </p>
                  <div className={theme.card}>
                    <div className={theme.tableScroll}>
                      <table className={theme.table}>
                        <thead>
                          <tr>
                            <th>{t('flat')}</th>
                            <th className={theme.num}>{t('advancePayment')}</th>
                            <th className={theme.num}>{t('lateFee')}</th>
                            <th className={theme.num}>{t('previousDue')}</th>
                            <th className={theme.num}>{t('remaining')}</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerRows.map(({ flat, ledger, bill }) => {
                            const formId = `ledger-row-${flat.id}`
                            return (
                              <tr key={flat.id}>
                                <td>{flat.flat_no}</td>
                                <td>
                                  <input
                                    form={formId}
                                    name="advance"
                                    aria-label={t('fieldForFlat', { field: t('advancePayment'), flat: flat.flat_no })}
                                    className={theme.input}
                                    type="number"
                                    step="0.01"
                                    defaultValue={ledger?.advance_payment ?? 0}
                                    disabled={isFinalized}
                                  />
                                </td>
                                <td>
                                  <input
                                    form={formId}
                                    name="late_fee"
                                    aria-label={t('fieldForFlat', { field: t('lateFee'), flat: flat.flat_no })}
                                    className={theme.input}
                                    type="number"
                                    step="0.01"
                                    defaultValue={ledger?.late_fee ?? 0}
                                    disabled={isFinalized}
                                  />
                                </td>
                                <td>
                                  <input
                                    form={formId}
                                    name="previous_due"
                                    aria-label={t('fieldForFlat', { field: t('previousDue'), flat: flat.flat_no })}
                                    className={theme.input}
                                    type="number"
                                    step="0.01"
                                    defaultValue={ledger?.previous_due ?? 0}
                                    disabled={isFinalized}
                                  />
                                </td>
                                <td className={theme.num}>
                                  {bill.balance_remaining > 0 ? (
                                    <span className={theme.pillFlag}>{t('dueAmount', { amount: formatCurrency(bill.balance_remaining) })}</span>
                                  ) : bill.balance_remaining < 0 ? (
                                    bill.reimbursement_credit > 0.005 ? (
                                      <span className={theme.pillOk}>{t('reimbCredit', { amount: formatCurrency(-bill.balance_remaining) })}</span>
                                    ) : (
                                      <span className={theme.pillOk}>{t('advanceAmount', { amount: formatCurrency(-bill.balance_remaining) })}</span>
                                    )
                                  ) : (
                                    <span className={theme.pillOk}>{t('settledZero')}</span>
                                  )}
                                </td>
                                <td>
                                  {/* Scoped to this one flat_id — see saveLedgerRowAction's doc comment
                                      for why this replaced a single whole-table bulk-save form. */}
                                  <form id={formId} action={saveLedgerRowAction.bind(null, flat.id)}>
                                    <button type="submit" className={theme.buttonGhost} disabled={isFinalized} aria-label={t('fieldForFlat', { field: t('save'), flat: flat.flat_no })}>
                                      {t('save')}
                                    </button>
                                  </form>
                                </td>
                              </tr>
                            )
                          })}
                          {ledgerRows.length === 0 && (
                            <tr>
                              <td colSpan={6} className={theme.muted}>
                                {t('noBillableFlats')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className={theme.card} style={{ marginTop: '1.5rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('transferTitle')}</h2>
                    {isFinalized ? null : flatsWithAdvance.length === 0 ? (
                      <p className={theme.muted}>{t('noAdvanceToMove')}</p>
                    ) : (
                      <>
                        <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                          {t('transferIntro')}
                        </p>
                        <form action={transferAdvanceAction}>
                          <div className={homeStyles.grid}>
                            <div className={theme.field}>
                              <label className={theme.label} htmlFor="from_flat_id">
                                {t('fromFlat')}
                              </label>
                              <select id="from_flat_id" name="from_flat_id" className={theme.select} required>
                                {flatsWithAdvance.map(({ flat, ledger }) => (
                                  <option key={flat.id} value={flat.id}>
                                    {t('available', { flat: flat.flat_no, amount: formatCurrency(ledger?.advance_payment ?? 0) })}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className={theme.field}>
                              <label className={theme.label} htmlFor="to_flat_id">
                                {t('toFlat')}
                              </label>
                              <select id="to_flat_id" name="to_flat_id" className={theme.select} required>
                                {flats.map((flat) => (
                                  <option key={flat.id} value={flat.id}>
                                    {flat.flat_no}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className={theme.field}>
                              <label className={theme.label} htmlFor="transfer_amount">
                                {t('amount')}
                              </label>
                              <input id="transfer_amount" name="transfer_amount" className={theme.input} type="number" step="0.01" min="0.01" required />
                            </div>
                          </div>
                          <button type="submit" className={theme.button}>
                            {t('transfer')}
                          </button>
                        </form>
                      </>
                    )}
                  </div>

                  <div className={theme.card} style={{ marginTop: '1.5rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('transferHistory')}</h2>
                    {advanceTransfers.length > 0 ? (
                      <div className={theme.tableScroll}>
                        <table className={theme.table}>
                          <thead>
                            <tr>
                              <th>{t('when')}</th>
                              <th>{t('fromFlat')}</th>
                              <th>{t('toFlat')}</th>
                              <th className={theme.num}>{t('amount')}</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {advanceTransfers.map((tr) => (
                              <tr key={tr.id}>
                                <td>{new Date(tr.created_at).toLocaleString(DATE_LOCALE[lang])}</td>
                                <td>{flatNoById.get(tr.from_flat_id) ?? '—'}</td>
                                <td>{flatNoById.get(tr.to_flat_id) ?? '—'}</td>
                                <td className={theme.num}>{formatCurrency(tr.amount)}</td>
                                <td>
                                  {!isFinalized && (
                                    <ConfirmSubmitButton
                                      formAction={deleteAdvanceTransferAction.bind(null, tr.id)}
                                      confirmMessage={t('undoTransferConfirm')}
                                      className={theme.iconButtonDanger}
                                      title={t('undoTransfer')}
                                    >
                                      <MaterialIcon name="delete" size={20} />
                                    </ConfirmSubmitButton>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className={theme.muted}>{t('noTransfers')}</p>
                    )}
                  </div>
                </>
              ),
            },
            {
              id: 'period',
              label: t('billingPeriod'),
              content: (
                <>
                  {maintenanceMonth.status !== 'published' && (
                    <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                      <h2 className={homeStyles.sectionTitle}>{t('editPeriod')}</h2>
                      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                        {t('editPeriodIntro')}
                      </p>
                      <EditPeriodForm action={updatePeriodDatesAction} defaultStart={maintenanceMonth.month} defaultEnd={maintenanceMonth.period_end} />
                    </div>
                  )}

                  <div className={theme.card}>
                    <h2 className={homeStyles.sectionTitle}>{t('startNewPeriod')}</h2>
                    <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                      {t('startIntroShort')} {t('startIntroLong')} (<Link href="/living/expenses">{t('expensesLink')}</Link>)
                    </p>
                    <StartPeriodForm
                      action={startPeriodAction}
                      defaultStart={defaultStart}
                      defaultEnd={defaultEnd}
                      warningMessage={previousPeriodWarning}
                    />
                  </div>
                </>
              ),
            },
          ]}
        />
      )}

      {!maintenanceMonth && (
        <div className={theme.card}>
          <h2 className={homeStyles.sectionTitle}>{t('startNewPeriod')}</h2>
          <p className={theme.muted} style={{ marginBottom: '1rem' }}>
            {t('startIntroShort')}
          </p>
          <form action={startPeriodAction} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className={theme.field} style={{ marginBottom: 0 }}>
              <label className={theme.label} htmlFor="period_start">
                {t('fromDate')}
              </label>
              <input id="period_start" name="period_start" type="date" className={theme.input} defaultValue={defaultStart} required />
            </div>
            <div className={theme.field} style={{ marginBottom: 0 }}>
              <label className={theme.label} htmlFor="period_end">
                {t('toDate')}
              </label>
              <input id="period_end" name="period_end" type="date" className={theme.input} defaultValue={defaultEnd} required />
            </div>
            <button type="submit" className={theme.button}>
              {t('startPeriod')}
            </button>
          </form>
        </div>
      )}
    </>
  )
}

function addDays(dateString: string, days: number): string {
  const date = new Date(dateString)
  date.setDate(date.getDate() + days)
  return date.toISOString().slice(0, 10)
}

function lastDayOfMonth(dateString: string): string {
  const [year, month] = dateString.split('-').map(Number)
  return new Date(year, month, 0).toISOString().slice(0, 10)
}

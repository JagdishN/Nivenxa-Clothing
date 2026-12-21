import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentFinanceMode } from '@/lib/living/lifecycle'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice, setLivingWarning } from '@/lib/living/flash'
import { formatCurrency, formatInstant, formatPeriodLabel } from '@/lib/living/format'
import { maintenanceGrandTotal, round2, splitMaintenance } from '@/lib/living/billing'
import { buildRecoveryLines } from '@/lib/living/recovery/instalments'
import { getCarryForwardExpenses } from '@/lib/living/recovery/openExpenses'
import { publishCurrentPeriod } from '@/lib/living/maintenance/publishPeriod'
import { computeBillForFlat, computeCarryForward, getAdvanceTransfers, getBillableFlats,  getCommonWaterChargeForPeriod, getCurrentMaintenancePeriod, getFlatLedger, getFlats, getRelevantWaterMonth, isPeriodFinancialStatementLocked, refreshAdvanceLines } from '@/lib/living/queries'
import { readAll, readOne, WITH_TOTAL, writeProblem } from '@/lib/living/readOrFail'
import type { Apartment, Flat, MaintenanceLineItem, MaintenanceMonth } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LMT } from '@/app/living/_ui/text/legacyMaint'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
import ExtendPeriodForm from './ExtendPeriodForm'
import PublishButton from './PublishButton'
import PeriodMonthForm from './PeriodMonthForm'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import { GUARD } from '@/app/living/_ui/text/guard'
import { formNumber } from '@/lib/living/formNumber'
import { addMonths, freeMonths, isWholeMonth, lastOfMonth, monthAfter, monthFromForm } from '@/lib/living/periodMonths'
import { getApartmentRegion } from '@/lib/living/region'
import { nextDay } from '@/lib/living/zoneDates'
import { getApartmentToday, monthOf } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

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
 * After a change is saved: refresh the "advance applied" line of these flats (a display line only, see syncAdvanceApplicationPayment). When that does not work the change itself still stands, so the
 * person is told exactly that instead of "failed" or "done". Returns true when a warning was set.
 */
async function refreshLines(supabase: SupabaseClient, apartment: Apartment, flats: Flat[], period: MaintenanceMonth, userId: string): Promise<boolean> {
  const failed = await refreshAdvanceLines(supabase, apartment, flats, period, userId)
  if (failed.length === 0) return false
  await setLivingWarning(translator(LMT, await getLang())('advanceLinesFailed', { flats: failed.join(', ') }))
  return true
}

/**
 * Starts a brand-new billing period: one whole calendar month (RV-05; the
 * database refuses anything else). Becomes "the current period" immediately (getCurrentMaintenancePeriod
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
 *
 * Everything is read and worked out BEFORE anything is written; a read that fails
 * stops here. The period and the carried-forward amounts are then created in one
 * database transaction (living_start_period), which refuses an incomplete list.
 */
async function startPeriodAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LMT, lang)
  const periodStart = monthFromForm(formData.get('period_month'))
  if (!periodStart) return { error: t('chooseMonth') }
  const periodEnd = lastOfMonth(periodStart)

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

  const carried = priorPeriod ? await computeCarryForward(supabase, apartment, priorPeriod) : []
  const withAdvance = (priorPeriod ? await getFlats(supabase, apartment.id) : []).filter((f) => carried.some((c) => c.flat === f.id && c.advance > 0))
  const { data: inserted, error } = await supabase.rpc('living_start_period', {
    p_apartment: apartment.id, p_start: periodStart, p_end: periodEnd, p_lines: lineItems, p_prior: priorPeriod?.id ?? null, p_ledger: carried,
  })
  if (error || !inserted) return { error: error?.message ? dbErrorText(error.message, lang) : t('couldNotStart') }

  await refreshLines(supabase, apartment, withAdvance, inserted as MaintenanceMonth, userId)
  redirect('/living/maintenance')
}

/** Moves the open period to another whole month (no new row). A published period's dates, and those of a period that is not a whole month, are refused by the database. */
async function movePeriodAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)
  const month = monthFromForm(formData.get('period_month'))
  if (!month) return { error: t('chooseMonth') }
  const problem = writeProblem(await supabase.from('living_maintenance_months').update({ month, period_end: lastOfMonth(month) }).eq('id', current.id).eq('status', 'draft').select('id'))
  if (problem) return { error: dbErrorText(problem, lang) }
  await setLivingNotice(t('cycleUpdated'))
  redirect('/living/maintenance')
}

/**
 * RV-05: the one exception. The open period that is not a whole calendar month goes on to the end of its last month, with the costs the person reviewed (nothing is worked out by day). Once per period;
 * the database checks everything again and keeps the earlier dates and costs.
 */
async function extendPeriodAction(periodId: string, formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LMT, lang)
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current || current.id !== periodId) return { error: t('changedMeanwhile') }
  const lines: MaintenanceLineItem[] = []
  for (const [i, item] of current.line_items.entries()) {
    if (String(formData.get(`line_name_${i}`) ?? '') !== item.description) return { error: t('changedMeanwhile') }
    const amount = formNumber(formData, `line_amount_${i}`)
    if (amount === null) return { error: translator(GUARD, lang)('badNumber', { what: item.description }) }
    lines.push({ ...item, amount })
  }
  if (formData.has(`line_name_${current.line_items.length}`)) return { error: t('changedMeanwhile') }
  const waterMonth = monthFromForm(formData.get('water_month'))
  if (!waterMonth) return { error: t('chooseWaterMonth') }
  const { error } = await supabase.rpc('living_extend_period', {
    p_period: current.id, p_end: String(formData.get('seen_end') ?? '') || null, p_lines: lines, p_water_month: waterMonth,
    p_reason: String(formData.get('reason') ?? ''), p_confirm: formData.get('reviewed') === 'yes',
  })
  if (error) return { error: dbErrorText(error.message, lang) }
  await setLivingNotice(t('extended'))
  redirect('/living/maintenance')
}

async function saveAction(periodId: string, formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)

  // the lines the person saw are the lines there are now: otherwise an amount would land on another line
  if (current.id !== periodId || formData.has(`item_name_${current.line_items.length}`) || current.line_items.some((item, i) => String(formData.get(`item_name_${i}`) ?? '') !== item.description)) return { error: t('changedMeanwhile') }
  // the shared meter's line is filled in by the application, so its field is not sent; every other amount must be a number (an empty field is not 0)
  const amounts = current.line_items.map((item, i) => (formData.has(`item_amount_${i}`) ? formNumber(formData, `item_amount_${i}`) : item.amount))
  const unreadable = amounts.findIndex((a) => a === null)
  if (unreadable >= 0) return { error: translator(GUARD, lang)('badNumber', { what: current.line_items[unreadable].description }) }

  const lineItems: MaintenanceLineItem[] = current.line_items.map((item, i) => ({
    description: item.description,
    amount: amounts[i] as number,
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
        return { error: t('needComment', { item: current.line_items[i].description, from: formatCurrency(oldAmount), to: formatCurrency(newAmount) }) }
      }
    }
  }

  const syncedLineItems = syncCommonWaterAmount(lineItems, await getCommonWaterChargeForPeriod(supabase, apartment, current))
  const problem = writeProblem(await supabase.from('living_maintenance_months').update({ line_items: syncedLineItems }).eq('id', current.id).select('id'))
  if (problem) return { error: dbErrorText(problem, lang) }
  await setLivingNotice(t('saved'))
  redirect('/living/maintenance')
}

async function addItemAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang(), t = translator(LMT, lang)

  const description = String(formData.get('description') ?? '').trim()
  if (!description) return { error: t('needItemDescription') }
  const amount = formNumber(formData, 'amount')
  if (amount === null) return { error: translator(GUARD, lang)('badNumber', { what: t('amount') }) }

  const lineItems = syncCommonWaterAmount(
    [...current.line_items, { description, amount, comment: '', category: '' }],
    await getCommonWaterChargeForPeriod(supabase, apartment, current)
  )
  const problem = writeProblem(await supabase.from('living_maintenance_months').update({ line_items: lineItems }).eq('id', current.id).select('id'))
  if (problem) return { error: dbErrorText(problem, lang) }
  redirect('/living/maintenance')
}

async function removeItemAction(periodId: string, index: number, description: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)
  const lang = await getLang()
  if (current.id !== periodId || current.line_items[index]?.description !== description) {   // the list changed since the page was shown: the same place may now be another line
    await setLivingError(translator(LMT, lang)('changedMeanwhile'))
    redirect('/living/maintenance')
  }

  const lineItems = syncCommonWaterAmount(
    current.line_items.filter((_, i) => i !== index),
    await getCommonWaterChargeForPeriod(supabase, apartment, current)
  )
  const problem = writeProblem(await supabase.from('living_maintenance_months').update({ line_items: lineItems }).eq('id', current.id).select('id'))
  if (problem) {
    await setLivingError(dbErrorText(problem, lang))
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
async function saveLedgerRowAction(periodId: string, flatId: string, formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)

  const allFlats = await getFlats(supabase, apartment.id)
  const flat = getBillableFlats(allFlats).find((f) => f.id === flatId)
  const lang = await getLang(), t = translator(LMT, lang), bad = (what: string) => ({ error: translator(GUARD, lang)('badNumber', { what }) })
  if (!flat || current.id !== periodId) return { error: t('changedMeanwhile') }

  const advancePayment = formNumber(formData, 'advance'), lateFee = formNumber(formData, 'late_fee'), previousDue = formNumber(formData, 'previous_due')
  if (advancePayment === null) return bad(t('advancePayment'))
  if (lateFee === null) return bad(t('lateFee'))
  if (previousDue === null) return bad(t('previousDue'))

  const problem = writeProblem(await supabase.from('living_flat_ledger').upsert(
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
  ).select('id'))
  if (problem) return { error: t('flatError', { flat: flat.flat_no, reason: dbErrorText(problem, lang) }) }

  if (!(await refreshLines(supabase, apartment, [flat], current, userId))) await setLivingNotice(t('flatUpdated', { flat: flat.flat_no }))
  redirect('/living/maintenance')
}

/** Moves part or all of one flat's advance balance to another flat, for the current period — the source flat must have a positive advance to move from. */
async function transferAdvanceAction(formData: FormData): Promise<KeepResult> {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, current.id)

  const fromFlatId = String(formData.get('from_flat_id'))
  const lang = await getLang(), t = translator(LMT, lang)
  const toFlatId = String(formData.get('to_flat_id'))
  const amount = round2(formNumber(formData, 'transfer_amount') ?? 0)

  if (!fromFlatId || !toFlatId || fromFlatId === toFlatId) return { error: t('pickTwoFlats') }
  if (amount <= 0) return { error: t('transferAboveZero') }

  const [fromLedger, allFlats] = await Promise.all([getFlatLedger(supabase, current.id, fromFlatId), getFlats(supabase, apartment.id)])
  const fromAdvance = fromLedger?.advance_payment ?? 0
  if (fromAdvance <= 0) return { error: t('noAdvanceOnFlat') }
  if (amount > fromAdvance) return { error: t('onlyAvailable', { amount: formatCurrency(fromAdvance) }) }

  // both flats and the log line, or none of them
  const { error } = await supabase.rpc('living_transfer_advance', { p_period: current.id, p_from: fromFlatId, p_to: toFlatId, p_amount: amount })
  if (error) return { error: dbErrorText(error.message, lang) }

  if (!(await refreshLines(supabase, apartment, allFlats.filter((f) => f.id === fromFlatId || f.id === toFlatId), current, userId))) await setLivingNotice(t('transferred', { amount: formatCurrency(amount) }))
  redirect('/living/maintenance')
}

/**
 * Undoes one transfer: the amount goes back to the flat it came from. The database refuses it, and says what is missing, when the other flat no longer has that much advance (RV-04); it keeps the transfer in the
 * history, marked as undone.
 */
async function undoAdvanceTransferAction(id: string) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(LMT, lang)

  const transfer = readOne(await supabase.from('living_advance_transfers').select('maintenance_month_id, from_flat_id, to_flat_id, period:living_maintenance_months(*)').eq('id', id).eq('apartment_id', apartment.id).maybeSingle(), 'the transfer')
  if (!transfer) redirect('/living/maintenance')
  await assertPeriodNotFinalized(supabase, apartment, transfer.maintenance_month_id as string)
  const flats = (await getFlats(supabase, apartment.id)).filter((f) => f.id === transfer.from_flat_id || f.id === transfer.to_flat_id)

  // both flats and the log line, or none of them
  const { error } = await supabase.rpc('living_undo_advance_transfer', { p_transfer: id })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/maintenance')
  }

  if (!(await refreshLines(supabase, apartment, flats, transfer.period as unknown as MaintenanceMonth, userId))) await setLivingNotice(t('transferUndone'))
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
  const lines = result.value.advanceLinesNotRefreshed ?? []
  if (skipped > 0) await setLivingWarning(t('publishedSkipped', { n: skipped }))
  else if (lines.length > 0) await setLivingWarning(`${t('publishedNotice')} ${t('advanceLinesFailed', { flats: lines.join(', ') })}`)
  else await setLivingNotice(t('publishedNotice'))
  redirect('/living/maintenance')
}

export default async function LivingMaintenancePage() {
  if ((await currentFinanceMode()) === 'new') redirect('/living/finance/maintenance')
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(LMT, lang)
  const today = await getApartmentToday(supabase, apartment.id), thisMonth = monthOf(today)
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
          bill: await computeBillForFlat(supabase, apartment, flat, getRelevantWaterMonth(maintenanceMonth, today), { allFlats, maintenanceMonth }),
        }))
      )
    : []
  const flatsWithAdvance = ledgerRows.filter((row) => (row.ledger?.advance_payment ?? 0) > 0)
  const advanceTransfers = maintenanceMonth ? await getAdvanceTransfers(supabase, maintenanceMonth.id) : []
  const flatNoById = new Map(allFlats.map((f) => [f.id, f.flat_no]))

  const { zone } = await getApartmentRegion(supabase, apartment.id, today)
  // Whole months only. The next period: the first whole month after the current one (the usual choice) or one of the eleven after that. The open period can move to a free month after the period before it.
  const periods = await readAll<{ id: string; month: string; period_end: string }>('the billing periods', () => supabase.from('living_maintenance_months').select('id, month, period_end', WITH_TOTAL).eq('apartment_id', apartment.id).order('month').order('id'))
  const startMonths = maintenanceMonth ? freeMonths(monthAfter(maintenanceMonth.period_end), 12, periods) : freeMonths(addMonths(thisMonth, -11), 13, [])
  const wholeMonth = maintenanceMonth ? isWholeMonth(maintenanceMonth.month, maintenanceMonth.period_end) : true
  const others = periods.filter((p) => p.id !== maintenanceMonth?.id), before = others.filter((p) => maintenanceMonth && p.month < maintenanceMonth.month).at(-1)
  const moveMonths = maintenanceMonth && wholeMonth ? freeMonths(before ? monthAfter(before.period_end) : addMonths(maintenanceMonth.month, -11), 24, others) : []
  // a published period that ended inside a month: its remaining days belong to no period. They are named, not filled in.
  const uncovered = maintenanceMonth && maintenanceMonth.status === 'published' && maintenanceMonth.period_end !== lastOfMonth(maintenanceMonth.period_end)
    ? formatPeriodLabel(nextDay(maintenanceMonth.period_end), lastOfMonth(maintenanceMonth.period_end), lang) : null

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'maintenance')}
      </h1>
      {maintenanceMonth ? <p className={theme.muted}><strong>{t('maintenanceFor', { period: formatPeriodLabel(maintenanceMonth.month, maintenanceMonth.period_end, lang) })}</strong></p> : null}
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

                  <KeepForm action={saveAction.bind(null, maintenanceMonth.id)}>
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
                                <tr key={`${i}|${item.description}|${item.amount}|${item.comment ?? ''}`}>
                                  <td>{item.description}<input type="hidden" name={`item_name_${i}`} value={item.description} /></td>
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
                  </KeepForm>

                  <div className={theme.card} style={{ marginBottom: '1rem' }}>
                    <h2 className={homeStyles.sectionTitle}>{t('addItem')}</h2>
                    <KeepForm emptyAfter action={addItemAction} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <div className={theme.field} style={{ marginBottom: 0, flex: 2 }}>
                        <label className={theme.label} htmlFor="new_item_description">{t('description')}</label>
                        <input id="new_item_description" name="description" className={theme.input} required disabled={isFinalized} />
                      </div>
                      <div className={theme.field} style={{ marginBottom: 0 }}>
                        <label className={theme.label} htmlFor="new_item_amount">{t('amount')}</label>
                        <input id="new_item_amount" name="amount" type="number" step="0.01" className={theme.input} required disabled={isFinalized} />
                      </div>
                      <button type="submit" className={theme.buttonGhost} disabled={isFinalized}>
                        <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
                        {t('add')}
                      </button>
                    </KeepForm>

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
                                formAction={removeItemAction.bind(null, maintenanceMonth.id, i, item.description)}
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
                              <tr key={`${flat.id}|${ledger?.advance_payment ?? 0}|${ledger?.late_fee ?? 0}|${ledger?.previous_due ?? 0}`}>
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
                                  <KeepForm id={formId} action={saveLedgerRowAction.bind(null, maintenanceMonth.id, flat.id)}>
                                    <button type="submit" className={theme.buttonGhost} disabled={isFinalized} aria-label={t('fieldForFlat', { field: t('save'), flat: flat.flat_no })}>
                                      {t('save')}
                                    </button>
                                  </KeepForm>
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
                        <KeepForm emptyAfter action={transferAdvanceAction}>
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
                        </KeepForm>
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
                                <td>{formatInstant(tr.created_at, zone, lang)}</td>
                                <td>{flatNoById.get(tr.from_flat_id) ?? '—'}</td>
                                <td>{flatNoById.get(tr.to_flat_id) ?? '—'}</td>
                                <td className={theme.num}>{formatCurrency(tr.amount)}</td>
                                <td>
                                  {tr.undone_at ? <span className={theme.pill}>{t('undoneOn', { when: formatInstant(tr.undone_at, zone, lang) })}</span> : !isFinalized && (
                                    <ConfirmSubmitButton
                                      confirmLabel={t('undoTransfer')} pendingLabel={t('updating')}
                                      formAction={undoAdvanceTransferAction.bind(null, tr.id)}
                                      confirmMessage={t('undoTransferConfirm')}
                                      className={theme.iconButtonDanger}
                                      title={t('undoTransfer')}
                                    >
                                      <MaterialIcon name="undo" size={20} />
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
                  {maintenanceMonth.status !== 'published' && !wholeMonth && maintenanceMonth.period_end !== lastOfMonth(maintenanceMonth.period_end) && (
                    <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                      <h2 className={homeStyles.sectionTitle}>{t('extendTitle')}</h2>
                      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                        {t('extendIntro', { period: formatPeriodLabel(maintenanceMonth.month, maintenanceMonth.period_end, lang), end: formatPeriodLabel(maintenanceMonth.month, lastOfMonth(maintenanceMonth.period_end), lang) })}
                      </p>
                      <ExtendPeriodForm action={extendPeriodAction.bind(null, maintenanceMonth.id)} start={maintenanceMonth.month} end={maintenanceMonth.period_end} lines={maintenanceMonth.line_items} />
                    </div>
                  )}
                  {maintenanceMonth.status !== 'published' && wholeMonth && (
                    <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                      <h2 className={homeStyles.sectionTitle}>{t('editPeriod')}</h2>
                      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                        {t('editPeriodIntro')}
                      </p>
                      <PeriodMonthForm mode="move" action={movePeriodAction} months={moveMonths} selected={maintenanceMonth.month} warning={t('editWarning')} />
                    </div>
                  )}

                  <div className={theme.card}>
                    <h2 className={homeStyles.sectionTitle}>{t('startNewPeriod')}</h2>
                    <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                      {t('startIntroShort')} {t('startIntroLong')} (<Link href="/living/expenses">{t('expensesLink')}</Link>)
                    </p>
                    {uncovered ? <p className={theme.alertInfo} style={{ marginBottom: '1rem' }}>{t('uncoveredDays', { days: uncovered })}</p> : null}
                    <PeriodMonthForm mode="start" action={startPeriodAction} months={startMonths} selected={startMonths[0]} warning={previousPeriodWarning} />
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
          <PeriodMonthForm mode="start" action={startPeriodAction} months={startMonths} selected={thisMonth} warning={null} />
        </div>
      )}
    </>
  )
}

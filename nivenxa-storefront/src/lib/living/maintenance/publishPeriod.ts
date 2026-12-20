import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApiError } from '@nivenxa/contracts'
import type { PublishPeriodResponse, PublishPeriodReason } from '@nivenxa/contracts'
import { getBillableFlats, getCurrentMaintenancePeriod, getFlats, getRelevantWaterMonth, getMaintenanceMonth, getWaterReading, isPeriodFinancialStatementLocked, refreshAdvanceLines } from '../queries'
import type { Apartment, Flat, MaintenanceMonth } from '../types'
import { getApartmentToday } from '@/lib/living/today'

// BACKEND SERVICE (framework-independent): publishing the apartment's current maintenance period. The Next.js server action and the versioned API endpoint
// (/api/v1/living/maintenance/current/publish) both call THIS function, so web and mobile share one authoritative implementation. It knows nothing about
// pages, redirects, flash messages or HTTP: it takes an authenticated, RLS-bound client plus the caller's membership context and returns a typed result.
// It does not decide WHO may publish (the caller has already authenticated the member and checked the role; the database function re-checks both). The
// financial rules that must be atomic (recovery instalments, status change) run inside the database function living_publish_period, not here.

export interface PublishContext {
  /** A client that runs AS THE SIGNED-IN USER (row-level security applies). Never a service-role client. */
  supabase: SupabaseClient
  apartment: Apartment
  userId: string
}

export type PublishResult =
  | { ok: true; value: PublishPeriodResponse }
  | { ok: false; error: ApiError & { reason: PublishPeriodReason } }

const fail = (code: ApiError['code'], reason: PublishPeriodReason, message: string, details?: Record<string, unknown>): PublishResult => ({ ok: false, error: { code, reason, message, details } })

/** The read helpers this service uses, injectable so the rules can be tested without a database. Production uses the real ones from queries.ts. */
export interface PublishDeps {
  getCurrentMaintenancePeriod: typeof getCurrentMaintenancePeriod
  isPeriodFinancialStatementLocked: typeof isPeriodFinancialStatementLocked
  getFlats: typeof getFlats
  getWaterReading: typeof getWaterReading
  getMaintenanceMonth: typeof getMaintenanceMonth
  refreshAdvanceLines: typeof refreshAdvanceLines
  getApartmentToday: typeof getApartmentToday
}
const realDeps: PublishDeps = { getCurrentMaintenancePeriod, isPeriodFinancialStatementLocked, getFlats, getWaterReading, getMaintenanceMonth, refreshAdvanceLines, getApartmentToday }

const NOT_READ = 'Could not read everything needed to check this period, so it was not published. Nothing was changed. Please try again.'
const UNKNOWN = 'It could not be confirmed whether the period was published. Open the page again and check before you try once more.'

export async function publishCurrentPeriod({ supabase, apartment, userId }: PublishContext, deps: PublishDeps = realDeps): Promise<PublishResult> {
  const { getCurrentMaintenancePeriod, isPeriodFinancialStatementLocked, getFlats, getWaterReading, getMaintenanceMonth, refreshAdvanceLines, getApartmentToday } = deps
  let current: MaintenanceMonth | null, billableFlats: Flat[]
  const missing: string[] = []
  // Every check below needs a complete answer: a read that fails throws (readOrFail.ts) and nothing is published (RE-02).
  try {
    current = await getCurrentMaintenancePeriod(supabase, apartment.id)
    if (!current) return fail('not_found', 'no_current_period', 'There is no billing period to publish.')
    if (await isPeriodFinancialStatementLocked(supabase, apartment.id, current.id)) {
      return fail('locked', 'period_locked', "This period's Financial Statement has been published — it's permanently locked. Start a new billing cycle for further changes.")
    }

    // Each billable flat's own water charge is part of the bill residents see the moment this publishes. A flat with no reading, or only a previous reading and no
    // current one, would publish an incomplete bill, so it is blocked. Checked against THIS period's own relevant month (see getRelevantWaterMonth), not today.
    const relevantMonth = getRelevantWaterMonth(current, await getApartmentToday(supabase, apartment.id))
    billableFlats = getBillableFlats(await getFlats(supabase, apartment.id))
    for (const flat of billableFlats) {
      const reading = await getWaterReading(supabase, flat.id, relevantMonth)
      if (!reading || reading.previous_reading === null || reading.current_reading === null) missing.push(flat.flat_no)
    }
  } catch { return fail('internal', 'publish_failed', NOT_READ) }
  const readingsMissing = (flats: string[]) => fail('precondition_failed', 'water_readings_missing', `Can't publish — water readings are missing or incomplete for: ${flats.join(', ')}. Enter them on the Water page first.`, { flats })
  if (missing.length > 0) return readingsMissing(missing)

  // ONE database transaction: authorisation, recovery instalments and the status change succeed or fail together.
  const { data, error } = await supabase.rpc('living_publish_period', { p_period_id: current.id })
  let r = data as { result?: 'published' | 'already_published'; consumed?: { expense_id: string; instalment_no: number; of: number; amount: number | string }[]; skipped_voided?: string[] } | null
  if (error || !r) {
    if (error?.code === '42501') return fail('forbidden', 'forbidden', "You don't have permission to publish this period.")
    if (error?.code === '55000') {
      const named = /^water readings are missing or incomplete for: (.+)$/.exec(error.message)   // the database's own check (package 7o)
      return named ? readingsMissing(named[1].split(', ')) : fail('conflict', 'not_current_period', error.message)
    }
    if (error?.code) return fail('internal', 'publish_failed', 'Could not publish the period. Nothing was changed. Please try again.')
    // No answer from the database (a lost connection): the transaction may or may not have been completed. Ask again before saying anything.
    let now: MaintenanceMonth | null
    try { now = await getMaintenanceMonth(supabase, apartment.id, current.month) } catch { return fail('internal', 'publish_failed', UNKNOWN) }
    if (now?.status !== 'published') return fail('internal', 'publish_failed', 'Could not publish the period. Nothing was changed. Please try again.')
    r = { result: 'published' }
  }

  // maintenance_share stops being 0 the moment this period is published, which changes every billable flat's own charges: refresh each flat's advance-applied line. The publication
  // stands whatever happens here, so a line that could not be refreshed is reported, not turned into "could not publish".
  const notRefreshed = await refreshAdvanceLines(supabase, apartment, billableFlats, { ...current, status: 'published' }, userId)

  return {
    ok: true,
    value: {
      periodId: current.id,
      result: r.result ?? 'published',
      recoveryConsumed: (r.consumed ?? []).map((c) => ({ expenseId: c.expense_id, instalmentNo: c.instalment_no, of: c.of, amount: Number(c.amount) })),
      skippedVoidedExpenses: r.skipped_voided ?? [],
      ...(notRefreshed.length > 0 ? { advanceLinesNotRefreshed: notRefreshed } : {}),
    },
  }
}

/** Type guard helper for callers that only need the failure branch. */
export const isFailure = (r: PublishResult): r is Extract<PublishResult, { ok: false }> => !r.ok
export type { SupabaseClient }

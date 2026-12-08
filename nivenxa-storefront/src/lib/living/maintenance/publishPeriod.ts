import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApiError } from '@/platform/contracts/errors'
import type { PublishPeriodResponse, PublishPeriodReason } from '@/platform/contracts/living/maintenance'
import { monthKeyFor } from '../format'
import { getBillableFlats, getCurrentMaintenancePeriod, getFlats, getRelevantWaterMonth, getWaterReading, isPeriodFinancialStatementLocked, syncAdvanceApplicationPayment } from '../queries'
import type { Apartment, MaintenanceMonth } from '../types'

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
  syncAdvanceApplicationPayment: typeof syncAdvanceApplicationPayment
  now: () => Date
}
const realDeps: PublishDeps = { getCurrentMaintenancePeriod, isPeriodFinancialStatementLocked, getFlats, getWaterReading, syncAdvanceApplicationPayment, now: () => new Date() }

export async function publishCurrentPeriod({ supabase, apartment, userId }: PublishContext, deps: PublishDeps = realDeps): Promise<PublishResult> {
  const { getCurrentMaintenancePeriod, isPeriodFinancialStatementLocked, getFlats, getWaterReading, syncAdvanceApplicationPayment } = deps
  const current = await getCurrentMaintenancePeriod(supabase, apartment.id)
  if (!current) return fail('not_found', 'no_current_period', 'There is no billing period to publish.')
  if (await isPeriodFinancialStatementLocked(supabase, apartment.id, current.id)) {
    return fail('locked', 'period_locked', "This period's Financial Statement has been published — it's permanently locked. Start a new billing cycle for further changes.")
  }

  // Each billable flat's own water charge is part of the bill residents see the moment this publishes. A flat with no reading, or only a previous reading and no
  // current one, would publish an incomplete bill, so it is blocked. Checked against THIS period's own relevant month (see getRelevantWaterMonth), not today.
  const relevantMonth = getRelevantWaterMonth(current, monthKeyFor(deps.now()))
  const billableFlats = getBillableFlats(await getFlats(supabase, apartment.id))
  const missing: string[] = []
  for (const flat of billableFlats) {
    const reading = await getWaterReading(supabase, flat.id, relevantMonth)
    if (!reading || reading.previous_reading === null || reading.current_reading === null) missing.push(flat.flat_no)
  }
  if (missing.length > 0) return fail('precondition_failed', 'water_readings_missing', `Can't publish — water readings are missing or incomplete for: ${missing.join(', ')}. Enter them on the Water page first.`, { flats: missing })

  // ONE database transaction: authorisation, recovery instalments and the status change succeed or fail together.
  const { data, error } = await supabase.rpc('living_publish_period', { p_period_id: current.id })
  if (error) {
    if (error.code === '42501') return fail('forbidden', 'forbidden', "You don't have permission to publish this period.")
    if (error.code === '55000') return fail('conflict', 'not_current_period', error.message)
    return fail('internal', 'publish_failed', 'Could not publish the period. Nothing was changed. Please try again.')
  }
  const r = data as { result?: 'published' | 'already_published'; consumed?: { expense_id: string; instalment_no: number; of: number; amount: number | string }[]; skipped_voided?: string[] } | null

  // maintenance_share stops being 0 the moment this period is published, which changes every billable flat's own charges: resync each flat's advance-applied payment.
  const published: MaintenanceMonth = { ...current, status: 'published' }
  for (const flat of getBillableFlats(await getFlats(supabase, apartment.id))) await syncAdvanceApplicationPayment(supabase, apartment, flat, published, userId)

  return {
    ok: true,
    value: {
      periodId: current.id,
      result: r?.result ?? 'published',
      recoveryConsumed: (r?.consumed ?? []).map((c) => ({ expenseId: c.expense_id, instalmentNo: c.instalment_no, of: c.of, amount: Number(c.amount) })),
      skippedVoidedExpenses: r?.skipped_voided ?? [],
    },
  }
}

/** Type guard helper for callers that only need the failure branch. */
export const isFailure = (r: PublishResult): r is Extract<PublishResult, { ok: false }> => !r.ok
export type { SupabaseClient }

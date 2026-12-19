import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActionResponse, ApiError, CreateExpenseRequest, ExpenseAction, ExpenseActionRequest, FinanceErrorReason, PublishMaintenancePeriodResponse } from '@nivenxa/contracts'
import { isIdempotencyKey, isUuid, validateCreateExpense, validateExpenseAction } from '@nivenxa/validation'
import { explainCode } from '@/lib/living/messages'

// Finance API handlers (expenses, maintenance publication). Business rules and money live in the DATABASE (SECURITY DEFINER functions with explicit authorisation, see
// supabase/proposed/20261212100000_*.sql); this layer validates the request, calls ONE function through the CALLER'S client (so the database decides who may do what) and maps database
// refusals to stable API error codes. It never computes a financial figure and never uses a privileged client. LOCAL/UNAPPLIED: the functions it calls do not yet exist in any deployed database.

export interface PgErrorLike { code?: string; message?: string }
const REASONS: Record<string, { code: ApiError['code']; reason: FinanceErrorReason; message: string }> = {
  '28000': { code: 'unauthenticated', reason: 'not_allowed', message: 'Please sign in again.' },
  '42501': { code: 'forbidden', reason: 'not_allowed', message: 'You are not allowed to do that.' },
  PT404: { code: 'not_found', reason: 'not_found', message: 'That record was not found.' },
  '22023': { code: 'validation_failed', reason: 'invalid_request', message: 'The request is not valid.' },
  '23505': { code: 'conflict', reason: 'duplicate_or_idempotency_conflict', message: 'That has already been done, or the key was used for a different request.' },
  '23P01': { code: 'conflict', reason: 'overlapping_record', message: 'That overlaps an existing record.' },
  '55000': { code: 'conflict', reason: 'state_not_allowed', message: 'The record is not in a state that allows that.' },
  '23514': { code: 'conflict', reason: 'limit_exceeded', message: 'That would exceed what the records allow.' },
  '40001': { code: 'conflict', reason: 'stale_calculation', message: 'The figures changed; recalculate and try again.' },
  NXPUB: { code: 'conflict', reason: 'cycle_published', message: 'That billing cycle has already been published. Recovery can start in the next open cycle; confirm to continue.' },
  '23503': { code: 'validation_failed', reason: 'invalid_request', message: 'The request refers to something that does not exist here.' },
}
/** Stable mapping by Postgres error CODE (never by message text). Unknown codes are reported as internal without leaking database wording. */
export function mapDbError(err: PgErrorLike | null | undefined): ApiError {
  const hit = err?.code ? REASONS[err.code] : undefined
  // the two codes our own functions raise for a business refusal carry the function's authored sentence as an EXPLANATION (the stable message above is unchanged), so a person can see why; anything that looks like database wording is dropped
  const why = (err?.code === '22023' || err?.code === '55000') && err.message && err.message.length <= 300 && !/(relation|column|constraint|violates|pg_|public.|syntax|schema|sqlstate)/i.test(err.message) ? err.message : undefined
  // explanationCode/explanationParams (added later, optional) let a screen translate the explanation; existing consumers keep reading message/explanation unchanged
  const ex = why ? explainCode(why) : null
  if (hit) return { code: hit.code, reason: hit.reason, message: hit.message, ...(why ? { details: { explanation: why, ...(ex ? { explanationCode: ex.code, explanationParams: ex.params } : {}) } } : {}) }
  return { code: 'internal', reason: 'database_error', message: 'Something went wrong. Please try again.' }
}

export type HandlerResult<T> = { ok: true; value: T } | { ok: false; error: ApiError }
const bad = (field: string, message: string): HandlerResult<never> => ({ ok: false, error: { code: 'validation_failed', reason: 'invalid_request', message, details: { field } } })

async function rpc<T>(supabase: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<HandlerResult<T>> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { ok: false, error: mapDbError(error) }
  return { ok: true, value: data as T }
}

export async function createExpense(supabase: SupabaseClient, apartmentId: string, body: unknown): Promise<HandlerResult<{ id: string }>> {
  if (!isUuid(apartmentId)) return bad('apartmentId', 'A valid apartment id is required.')
  const v = validateCreateExpense(body)
  if (!v.ok) return bad(v.field, v.message)
  const r: CreateExpenseRequest = v.value
  const res = await rpc<string>(supabase, 'biz_create_expense', {
    p_apartment: apartmentId, p_category: r.category, p_party: r.vendorId ?? null, p_vendor_name: r.vendorName ?? null, p_description: r.description, p_amount: r.amount,
    p_expense_date: r.expenseDate, p_recognition_date: r.recognitionDate, p_treatment: r.treatment ?? null, p_funding: r.funding, p_paid_by_flat: r.paidByFlatId ?? null, p_fund: r.fundCode ?? null,
  })
  return res.ok ? { ok: true, value: { id: res.value } } : res
}

const ACTIONS: ExpenseAction[] = ['submit', 'approve', 'reject', 'recognise', 'void', 'decide-recovery', 'pay', 'schedule-recovery', 'return', 'review-duplicate', 'update']
export const isExpenseAction = (a: string): a is ExpenseAction => (ACTIONS as string[]).includes(a)

export async function expenseAction(supabase: SupabaseClient, expenseId: string, action: string, body: unknown, idempotencyKey: string | null = null): Promise<HandlerResult<ActionResponse>> {
  if (!isUuid(expenseId)) return bad('expenseId', 'A valid expense id is required.')
  if (!isExpenseAction(action)) return { ok: false, error: { code: 'not_found', reason: 'not_found', message: 'Unknown action.' } }
  const v = validateExpenseAction(action, body)
  if (!v.ok) return bad(v.field, v.message)
  const r: ExpenseActionRequest = v.value
  if (action === 'pay' && !isIdempotencyKey(idempotencyKey)) return bad('Idempotency-Key', 'An Idempotency-Key header of 8 to 120 characters is required.')
  let res: HandlerResult<unknown>
  switch (action) {
    case 'submit': res = await rpc(supabase, 'biz_submit_expense', { p_expense: expenseId }); break
    case 'approve': res = await rpc(supabase, 'biz_approve_expense', { p_expense: expenseId }); break
    case 'reject': res = await rpc(supabase, 'biz_reject_expense', { p_expense: expenseId, p_reason: r.reason }); break
    case 'recognise': res = await rpc(supabase, 'biz_recognise_expense', { p_expense: expenseId }); break
    case 'void': res = await rpc(supabase, 'biz_void_expense', { p_expense: expenseId, p_reason: r.reason, ...(r.date ? { p_date: r.date } : {}) }); break
    case 'pay': res = await rpc(supabase, 'biz_pay_expense', { p_expense: expenseId, p_key: idempotencyKey, p_date: r.date ?? new Date().toISOString().slice(0, 10), p_amount: r.amount, p_from: r.from ?? 'BANK' }); break
    case 'schedule-recovery': { if (r.months === undefined && r.firstCycle === undefined) { const p = await rpc<string>(supabase, 'biz_create_planned_recovery_schedule', { p_expense: expenseId, p_confirm_shift: r.confirmShift ?? false }); if (!p.ok) return p; return { ok: true, value: { ok: true, scheduleId: p.value } } }
      const s = await rpc<string>(supabase, 'biz_create_recovery_schedule', { p_expense: expenseId, p_months: r.months ?? null, p_first_cycle: r.firstCycle ?? null, p_allocation: r.allocation ?? 'equal', p_exempt_flats: r.exemptFlatIds ?? [] }); if (!s.ok) return s; return { ok: true, value: { ok: true, scheduleId: s.value } } }
    case 'decide-recovery': res = await rpc(supabase, 'biz_decide_recovery', { p_expense: expenseId, p_decision: r.decision }); break
    // package 7l (resident claims): return for correction, possible-duplicate review, and the claimant's change of a draft or returned claim
    case 'return': res = await rpc(supabase, 'biz_return_expense', { p_expense: expenseId, p_reason: r.reason }); break
    case 'review-duplicate': res = await rpc(supabase, 'biz_review_duplicate', { p_expense: expenseId, p_decision: r.duplicateDecision, p_reason: r.reason }); break
    case 'update': res = await rpc(supabase, 'biz_update_expense_claim', { p_expense: expenseId, p_amount: r.amount ?? null, p_expense_date: r.expenseDate ?? null, p_category: r.category ?? null, p_vendor_name: r.vendorName ?? null, p_description: r.description ?? null, p_previous_claim: r.previousClaimId ?? null }); break
  }
  if (!res.ok) return res
  const d = (res.value ?? {}) as { txn_id?: string; replayed?: boolean }
  return { ok: true, value: { ok: true, ...(d.txn_id ? { transactionId: d.txn_id } : {}), ...(d.replayed ? { replayed: true } : {}) } }
}

/** Publication needs an idempotency key (Idempotency-Key header) so a retry after a network failure can never publish twice. */
export async function publishPeriod(supabase: SupabaseClient, periodId: string, idempotencyKey: string | null): Promise<HandlerResult<PublishMaintenancePeriodResponse>> {
  if (!isUuid(periodId)) return bad('periodId', 'A valid period id is required.')
  if (!isIdempotencyKey(idempotencyKey)) return bad('Idempotency-Key', 'An Idempotency-Key header of 8 to 120 characters is required.')
  const res = await rpc<{ period_id: string; regular_txn_id: string | null; recovery_txn_id: string | null; total_billed: number | string; instalments_consumed?: number; replayed: boolean }>(supabase, 'biz_publish_period', { p_period: periodId, p_key: idempotencyKey })
  if (!res.ok) return res
  const d = res.value
  return { ok: true, value: { periodId: d.period_id, regularTransactionId: d.regular_txn_id ?? null, recoveryTransactionId: d.recovery_txn_id ?? null, totalBilled: Number(d.total_billed), instalmentsConsumed: d.instalments_consumed ?? 0, replayed: !!d.replayed } }
}

/** Read-only views (the database filters by the caller's membership and flat; nothing is filtered or computed here). */
export const FINANCE_VIEWS = {
  contexts: 'biz_v_my_contexts',
  expenditure: 'biz_v_common_expenditure',
  expenseManagement: 'biz_v_expense_management',
  recovery: 'biz_v_recovery_progress',
  periods: 'biz_v_period_summary',
  bills: 'biz_v_maintenance_bills',
  advances: 'biz_v_advances',
  reimbursements: 'biz_v_reimbursements',
  billItems: 'biz_v_bill_items',
  waterReadings: 'biz_v_water_readings',
  waterSources: 'biz_v_water_sources',
  waterRecovery: 'biz_v_water_consumption_recovery',
  paymentHistory: 'biz_v_resident_payments',
  allocationHistory: 'biz_v_payment_allocation_history',
  // manager-only tables (row-level security allows managers only): persistent configuration and period inputs
  billPreview: 'biz_v_period_bill_preview',
  approvalPolicy: 'biz_v_approval_policy',
  expensePayments: 'biz_expense_payments',
  recoverySchedules: 'biz_recovery_schedules',
  recoveryInstalments: 'biz_recovery_instalments',
  expenseApprovals: 'biz_v_expense_approvals',
  charges: 'biz_maint_charges',
  waterMeters: 'biz_water_meters',
  waterSupply: 'biz_water_supply_entries',
  waterRule: 'biz_water_rules',
  waterSnapshots: 'biz_water_period_snapshots',
  // package 6b
  expenseCycle: 'biz_v_expense_cycle',
  expenseDocuments: 'biz_v_expense_documents',
  // package 7l (resident claims): the caller's own flat's claims, settlements and history; the managers' review of resident claims
  myExpenseClaims: 'biz_v_my_expense_claims',
  myClaimSettlements: 'biz_v_my_claim_settlements',
  myClaimEvents: 'biz_v_my_claim_events',
  expenseClaimReview: 'biz_v_expense_claim_review',
  expenseCorrections: 'biz_v_expense_corrections',
  recoveryPlans: 'biz_expense_recovery_plans',
  // package 6 (water extensions) and 6d (maintenance policies): read-only views for managers
  waterTariffs: 'biz_v_water_tariffs',
  waterConfig: 'biz_v_water_config',
  billingConsolidated: 'biz_v_billing_consolidated',
  apartmentDashboard: 'biz_v_apartment_dashboard',
  flatLedger: 'biz_v_flat_ledger',
  flatPosition: 'biz_v_flat_position',
  myNotifications: 'biz_v_my_notifications',
  utilityMeterFaults: 'biz_v_utility_meter_faults',
  readingPhotos: 'biz_v_reading_photos',
  readingPhotoItems: 'biz_v_reading_photo_items',
  readingPhotoEvents: 'biz_v_reading_photo_events',
  extractionUsage: 'biz_v_extraction_usage',
  readingDrafts: 'biz_v_reading_drafts',
  meterFaults: 'biz_v_meter_faults',
  meterFaultNotices: 'biz_v_meter_fault_notices',
  meterFaultCharges: 'biz_v_meter_fault_charges',
  meterReplacements: 'biz_v_meter_replacements',
  meterFaultEvents: 'biz_v_meter_fault_events',
  meterFaultPolicy: 'biz_v_meter_fault_policy',
  meterHealth: 'biz_v_meter_health',
  meterEvidence: 'biz_v_meter_evidence',
  waterFlatModes: 'biz_v_water_flat_modes',
  waterMeterExceptions: 'biz_v_water_meter_mappings',
  waterGapPolicy: 'biz_v_water_gap_policy',
  waterGapCarryforwards: 'biz_v_water_gap_carryforwards',
  waterCommonEstimates: 'biz_v_water_common_estimates',
  waterBillingDetail: 'biz_v_water_billing_detail',
  commonWaterComponent: 'biz_v_common_water_component',
  maintenancePolicies: 'biz_v_maintenance_policies',
  policyExpenseBasis: 'biz_v_policy_expense_basis',
  maintenancePolicyIssues: 'biz_v_maintenance_policy_issues',
  periodFinancialReport: 'biz_v_period_financial_report',
  facilities: 'biz_v_facilities',
  expenseCategories: 'biz_v_expense_categories',
  billingConfig: 'biz_v_billing_config',
  dueDateHistory: 'biz_v_due_date_history',
  billedService: 'biz_v_billed_service',
  billLines: 'biz_v_bill_lines',
  billDues: 'biz_v_bill_dues',
  flatDueExtensions: 'biz_v_flat_due_extensions',
  serviceGaps: 'biz_v_service_gaps',
  changeRequests: 'biz_v_change_requests',
  changeImpact: 'biz_v_change_impact',
  changeDetails: 'biz_v_change_details',
  changeFlatEffects: 'biz_v_change_flat_effects',
  approvalRules: 'biz_v_approval_rules',
  maintenanceBudgets: 'biz_v_maintenance_budgets',
  budgetLines: 'biz_v_budget_lines',
  budgetReconciliations: 'biz_v_budget_reconciliations',
  budgetReconciliationLines: 'biz_v_budget_reconciliation_lines',
  serviceGapSchedule: 'biz_v_service_gap_schedule',
  skippedService: 'biz_v_skipped_service',
  supplementaryPeriods: 'biz_v_supplementary_periods',
  expenseResponsibility: 'biz_v_expense_responsibility',
  categoryPolicies: 'biz_v_category_policies',
  waterSupplyModes: 'biz_v_water_supply_modes',
  expenseTreatmentOverrides: 'biz_v_expense_treatment_overrides',
  flatConfig: 'biz_v_flat_config',
  flatDirectory: 'biz_v_flat_directory',
  apartmentSetup: 'biz_v_apartment_setup',
  importBatches: 'biz_v_import_batches',
  importRows: 'biz_v_import_rows',
  expectedResidents: 'biz_v_expected_residents',
  flatOccupancy: 'biz_v_flat_occupancy',
  bankStatements: 'biz_v_bank_statements',
  bankStageRows: 'biz_v_bank_stage_rows',
  bankLines: 'biz_v_bank_lines',
  bankMatches: 'biz_v_bank_matches',
  bankBookItems: 'biz_v_bank_book_items',
  bankReconciliations: 'biz_v_bank_reconciliations',
  meterReadingBasis: 'biz_v_meter_reading_basis',
  notificationGaps: 'biz_v_notification_gaps',
  apartmentProfile: 'biz_v_apartment_profile',
  members: 'biz_v_members',
  memberRoles: 'biz_v_member_roles',   // CS-02 (package 7m): each role's start, end and time zone
  moneyAccounts: 'biz_v_money_accounts',
  // packages 6u to 6x: opening balances and earlier records, approval-rule requests, other income and transfers, receipts
  cutover: 'biz_v_cutover',
  openingBatches: 'biz_v_opening_batches',
  openingItems: 'biz_v_opening_items',
  earlierRecords: 'biz_v_earlier_records',
  approvalPolicyRequests: 'biz_v_approval_policy_requests',
  incomeCategories: 'biz_v_income_categories',
  funds: 'biz_v_funds',
  moneyEntries: 'biz_v_money_entries',
  moneyDocuments: 'biz_v_money_documents',
  otherIncome: 'biz_v_other_income',
  receipts: 'biz_v_receipts',
  // packages 6y to 7b: approval governance, the independent opening-balance reviewer, refundable deposits, the flat money summary
  governanceRequests: 'biz_v_governance_requests',
  openingReviewers: 'biz_v_opening_reviewers',
  openingReviewLog: 'biz_v_opening_review_log',
  myReviews: 'biz_v_my_reviews',
  reviewItems: 'biz_v_review_items',
  reviewEarlierRecords: 'biz_v_review_earlier_records',
  depositPurposes: 'biz_v_deposit_purposes',
  deposits: 'biz_v_deposits',
  depositEntries: 'biz_v_deposit_entries',
  flatMoneySummary: 'biz_v_flat_money_summary',
  governanceRecovery: 'biz_v_governance_recovery',
  recoveryObjections: 'biz_v_recovery_objections',
  advanceTransfers: 'biz_v_advance_transfers',
  // packages 7d to 7f: financial requests waiting for a second person, automatic bill adjustment, late payment charges
  financialRequests: 'biz_v_financial_requests',
  billAdjustments: 'biz_v_bill_adjustments',
  adjustmentSettings: 'biz_v_adjustment_settings',
  lateCharges: 'biz_v_late_charges',
  lateChargeProposals: 'biz_v_late_charge_proposals',
  lateChargePolicies: 'biz_v_late_charge_policies',
  billDisputes: 'biz_v_bill_disputes',
  // package 7g: what each payment settled (bills, charge adjustments, late charges), charge adjustments with what is left, money received but not yet applied
  manualAdjustments: 'biz_v_manual_adjustments',
  paymentSettlements: 'biz_v_payment_settlements',
  unappliedMoney: 'biz_v_unapplied_money',
  // package 7h: per flat, what happened to advances and to money owed to residents (received, transferred, automatic, by hand, refunded, remaining)
  creditBreakdown: 'biz_v_credit_breakdown',
  // package 7i: spending by month, heading, fund and kind, from the same ledger rows as the financial statement (managers only)
  reportSpending: 'biz_v_report_spending',
} as const
export type FinanceViewName = keyof typeof FINANCE_VIEWS
/** Optional equality filters a caller may add (validated by shape; the database still filters by who they are). */
const FILTERS: Record<string, RegExp> = { request_id: /^[0-9a-f-]{36}$/i, period_id: /^[0-9a-f-]{36}$/i, month: /^\d{4}-\d{2}-01$/, flat_id: /^[0-9a-f-]{36}$/i, status: /^[a-z_]{1,30}$/, expense_id: /^[0-9a-f-]{36}$/i, fault_id: /^[0-9a-f-]{36}$/i, batch_id: /^[0-9a-f-]{36}$/i, statement_id: /^[0-9a-f-]{36}$/i, line_id: /^[0-9a-f-]{36}$/i, money_account_id: /^[0-9a-f-]{36}$/i, meter_id: /^[0-9a-f-]{36}$/i, entry_id: /^[0-9a-f-]{36}$/i, payment_id: /^[0-9a-f-]{36}$/i, receipt_id: /^[0-9a-f-]{36}$/i, head: /^[a-z_]{1,20}$/, direction: /^(charge|credit)$/, kind: /^[a-z_]{1,30}$/, record_type: /^[a-z_]{1,40}$/, deposit_id: /^[0-9a-f-]{36}$/i, reviewer_id: /^[0-9a-f-]{36}$/i, adjustment_id: /^[0-9a-f-]{36}$/i, target_kind: /^[a-z_]{1,20}$/ }
/** One page of a view, read in the database (range + order), newest first by default. Asks for one row more than the page to know whether another page follows
 *  (the synthetic acceptance client does not count rows). Optional date bounds apply to the ordering column. */
export async function readViewPage(supabase: SupabaseClient, view: FinanceViewName, apartmentId: string, opts: { order: string; desc?: boolean; page: number; size: number; filters?: Record<string, string>; from?: string; to?: string; search?: { column: string; text: string } }): Promise<HandlerResult<{ rows: unknown[]; more: boolean }>> {
  if (!isUuid(apartmentId)) return bad('apartmentId', 'A valid apartment id is required.')
  if (!/^[a-z_]{1,40}$/.test(opts.order)) return bad('order', 'That ordering is not valid.')
  for (const [k, v] of Object.entries(opts.filters ?? {})) if (!FILTERS[k] || !FILTERS[k].test(v)) return bad(k, 'That filter is not valid.')
  for (const d of [opts.from, opts.to]) if (d !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return bad('date', 'That date is not valid.')
  if (opts.search && (!/^[a-z_]{1,40}$/.test(opts.search.column) || opts.search.text.length > 60)) return bad('search', 'That search is not valid.')
  const size = Math.min(Math.max(opts.size, 1), 100), page = Math.max(0, Math.floor(opts.page))
  let q = supabase.from(FINANCE_VIEWS[view]).select('*').eq('apartment_id', apartmentId)
  for (const [k, v] of Object.entries(opts.filters ?? {})) q = q.eq(k, v)
  if (opts.from) q = q.gte(opts.order, opts.from)
  if (opts.to) q = q.lte(opts.order, opts.to)
  if (opts.search && opts.search.text.trim()) q = q.ilike(opts.search.column, `%${opts.search.text.trim().replace(/[%_\\]/g, (c) => '\\' + c)}%`)
  const { data, error } = await q.order(opts.order, { ascending: !(opts.desc ?? true) }).range(page * size, page * size + size)
  if (error) return { ok: false, error: mapDbError(error) }
  const rows = data ?? []
  return { ok: true, value: { rows: rows.slice(0, size), more: rows.length > size } }
}
/** Reads a view. By default the first 500 rows. With opts.all the view is read in pages of 500 by opts.order until it ends (up to 20 pages, 10,000 rows), so an apartment with hundreds of flats is never silently cut off. */
export async function readView(supabase: SupabaseClient, view: FinanceViewName, apartmentId: string | null, filters: Record<string, string> = {}, opts: { all?: boolean; order?: string } = {}): Promise<HandlerResult<unknown[]>> {
  if (apartmentId !== null && !isUuid(apartmentId)) return bad('apartmentId', 'A valid apartment id is required.')
  if (opts.order !== undefined && !/^[a-z_]{1,40}$/.test(opts.order)) return bad('order', 'That ordering is not valid.')
  for (const [k, v] of Object.entries(filters)) if (!FILTERS[k] || !FILTERS[k].test(v)) return bad(k, 'That filter is not valid.')
  const build = (from: number, to: number) => {
    let q = opts.all ? supabase.from(FINANCE_VIEWS[view]).select('*').range(from, to) : supabase.from(FINANCE_VIEWS[view]).select('*').limit(500)
    if (opts.order) q = q.order(opts.order)
    if (apartmentId) q = q.eq('apartment_id', apartmentId)
    for (const [k, v] of Object.entries(filters)) q = q.eq(k, v)
    return q
  }
  const out: unknown[] = []
  for (let page = 0; page < (opts.all ? 20 : 1); page++) {
    const { data, error } = await build(page * 500, page * 500 + 499)
    if (error) return { ok: false, error: mapDbError(error) }
    out.push(...(data ?? []))
    if (!data || data.length < 500) break
  }
  return { ok: true, value: out }
}

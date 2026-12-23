// PLATFORM CONTRACT (version 1): Living finance API: expenses, recovery, maintenance publication. Pure TypeScript, shared by web and mobile.
// These shapes describe requests and responses of /api/v1/living/finance/*. Money amounts are JSON numbers with at most the apartment currency's decimals; the server (and the database) re-validate everything.
// STATUS: implemented locally against the PROPOSED, unapplied database migrations; not deployed, not validated against Supabase.

export type ExpenseTreatment = 'operating' | 'capital' | 'prepaid'
export type ExpenseFunding = 'payable' | 'bank' | 'cash' | 'resident' | 'reserve'
export type RecoveryDecision = 'none' | 'recover'
export type ExpenseAction = 'submit' | 'approve' | 'reject' | 'recognise' | 'void' | 'decide-recovery' | 'pay' | 'schedule-recovery' | 'return' | 'review-duplicate' | 'update'
/** package 7l (resident claims): the outcome of a possible-duplicate review */
export type DuplicateDecision = 'not_duplicate' | 'duplicate'
export type RecoveryAllocation = 'equal' | 'area' | 'fixed'

export interface CreateExpenseRequest {
  category: string
  description: string
  amount: number
  expenseDate: string
  recognitionDate: string
  treatment?: ExpenseTreatment
  funding: ExpenseFunding
  vendorId?: string
  vendorName?: string
  paidByFlatId?: string
  fundCode?: string
}
export interface ExpenseActionRequest {
  /** Required for reject and void. */
  reason?: string
  /** Required for decide-recovery. */
  decision?: RecoveryDecision
  /** Optional date of a void's reversal (YYYY-MM-DD). */
  date?: string
  /** pay: the amount paid now (may be partial). Needs an Idempotency-Key header. */
  amount?: number
  /** pay: where the money came from (default BANK). */
  from?: string
  /** schedule-recovery: number of monthly instalments (default one per cycle), first cycle (YYYY-MM-01) and allocation. */
  months?: number
  firstCycle?: string
  allocation?: RecoveryAllocation
  exemptFlatIds?: string[]
  /** package 6b: scheduling from the saved plan; true accepts the next open cycle when the planned one has since been published */
  confirmShift?: boolean
  /** package 7l, review-duplicate: the decision (with a reason of 10 to 300 characters; return needs one too) */
  duplicateDecision?: DuplicateDecision
  /** package 7l, update (the claimant, draft or returned claim only): the fields to change; amount above is reused */
  expenseDate?: string
  category?: string
  vendorName?: string
  description?: string
  previousClaimId?: string
}
export interface IdResponse { id: string }
export interface ActionResponse { ok: true; transactionId?: string; replayed?: boolean; scheduleId?: string }
export interface PublishMaintenancePeriodResponse { periodId: string; regularTransactionId: string | null; recoveryTransactionId: string | null; totalBilled: number; instalmentsConsumed: number; replayed: boolean }

/** Stable reasons returned in ApiError.reason for database refusals (never parse the message text). */
export const FINANCE_ERROR_REASONS = ['not_allowed', 'not_found', 'invalid_request', 'duplicate_or_idempotency_conflict', 'state_not_allowed', 'limit_exceeded', 'stale_calculation', 'overlapping_record', 'cycle_published', 'database_error'] as const
export type FinanceErrorReason = (typeof FINANCE_ERROR_REASONS)[number]

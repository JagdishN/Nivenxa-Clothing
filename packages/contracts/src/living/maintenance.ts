// PLATFORM CONTRACT, Living v1: maintenance period publication. Pure TypeScript shared by the web app and the mobile apps; it describes the wire format only.
// The rules themselves (water readings required, recovery instalments consumed, one transaction) live in the backend service and the database, never here.

/** POST /api/v1/living/maintenance/current/publish: no request body. Requires a signed-in admin or treasurer of the apartment. */
export interface ConsumedInstalment {
  expenseId: string
  /** 1-based instalment number consumed by this publication. */
  instalmentNo: number
  of: number
  /** Decimal amount in the apartment's currency, two decimals. */
  amount: number
}
export interface PublishPeriodResponse {
  periodId: string
  /** 'published' now, or 'already_published' if a concurrent or repeated call had already done it (nothing was consumed twice). */
  result: 'published' | 'already_published'
  recoveryConsumed: ConsumedInstalment[]
  /** Voided recovery expenses that were NOT consumed; the administrator should remove their lines from the bill if they should not be billed. */
  skippedVoidedExpenses: string[]
  /** Flat numbers whose "advance applied" display line could not be refreshed after the publication. The publication itself stands and the amounts are right. Absent when there are none. */
  advanceLinesNotRefreshed?: string[]
}
export const PUBLISH_PERIOD_REASONS = ['no_current_period', 'period_locked', 'water_readings_missing', 'not_current_period', 'forbidden', 'publish_failed'] as const
export type PublishPeriodReason = (typeof PUBLISH_PERIOD_REASONS)[number]

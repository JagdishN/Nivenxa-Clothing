// The pure rules of the apartment lifecycle screens (package 7k); the server read is in lifecycle.ts. See lifecycle.ts for what each state means.
export type LifecycleState = 'legacy' | 'migrating' | 'openings_posted' | 'active'
export type FinanceMode = 'legacy' | 'migrating' | 'new'
export interface ApartmentLifecycle {
  apartmentId: string
  state: LifecycleState
  cutoverDate: string | null
  openingStatus: string | null
  activatedAt: string | null
  hasEarlierRecords: boolean
}

const STATES: readonly string[] = ['legacy', 'migrating', 'openings_posted', 'active']

/** Turns a row of biz_v_apartment_lifecycle into a lifecycle; anything malformed is null (unknown). */
export function parseLifecycle(row: unknown): ApartmentLifecycle | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  if (typeof r.apartment_id !== 'string' || typeof r.state !== 'string' || !STATES.includes(r.state)) return null
  return {
    apartmentId: r.apartment_id,
    state: r.state as LifecycleState,
    cutoverDate: typeof r.cutover_date === 'string' ? r.cutover_date : null,
    openingStatus: typeof r.opening_status === 'string' ? r.opening_status : null,
    activatedAt: typeof r.activated_at === 'string' ? r.activated_at : null,
    hasEarlierRecords: r.has_earlier_records === true,
  }
}

/**
 * The screens for the CURRENT apartment.
 * - module off for this deployment: the earlier screens, as before.
 * - lifecycle unknown (the lifecycle package is not installed on this database, or the view could not be read): the previous behaviour; the database still refuses what the lifecycle does not allow.
 * - a lifecycle for ANOTHER apartment: never reused; fails closed to the migration notice.
 * - an apartment without earlier records that is not set up yet is a NEW apartment: its normal start (the set-up gate of the finance screens) applies.
 */
export function financeModeFor(moduleOn: boolean, apartmentId: string, lc: ApartmentLifecycle | null): FinanceMode {
  if (!moduleOn) return 'legacy'
  if (!lc) return 'new'
  if (lc.apartmentId !== apartmentId) return 'migrating'
  switch (lc.state) {
    case 'active':
      return 'new'
    case 'migrating':
    case 'openings_posted':
      return 'migrating'
    default:
      return lc.hasEarlierRecords ? 'legacy' : 'new'
  }
}

/** While an apartment migrates, only these finance screens open: preparing and approving the opening balances, and reading the earlier records. */
export const MIGRATION_PATHS = ['/living/finance/opening', '/living/finance/history'] as const
export function pathOpenDuringMigration(path: string | null | undefined): boolean {
  if (!path) return false
  return MIGRATION_PATHS.some((p) => path === p || path.startsWith(p + '/'))
}


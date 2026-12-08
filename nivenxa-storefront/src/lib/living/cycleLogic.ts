// Pure rules for showing and resolving the billing-cycle choice of an expense's recovery. The DATABASE decides the cycles (biz_expense_cycle_for, package 6c: the expense date, the apartment's billing context and publication
// status together); this module only turns its answer into wording and into the plan to send. No framework, no financial calculation.
export interface CycleInfo {
  expense_month: string; billing_started: boolean; billing_start: string; natural_month: string; natural_published: boolean
  default_month: string; next_month: string; choice: 'current_next' | 'next_only'; default_is_current_month: boolean; before_billing_start: boolean
}
export interface RecoveryValue { cycle: 'current' | 'next'; spread: 'no' | 'yes'; months: string }
export const DEFAULT_RECOVERY: RecoveryValue = { cycle: 'current', spread: 'no', months: '2' }
export const MIN_MONTHS = 2, MAX_MONTHS = 24

export const monthLabel = (m: string): string => new Date(`${m.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** The plan to send, or the inline problem. */
export function resolvePlan(cycle: CycleInfo, v: RecoveryValue): { ok: true; firstCycle: string; months: number } | { ok: false; field: 'months'; message: string } {
  const firstCycle = cycle.choice === 'next_only' || v.cycle === 'current' ? cycle.default_month : cycle.next_month
  if (v.spread === 'no') return { ok: true, firstCycle: firstCycle.slice(0, 10), months: 1 }
  const raw = v.months.trim()
  if (!/^\d+$/.test(raw)) return { ok: false, field: 'months', message: `Enter a whole number of months from ${MIN_MONTHS} to ${MAX_MONTHS}.` }
  const n = Number(raw)
  if (n < MIN_MONTHS || n > MAX_MONTHS) return { ok: false, field: 'months', message: `The number of months must be from ${MIN_MONTHS} to ${MAX_MONTHS}.` }
  return { ok: true, firstCycle: firstCycle.slice(0, 10), months: n }
}

/** The information line shown INSTEAD of the current/next choice when the cycle for the expense period is already published; null when the choice is offered. */
export function cycleNotice(c: CycleInfo, today: Date = new Date()): string | null {
  if (c.choice !== 'next_only') return null
  const target = monthLabel(c.default_month)
  const thisMonth = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`
  return c.natural_month.slice(0, 7) === thisMonth
    ? `This expense will be included in the next billing cycle — ${target}, as the current cycle has already been published.`
    : `This expense will be included in the next billing cycle — ${target}, as the billing cycle for ${monthLabel(c.natural_month)} has already been published.`
}
/** An extra note when the expense is dated before billing began (it is recovered from the first billing cycle, never from an earlier month). */
export function beforeBillingNote(c: CycleInfo): string | null {
  return c.before_billing_start ? `This expense is dated before billing began. It will be recovered from ${monthLabel(c.natural_month)}, the first billing cycle.` : null
}
export const currentLabel = (c: CycleInfo): string => (c.default_is_current_month ? `Current billing cycle (${monthLabel(c.default_month)})` : `Billing cycle for this expense (${monthLabel(c.default_month)})`)

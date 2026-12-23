import type { SupabaseClient } from '@supabase/supabase-js'
import { majeeraCostTotal, tankerCostTotal } from './billing'
import { getExistingSourceRefs, getRatesForSupply, getWaterPricing, getWaterSupplyCost } from './queries'
import type { ExpenseSource, MaintenanceMonth } from './types'

const WATER_TANKER_CATEGORY = 'Water Tankers'
const MAJEERA_CATEGORY = 'Majeera Water'

export interface SyncCandidate {
  sourceRef: string
  source: ExpenseSource
  category: string
  amount: number
}
export type SyncPlan = { ok: true; waterMonth: string; rows: SyncCandidate[] } | { ok: false; why: 'no_rates' | 'no_quantity' | 'month_unknown'; waterMonth: string }

/**
 * The month whose water belongs to this period's expenses: the period's own month, not the month of the day on which somebody presses the button (RV-03: on 3 November the October expenses got November's
 * water). null for a period that is not a calendar month and whose water month was never named: it is not guessed.
 */
export function expenseWaterMonth(period: MaintenanceMonth): string | null {
  if (period.water_month) return period.water_month
  return period.month.endsWith('-01') && period.period_end.slice(0, 7) === period.month.slice(0, 7) ? period.month : null
}

/** What a month's water cost, by supplier. Only meaningful for a month that can be priced (getWaterPricing). */
export async function billedWater(supabase: SupabaseClient, apartmentId: string, month: string): Promise<{ tankers: number; majeera: number }> {
  const cost = await getWaterSupplyCost(supabase, apartmentId, month)
  const rates = cost && (await getRatesForSupply(supabase, apartmentId, month, cost))
  return cost && rates ? { tankers: tankerCostTotal(cost, rates), majeera: majeeraCostTotal(cost) } : { tankers: 0, majeera: 0 }
}

/**
 * What Maintenance and Water still have to hand over to this period's expenses. Used by the preview and by the action, so that they cannot differ. Each line is taken over once: what is already there is left
 * out here, and the database refuses the same line twice (living_expenses_source_ref_key). Water whose price is not known stops the whole, instead of being left out without a word.
 */
export async function computeSyncCandidates(supabase: SupabaseClient, apartmentId: string, period: MaintenanceMonth): Promise<SyncPlan> {
  const month = expenseWaterMonth(period)
  if (!month) return { ok: false, why: 'month_unknown', waterMonth: period.month }
  const [existing, pricing] = await Promise.all([getExistingSourceRefs(supabase, period.id), getWaterPricing(supabase, apartmentId, month)])
  if (pricing.state === 'no_rates' || pricing.state === 'no_quantity') return { ok: false, why: pricing.state, waterMonth: month }

  const rows: SyncCandidate[] = []
  for (const item of period.line_items) if (item.amount > 0) rows.push({ sourceRef: `maintenance:${item.description}`, source: 'maintenance_sync', category: item.description, amount: item.amount })
  const water = await billedWater(supabase, apartmentId, month)
  if (water.tankers > 0) rows.push({ sourceRef: 'water:tanker', source: 'water_sync', category: WATER_TANKER_CATEGORY, amount: water.tankers })
  if (water.majeera > 0) rows.push({ sourceRef: 'water:majeera', source: 'water_sync', category: MAJEERA_CATEGORY, amount: water.majeera })
  return { ok: true, waterMonth: month, rows: rows.filter((r) => !existing.has(r.sourceRef)) }
}

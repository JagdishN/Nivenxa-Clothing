import type { SupabaseClient } from '@supabase/supabase-js'
import type { Expense } from '../types'

// Expense recovery (interim "split across months" mechanism): reading the expenses that still have instalments to bill. Moved out of queries.ts, which holds
// unrelated domains. Runs as the signed-in user, so row-level security decides what is visible.

/** Open recovery expenses of an apartment: real splits with instalments left, NEVER voided (a voided expense is not recovered). */
export async function getCarryForwardExpenses(supabase: SupabaseClient, apartmentId: string): Promise<Expense[]> {
  const { data } = await supabase
    .from('living_expenses')
    .select('*')
    .eq('apartment_id', apartmentId)
    .gt('carry_forward_remaining', 0)
    .gt('carry_forward_months', 0)
    .is('voided_at', null) // a voided expense is never recovered
  return data ?? []
}


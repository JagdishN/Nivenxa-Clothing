import type { SupabaseClient } from '@supabase/supabase-js'
import { LivingReadError, readOne } from './readOrFail'

// "Today" of an apartment (package 7q, DT-01 and DT-02). The DATABASE answers, from the time zone in the apartment's own settings (or, before it has any, from the regional template it will be set up
// with). The server's clock zone, the browser's zone, UTC and a fixed +5:30 are never used for a date that a rule or a form depends on; if the day cannot be read, the page or action stops
// (LivingReadError), it does not guess. The database checks every date again when something is saved.
export const NOT_A_MEMBER = 'not a member'
export async function getApartmentToday(supabase: SupabaseClient, apartmentId: string): Promise<string> {
  const day = readOne(await supabase.rpc('living_apartment_today', { p_apartment: apartmentId }), "the apartment's date") as unknown
  if (day === null) throw new LivingReadError("the apartment's date", NOT_A_MEMBER)   // the database answers null only to a person who does not belong to the apartment
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(day)) throw new LivingReadError("the apartment's date")
  return day.slice(0, 10)
}
/** The first day of the month of a day: '2026-12-21' is '2026-12-01'. */
export const monthOf = (day: string): string => day.slice(0, 7) + '-01'

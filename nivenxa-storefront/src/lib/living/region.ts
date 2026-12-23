import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readOne } from './readOrFail'
import { getApartmentToday } from './today'
import { validZone } from './roleExpiry'
import { dayInZone } from './zoneDates'

/**
 * The apartment's own time zone and financial year, for SHOWING dates (RV-13). Which day it is, is still only ever asked from the database (today.ts).
 * zone null: not known. The caller then shows the time in UTC and says "UTC"; it never shows another zone's time as if it were local.
 */
export interface ApartmentRegion { zone: string | null; fyStartMonth: number | null; fyStartDay: number | null }

export const getApartmentRegion = cache(async (supabase: SupabaseClient, apartmentId: string, today: string): Promise<ApartmentRegion> => {
  const inForce = readOne(await supabase.from('fnd_apartment_settings').select('timezone, fy_start_month, fy_start_day').eq('apartment_id', apartmentId).lte('effective_from', today)
    .order('effective_from', { ascending: false }).limit(1).maybeSingle(), "the apartment's settings")
  // as in the database (biz_i_fy_start): before the first settings begin, the first ones
  const row = inForce ?? readOne(await supabase.from('fnd_apartment_settings').select('timezone, fy_start_month, fy_start_day').eq('apartment_id', apartmentId).order('effective_from').limit(1).maybeSingle(), "the apartment's settings")
  if (row) return { zone: validZone(row.timezone), fyStartMonth: row.fy_start_month, fyStartDay: row.fy_start_day }
  // an apartment on its earlier screens has no settings yet: the zone of the template it will be set up with, as the database does for "today", and only while it gives the database's day
  const template = readOne(await supabase.from('fnd_regional_templates').select('timezone').eq('code', 'IN').maybeSingle(), 'the regional settings')
  const zone = validZone(template?.timezone)
  return { zone: zone && dayInZone(new Date(), zone) === today ? zone : null, fyStartMonth: null, fyStartDay: null }
})

/** For the frame around every page: the zone, or null when it cannot be told. The page inside still stops by itself when it needs the day; the pages that correct the settings must stay open. */
export async function getZoneForDisplay(supabase: SupabaseClient, apartmentId: string): Promise<string | null> {
  try { return (await getApartmentRegion(supabase, apartmentId, await getApartmentToday(supabase, apartmentId))).zone } catch { return null }
}

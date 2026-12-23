// Which financial screens an apartment uses, decided from the DATABASE's lifecycle of THAT apartment (package 7k, biz_v_apartment_lifecycle), never from the deployment flag alone,
// the route or anything kept in the browser. The database enforces the same lifecycle on every write; these screens only show the matching workflow and say plainly why.
//   legacy           the apartment keeps its earlier screens (bills, payments, expenses of the earlier records)
//   migrating        earlier records frozen or opening balances in preparation: only the opening balances and the history are open, with a status message
//   openings_posted  opening balances posted, waiting for the administrator's activation: the same, and the administrator can activate
//   active           activated, or a new apartment with nothing to migrate: the new financial screens
import { cache } from 'react'
import { requireMembership } from './auth'
import { financeModuleEnabled } from './syntheticUi'
import { financeModeFor, parseLifecycle, type ApartmentLifecycle, type FinanceMode } from './lifecycleRules'

export * from './lifecycleRules'

/** One read per request PER APARTMENT ID: switching apartments can never reuse another apartment's lifecycle. */
const readLifecycle = cache(async (apartmentId: string): Promise<ApartmentLifecycle> => {
  const { supabase } = await requireMembership()
  const { data, error } = await supabase.from('biz_v_apartment_lifecycle').select('apartment_id, state, cutover_date, opening_status, activated_at, has_earlier_records').eq('apartment_id', apartmentId).maybeSingle()
  // RV-12: an apartment whose state is not known opens neither the earlier nor the new screens. The error page (with "Try again") says the page could not be shown.
  const lc = error ? null : parseLifecycle(data)
  if (!lc) throw new Error('Living: the state of the apartment could not be read')
  return lc
})

export async function currentLifecycle(): Promise<ApartmentLifecycle> {
  const { apartment } = await requireMembership()
  return readLifecycle(apartment.id)
}

export async function currentFinanceMode(): Promise<FinanceMode> {
  const on = financeModuleEnabled()
  if (!on) return 'legacy'
  const { apartment } = await requireMembership()
  return financeModeFor(on, apartment.id, await readLifecycle(apartment.id))
}

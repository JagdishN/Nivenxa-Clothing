import type { SupabaseClient } from '@supabase/supabase-js'
import { httpStatusFor, type ApiError, type ApiResponse } from '@nivenxa/contracts'
import { authenticateRequest, type AuthResult, type VerifiedIdentity } from '@/platform/server/auth'
import { createLivingServerClient } from '../supabaseServer'
import { authorizeFlatRead, type Decision, type FlatRow, type MembershipRow } from './access'
import { flatContacts, getFlatWithContact, withContact, getCurrentMaintenancePeriod, getAllPaymentsForFlat, computeBillForFlat, getFlatLedgerHistory, getRelevantWaterMonth } from '../queries'
import type { Apartment, Flat } from '../types'
import { toDashboard, toLedgerResponse, toMe, toPaymentHistory } from './mappers'
import type { DashboardResponse, FlatLedgerResponse, MeResponse, PaymentHistoryResponse } from '@nivenxa/contracts'
import { readOne } from '@/lib/living/readOrFail'
import { getApartmentToday } from '@/lib/living/today'
import { databaseLevelProblemCached } from '@/lib/living/databaseLevel'

/** Living's authentication: the platform abstraction with Living's cookie client for web callers. */
export async function authenticateLiving(request: Request): Promise<AuthResult> {
  const auth = await authenticateRequest(request, { cookieClient: createLivingServerClient })
  if (!auth.ok) return auth
  const problem = await databaseLevelProblemCached(auth.identity.supabase)   // never work on a database that lacks the corrections this application relies on
  if (problem === 'too_old') return { ok: false, error: { code: 'precondition_failed', reason: 'database_update_needed', message: 'Nivenxa Living is being updated. Nothing was changed. Please try again later.' } }
  if (problem) return { ok: false, error: { code: 'internal', reason: 'database_unavailable', message: 'The records could not be read right now. Nothing was changed. Please try again.' } }
  return auth
}

/** JSON answer with the stable contract envelope. Never cached; the answer depends on who asks. */
export function apiJson<T>(status: number, body: ApiResponse<T>): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', Vary: 'Authorization, Cookie' } })
}
export const apiError = (error: ApiError): Response => apiJson(httpStatusFor(error.code), { error })
export const apiOk = <T,>(data: T): Response => apiJson(200, { data })

/** Rows below are read through the CALLER'S client, so row-level security decides what exists for them. */
export async function loadMemberships(supabase: SupabaseClient, userId: string): Promise<MembershipRow[]> {
  const res = await supabase.from('living_memberships').select('id, user_id, apartment_id, flat_id, role').eq('user_id', userId)
  return (readOne(res, 'the memberships') ?? []) as MembershipRow[]   // a failed read is not "no membership" (RV-08)
}

export async function getMe(identity: VerifiedIdentity): Promise<MeResponse> {
  const { supabase, userId } = identity
  const memberships = await loadMemberships(supabase, userId)
  const aptIds = [...new Set(memberships.map((m) => m.apartment_id))]
  const flatIds = memberships.map((m) => m.flat_id).filter((x): x is string => !!x)
  const [apts, flats] = await Promise.all([
    aptIds.length ? supabase.from('living_apartments').select('id, name').in('id', aptIds) : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
    flatIds.length ? supabase.from('living_flats').select('id, apartment_id, flat_no').in('id', flatIds) : Promise.resolve({ data: [] as { id: string; apartment_id: string; flat_no: string }[], error: null }),
  ])
  // R51B: owner names come from living_v_flat_contacts (own flat, or the apartment's managers), never from the table's contact columns.
  const flatRows = (readOne<unknown>(flats, 'the flats') ?? []) as { id: string; apartment_id: string; flat_no: string }[]
  const named = await Promise.all(flatRows.map(async (f) => withContact(f, await flatContacts(supabase, f.apartment_id))))
  return toMe(userId, memberships, (readOne<unknown>(apts, 'the apartments') ?? []) as { id: string; name: string }[], named.map((f) => ({ id: f.id, flat_no: f.flat_no, owner_name: f.owner_name })))
}

export interface FlatAccess { identity: VerifiedIdentity; flat: Flat; apartment: Apartment }
export async function loadFlatAccess(identity: VerifiedIdentity, flatId: string): Promise<Decision<FlatAccess>> {
  const { supabase, userId } = identity
  const flat = await getFlatWithContact(supabase, null, flatId)
  const memberships = await loadMemberships(supabase, userId)
  const decision = authorizeFlatRead(userId, memberships, flatId, (flat as FlatRow | null) ?? null)
  if (!decision.ok) return decision
  const apartment = readOne(await supabase.from('living_apartments').select('*').eq('id', flat!.apartment_id).maybeSingle<Apartment>(), 'the apartment')
  if (!apartment) return { ok: false, error: { code: 'not_found', reason: 'flat_not_found', message: 'That flat was not found.' } }
  return { ok: true, value: { identity, flat: flat!, apartment } }
}

export async function getFlatDashboard({ identity, flat, apartment }: FlatAccess): Promise<DashboardResponse> {
  const { supabase } = identity
  const period = await getCurrentMaintenancePeriod(supabase, apartment.id)
  const month = getRelevantWaterMonth(period, await getApartmentToday(supabase, apartment.id))
  const [bill, payments] = await Promise.all([computeBillForFlat(supabase, apartment, flat, month, { maintenanceMonth: period }), getAllPaymentsForFlat(supabase, apartment.id, flat.id)])
  return toDashboard(apartment, flat, period, bill, payments)
}
export async function getFlatLedgerApi({ identity, flat, apartment }: FlatAccess): Promise<FlatLedgerResponse> {
  return toLedgerResponse(flat.id, await getFlatLedgerHistory(identity.supabase, apartment, flat))
}
export async function getFlatPaymentsApi({ identity, flat, apartment }: FlatAccess): Promise<PaymentHistoryResponse> {
  return toPaymentHistory(flat.id, await getAllPaymentsForFlat(identity.supabase, apartment.id, flat.id))
}

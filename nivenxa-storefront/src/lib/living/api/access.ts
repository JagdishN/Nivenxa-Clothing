import type { ApiError } from '@nivenxa/contracts'
import { isUuid } from '@nivenxa/validation'
import type { LivingRole } from '../types'

// Authorisation for the Living read APIs. PURE: it only decides from rows the user's own (RLS-bound) client returned, so nothing the client typed
// (a flat id, an apartment id, a role) is trusted: ids are only looked up among the caller's own rows, and the role comes from the database.
export interface MembershipRow { id: string; user_id: string; apartment_id: string; flat_id: string | null; role: LivingRole }
export interface FlatRow { id: string; apartment_id: string }

export type Decision<T> = { ok: true; value: T } | { ok: false; error: ApiError }
const fail = (code: ApiError['code'], reason: string, message: string): Decision<never> => ({ ok: false, error: { code, reason, message } })

/**
 * May `userId` read this flat's ledger, payments and dashboard?
 *   * the flat does not exist or is not visible to the caller (row-level security hides other apartments' flats): 404, so existence is not revealed;
 *   * an administrator or treasurer of the flat's apartment: yes;
 *   * a resident: only the flat their own membership is linked to; any other flat in the same apartment: 403.
 */
export function authorizeFlatRead(userId: string, memberships: MembershipRow[], flatId: string, flat: FlatRow | null): Decision<MembershipRow> {
  if (!isUuid(flatId)) return fail('validation_failed', 'invalid_flat_id', 'The flat id is not valid.')
  if (!flat || flat.id !== flatId) return fail('not_found', 'flat_not_found', 'That flat was not found.')
  const mine = memberships.filter((m) => m.user_id === userId && m.apartment_id === flat.apartment_id)
  if (mine.length === 0) return fail('not_found', 'flat_not_found', 'That flat was not found.')
  const management = mine.find((m) => m.role === 'admin' || m.role === 'treasurer')
  if (management) return { ok: true, value: management }
  const own = mine.find((m) => m.flat_id === flat.id)
  if (own) return { ok: true, value: own }
  return fail('forbidden', 'not_your_flat', 'You can only view your own flat.')
}

/** Which apartment does a management action apply to? Several memberships need an explicit, validated choice. */
export function chooseManagementApartment(userId: string, memberships: MembershipRow[], requestedApartmentId: string | null): Decision<MembershipRow> {
  const managed = memberships.filter((m) => m.user_id === userId && (m.role === 'admin' || m.role === 'treasurer'))
  if (requestedApartmentId !== null) {
    if (!isUuid(requestedApartmentId)) return fail('validation_failed', 'invalid_apartment_id', 'The apartment id is not valid.')
    const hit = managed.find((m) => m.apartment_id === requestedApartmentId)
    if (hit) return { ok: true, value: hit }
    // A member of that apartment without management rights is told so; a stranger gets the same answer as a missing apartment.
    return memberships.some((m) => m.user_id === userId && m.apartment_id === requestedApartmentId)
      ? fail('forbidden', 'forbidden', 'Only an administrator or treasurer can do this.')
      : fail('not_found', 'apartment_not_found', 'That apartment was not found.')
  }
  if (managed.length === 1) return { ok: true, value: managed[0] }
  if (managed.length > 1) return fail('validation_failed', 'apartment_required', 'Choose which apartment this applies to.')
  return fail('forbidden', 'forbidden', 'Only an administrator or treasurer can do this.')
}

// PLATFORM CONTRACT, Living v1: who the signed-in user is and which apartments/flats they belong to.
// GET /api/v1/living/me. Wire format only; the server derives everything from the verified session, never from client-supplied ids.

export type LivingRole = 'admin' | 'treasurer' | 'owner'

export interface FlatSummary {
  id: string
  flatNo: string
  ownerName: string | null
}

export interface MembershipSummary {
  membershipId: string
  apartmentId: string
  apartmentName: string
  role: LivingRole
  /** The flat this membership is linked to; null for a management member with no flat of their own. */
  flat: FlatSummary | null
}

export interface MeResponse {
  userId: string
  /** Every apartment the user belongs to (a user may belong to several). Empty until they join one. */
  memberships: MembershipSummary[]
}

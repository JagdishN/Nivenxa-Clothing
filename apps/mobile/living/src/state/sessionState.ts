// Pure session and selection state (no React, no storage), so the rules can be tested without a device.
import type { MeResponse, MembershipSummary } from '@nivenxa/contracts'
import type { Locale } from '@nivenxa/localisation'

export interface SessionState {
  signedIn: boolean
  userId: string | null
  memberships: MembershipSummary[]
  apartmentId: string | null
  flatId: string | null
  locale: Locale
}
export const initialState: SessionState = { signedIn: false, userId: null, memberships: [], apartmentId: null, flatId: null, locale: 'en' }

export type SessionAction =
  | { type: 'signedIn'; me: MeResponse }
  | { type: 'selectApartment'; apartmentId: string }
  | { type: 'selectFlat'; flatId: string }
  | { type: 'setLocale'; locale: Locale }
  | { type: 'signedOut' }

/** Distinct apartments, in membership order. */
export function apartmentsOf(s: SessionState): Array<{ id: string; name: string }> {
  const seen = new Map<string, string>()
  for (const m of s.memberships) if (!seen.has(m.apartmentId)) seen.set(m.apartmentId, m.apartmentName)
  return [...seen].map(([id, name]) => ({ id, name }))
}
/** Flats the user may view in the chosen apartment. A management membership with no flat of its own has none to show. */
export function flatsOf(s: SessionState, apartmentId: string | null = s.apartmentId) {
  const out = new Map<string, { id: string; flatNo: string; role: MembershipSummary['role'] }>()
  for (const m of s.memberships) if (m.apartmentId === apartmentId && m.flat && !out.has(m.flat.id)) out.set(m.flat.id, { id: m.flat.id, flatNo: m.flat.flatNo, role: m.role })
  return [...out.values()]
}
export function roleFor(s: SessionState): MembershipSummary['role'] | null {
  const m = s.memberships.find((x) => x.apartmentId === s.apartmentId && (x.flat?.id ?? null) === s.flatId) ?? s.memberships.find((x) => x.apartmentId === s.apartmentId)
  return m?.role ?? null
}

export function reduce(s: SessionState, a: SessionAction): SessionState {
  switch (a.type) {
    case 'signedIn': {
      const next: SessionState = { ...s, signedIn: true, userId: a.me.userId, memberships: a.me.memberships, apartmentId: null, flatId: null }
      const apartments = apartmentsOf(next)
      if (apartments.length === 1) {
        next.apartmentId = apartments[0].id
        const flats = flatsOf(next)
        if (flats.length === 1) next.flatId = flats[0].id
      }
      return next
    }
    case 'selectApartment': {
      if (!apartmentsOf(s).some((x) => x.id === a.apartmentId)) return s // never trust an id that is not one of the user's own memberships
      const next: SessionState = { ...s, apartmentId: a.apartmentId, flatId: null }
      const flats = flatsOf(next)
      if (flats.length === 1) next.flatId = flats[0].id
      return next
    }
    case 'selectFlat':
      return flatsOf(s).some((f) => f.id === a.flatId) ? { ...s, flatId: a.flatId } : s
    case 'setLocale':
      return { ...s, locale: a.locale }
    case 'signedOut':
      return { ...initialState, locale: s.locale } // the language choice survives sign-out; nothing else does
  }
}

export type AppRoute = '/login' | '/no-membership' | '/select-apartment' | '/select-flat' | '/(tabs)'
export function routeFor(s: SessionState): AppRoute {
  if (!s.signedIn) return '/login'
  const apartments = apartmentsOf(s)
  if (apartments.length === 0) return '/no-membership'
  if (!s.apartmentId) return '/select-apartment'
  if (flatsOf(s).length === 0) return '/no-membership'
  if (!s.flatId) return '/select-flat'
  return '/(tabs)'
}

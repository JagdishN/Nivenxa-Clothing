// PG-D2: which apartment a person is working in. Pure rules (unit tested); the server applies them on EVERY request in loadMembershipContext (auth.ts).
//
// A person has one "home" apartment: the one their sign-up membership belongs to. Its earlier (legacy) screens and permission checks are tied to that membership.
// They may also be an approved member of other apartments (the new membership records, biz_v_my_contexts). They can switch to another apartment only
// when that apartment uses the new financial screens (lifecycle 'active'), because those read and act by the apartment named on each request and the database
// checks the person's membership of THAT apartment. An apartment still on its earlier screens can be opened only as the home apartment.
//
// The choice is a cookie holding an apartment id. It is never trusted: an id that is not one of the person's current, switchable memberships opens nothing, so revoking
// a membership takes effect on the next request. It does not quietly become the home apartment either (RV-08): see unconfirmedChoice().
import type { LivingRole } from './types'

export const APARTMENT_COOKIE = 'living_apartment'
export const APARTMENT_CHANNEL = 'living-apartment'

export interface ContextRow {
  apartment_id: string
  apartment_name: string
  membership_id: string
  management_roles: string[]
  flats: { flat_id: string; flat_no: string; relationship: string; financially_responsible: boolean }[]
}
export interface SwitchableContext extends ContextRow { role: LivingRole; roleLabel: string; flatId: string | null; switchable: boolean; home: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isApartmentId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/**
 * The screens' role in a non-home apartment, from the new membership records. Only the screens use it: the database decides every read and action from
 * the person's membership and roles in that apartment, whatever the screen shows. A secretary or auditor sees the resident screens; their own review screens
 * are reached from the apartment where they hold the role.
 */
export function screenRoleFor(managementRoles: readonly string[]): LivingRole {
  if (managementRoles.includes('admin')) return 'admin'
  if (managementRoles.includes('treasurer')) return 'treasurer'
  return 'owner'
}
/** The person's main role for the label: the most senior management role, else their relationship to their flat, else "member". */
export function roleLabelFor(c: Pick<ContextRow, 'management_roles' | 'flats'>): string {
  for (const r of ['admin', 'treasurer', 'secretary', 'auditor']) if (c.management_roles.includes(r)) return r
  const rel = c.flats[0]?.relationship
  return rel ?? 'member'
}
/** The flat the resident screens open on: one the person is financially responsible for, else the first flat they are linked to. */
export function flatFor(c: Pick<ContextRow, 'flats'>): string | null {
  return (c.flats.find((f) => f.financially_responsible) ?? c.flats[0])?.flat_id ?? null
}

/**
 * The person's apartments, marked: the home apartment is always switchable; another is switchable only when its lifecycle is 'active'.
 * homeApartmentId may also be absent from the contexts (an apartment that has no new membership records yet): it is added first.
 */
export function describeContexts(rows: readonly ContextRow[], homeApartmentId: string | null, homeName: string | null, activeApartments: ReadonlySet<string>, homeRole: LivingRole = 'owner'): SwitchableContext[] {
  const out: SwitchableContext[] = rows.map((r) => ({
    ...r, role: screenRoleFor(r.management_roles), roleLabel: roleLabelFor(r), flatId: flatFor(r),
    home: r.apartment_id === homeApartmentId, switchable: r.apartment_id === homeApartmentId || activeApartments.has(r.apartment_id),
  }))
  if (homeApartmentId && !out.some((c) => c.apartment_id === homeApartmentId)) out.unshift({ apartment_id: homeApartmentId, apartment_name: homeName ?? '', membership_id: '', management_roles: [], flats: [], role: homeRole, roleLabel: homeRole, flatId: null, home: true, switchable: true })
  return out.sort((a, b) => Number(b.home) - Number(a.home) || a.apartment_name.localeCompare(b.apartment_name))
}

/** The apartment to work in: the chosen one if it is a current, switchable membership other than home; otherwise home (null = stay on home). */
export function selectApartment(chosen: string | null | undefined, contexts: readonly SwitchableContext[]): SwitchableContext | null {
  if (!isApartmentId(chosen)) return null
  const c = contexts.find((x) => x.apartment_id === chosen)
  return c && c.switchable && !c.home ? c : null
}

/**
 * RV-08: the person chose an apartment, and it is not one they can open now (membership ended, not on the new screens any more, or an unreadable choice). Its name is known only while they still belong to it.
 * null: nothing was chosen, or the choice can be followed.
 */
export function unconfirmedChoice(chosen: string | null | undefined, contexts: readonly SwitchableContext[]): { name: string | null } | null {
  if (!chosen) return null
  const c = contexts.find((x) => x.apartment_id === chosen)
  return c?.switchable ? null : { name: c?.apartment_name || null }
}

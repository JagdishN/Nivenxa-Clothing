import { redirect } from 'next/navigation'
import { cache } from 'react'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { createLivingServerClient } from './supabaseServer'
import { LIVING_CONSENT_POLICY_VERSION } from './consentVersion'
import type { Apartment, LivingRole, Membership } from './types'
import { APARTMENT_COOKIE, describeContexts, selectApartment, unconfirmedChoice, type ContextRow, type SwitchableContext } from './apartmentContextRules'
import { cookies, headers } from 'next/headers'
import { checkActionApartment, readActionRequest } from './apartmentRequest'
import { setLivingFlash } from './flash'
import { getLang } from './i18n'
import { translator } from '@/app/living/_ui/i18n'
import { GUARD } from '@/app/living/_ui/text/guard'
import { financeModuleEnabled } from './syntheticUi'
import { requireDatabaseLevel } from './databaseLevel'

export interface LivingSession {
  userId: string
  email: string | null
  phone: string | null
}

/** The signed-in person, or null. When the sign-in service does not answer it is not known who this is: the page stops with "could not be shown, try again" instead of showing them the visitor's page, which invites them to register (RV-10). */
export async function readUser(supabase: SupabaseClient): Promise<User | null> {
  const { data, error } = await supabase.auth.getUser()
  if (!data?.user && error?.name === 'AuthRetryableFetchError') throw new Error('Living: the sign-in service did not answer')
  return data?.user ?? null
}

/** Read-only session check — does NOT redirect. Used by the public pages (landing/login/signup). */
export async function getLivingSession(): Promise<LivingSession | null> {
  const supabase = await createLivingServerClient()
  const user = await readUser(supabase)
  if (!user) return null
  return { userId: user.id, email: user.email ?? null, phone: user.phone ?? null }
}

export interface LivingContext {
  supabase: SupabaseClient
  userId: string
  email: string | null
  /** The membership the screens work with: the home membership, or (PG-D2) the person's membership of the apartment they switched to. */
  membership: Membership
  apartment: Apartment
  /** PG-D2: every apartment the person belongs to, marked home / switchable, for the apartment switcher. */
  apartments: SwitchableContext[]
  /** PG-D2: true when working in an apartment other than the home one. */
  switched: boolean
  /** PG-D2: the raw cookie value the server saw, so a tab can tell when another tab switched apartment. */
  chosenApartment: string | null
  /** RV-08: the person chose an apartment they can no longer open (see unconfirmedChoice). Always null for requireMembership(): it goes no further then. */
  unconfirmed: { name: string | null } | null
}

interface RawMembershipContext {
  supabase: SupabaseClient
  user: User | null
  membership: Membership | null
  apartment: Apartment | null
  apartments: SwitchableContext[]
  switched: boolean
  chosenApartment: string | null
  unconfirmed: { name: string | null } | null
}

/**
 * The actual auth.getUser() + living_memberships + living_apartments fetch,
 * with no `allowedRoles` parameter — every (app) page called requireMembership()
 * directly (often more than once per file, across the page component and its
 * Server Actions), each redoing this same auth.getUser() round-trip plus two
 * table reads, on top of the (dashboard) layout doing it again itself. React's
 * `cache()` dedupes repeat calls within one request only when the arguments
 * match exactly, so keeping `allowedRoles` out of this inner function (and
 * applying the role check afterward, in requireMembership/getLivingMembership
 * below) means every caller in a given request — regardless of which roles
 * it restricts to — shares the same one real fetch. This is the same pattern
 * already used for getEffectiveSlabConfig and friends in queries.ts.
 */
const loadMembershipContext = cache(async (): Promise<RawMembershipContext> => {
  const supabase = await createLivingServerClient()
  const user = await readUser(supabase)
  const none = { apartments: [] as SwitchableContext[], switched: false, chosenApartment: null, unconfirmed: null }
  if (!user) return { supabase, user: null, membership: null, apartment: null, ...none }
  await requireDatabaseLevel(supabase)   // never work on a database that lacks the corrections this application relies on

  const { data: membership, error: membershipError } = await supabase.from('living_memberships').select('*').eq('user_id', user.id).maybeSingle<Membership>()
  // CR-05: a failed lookup is not "no membership". user_id is unique, so an error here is a real fault (database or API unavailable); without this, a signed-in
  // member was sent to /living/signup and offered "Register a new apartment". Throwing shows the Living error page (app/living/error.tsx) instead; the message
  // carries no detail and the page never displays it.
  if (membershipError) throw new Error('Living: the membership could not be read')
  if (!membership) return { supabase, user, membership: null, apartment: null, ...none }

  // PG-D2: the person's other apartments (new membership records, read through their own session) and which of them use the new screens.
  const [{ data: apartment, error: apartmentError }, { data: ctxRows, error: ctxError }, jar] = await Promise.all([
    supabase.from('living_apartments').select('*').eq('id', membership.apartment_id).single<Apartment>(),
    supabase.from('biz_v_my_contexts').select('apartment_id, apartment_name, membership_id, management_roles, flats'),
    cookies(),
  ])
  // RV-08: without the list of their apartments it cannot be told which one this person is working in. A failed read stops here; it never becomes "the home apartment".
  if (apartmentError || !apartment) throw new Error('Living: the apartment could not be read')
  if (ctxError || !Array.isArray(ctxRows)) throw new Error('Living: the list of apartments could not be read')
  const rows = ctxRows as ContextRow[]
  // Without the new financial screens nothing but the home apartment can open (the earlier screens are tied to the home membership).
  const others = financeModuleEnabled() ? rows.map((r) => r.apartment_id).filter((id) => id !== membership.apartment_id) : []
  const { data: life, error: lifeError } = others.length ? await supabase.from('biz_v_apartment_lifecycle').select('apartment_id, state').in('apartment_id', others) : { data: [], error: null }
  if (lifeError || !Array.isArray(life)) throw new Error('Living: the state of the apartments could not be read')
  const active = new Set((life as { apartment_id: string; state: string }[]).filter((l) => l.state === 'active').map((l) => l.apartment_id))
  const apartments = describeContexts(rows, membership.apartment_id, apartment.name, active, membership.role)
  const chosenApartment = jar.get(APARTMENT_COOKIE)?.value ?? null
  const chosen = selectApartment(chosenApartment, apartments)
  if (!chosen) return { supabase, user, membership, apartment, apartments, switched: false, chosenApartment, unconfirmed: unconfirmedChoice(chosenApartment, apartments) }

  // Working in another apartment: the screens' membership and apartment come from that membership. Consent is the person's agreement to the terms, recorded
  // on their home membership; the database decides every read and action from their membership and roles in THIS apartment.
  const switchedMembership: Membership = {
    id: chosen.membership_id, user_id: user.id, apartment_id: chosen.apartment_id, role: chosen.role, flat_id: chosen.flatId,
    created_at: membership.created_at, consent_at: membership.consent_at, consent_policy_version: membership.consent_policy_version,
  }
  // The earlier apartment record is readable only for the home apartment; the other fields belong to the earlier screens, which do not open here.
  const switchedApartment: Apartment = {
    id: chosen.apartment_id, name: chosen.apartment_name, address: '', admin_contact: '', join_code: '', flat_split: 'equal', flat_count: 0,
    shared_cost_divisor: null, opening_cash_balance: null, payment_instructions: null, created_by: '', created_at: '',
  }
  return { supabase, user, membership: switchedMembership, apartment: switchedApartment, apartments, switched: true, chosenApartment, unconfirmed: null }
})

/**
 * Guard for every page under (app): no session -> /living/login; a session
 * with no membership yet (mid-signup, or a rejected/pending claim) ->
 * /living/signup; a membership whose role isn't in `allowedRoles` -> back to
 * the app's own home rather than a dead end. This is the single place that
 * enforces "you need to be signed in AND belong to an apartment" — every
 * (app) page calls it instead of re-deriving the check.
 */
export async function requireMembership(allowedRoles?: LivingRole[]): Promise<LivingContext> {
  const { supabase, user, membership, apartment, apartments, switched, chosenApartment, unconfirmed } = await loadMembershipContext()
  if (!user) redirect('/living/login')
  if (!membership) redirect('/living/signup')
  // One-time Terms/Privacy consent — every (dashboard) page calls this
  // function, so this is the single place that catches every existing
  // membership (consent_at is null until this shipped) on its next
  // sign-in, as well as an Owner who just joined via a code (the Create
  // Apartment form collects consent itself, at signup — see
  // living/signup/page.tsx — so an Admin who just went through it already
  // has consent_at set and never hits this). Also catches a STALE version —
  // membership.consent_policy_version from before Terms of Use existed —
  // so bumping LIVING_CONSENT_POLICY_VERSION makes every existing member
  // see the consent step once more, exactly like a brand-new membership.
  if (!membership.consent_at || membership.consent_policy_version !== LIVING_CONSENT_POLICY_VERSION) redirect('/living/consent')
  if (unconfirmed) redirect('/living/unavailable')   // neither a page nor an action goes on in the home apartment by itself (RV-08)
  if (apartment) await refuseOtherApartment(apartment)
  if (allowedRoles && !allowedRoles.includes(membership.role)) redirect('/living/home')
  if (!apartment) redirect('/living/login')

  return { supabase, userId: user.id, email: user.email ?? null, membership, apartment, apartments, switched, chosenApartment, unconfirmed: null }
}

/** RV-08: an action goes on only when the screen it came from shows the apartment the person is working in now (see apartmentRequest.ts). Nothing has been read or written for it yet. */
async function refuseOtherApartment(apartment: Apartment): Promise<void> {
  const h = await headers()
  const verdict = checkActionApartment(readActionRequest(h), apartment.id)
  if (verdict === 'ok') return
  const t = translator(GUARD, await getLang())
  // a page may not set the message (only an action may); the refusal itself does not depend on it
  try { await setLivingFlash('error', verdict === 'not_said' ? t('notSaid') : t('otherApartment', { name: apartment.name })) } catch { /* shown without a message */ }
  redirect('/living/home')
}

/**
 * Same membership check as requireMembership(), but returns null instead of
 * redirecting — redirect() only makes sense from a page/Server Action, not
 * a Route Handler, which needs to answer with a Response either way. Used
 * by API routes (e.g. the reading-sheet vision extraction endpoint) that
 * aren't rendering a page.
 * RV-08: it answers null as well when the chosen apartment cannot be opened; only the pages that deal with that, or that concern the person and not an apartment (consent), ask for 'allow'.
 */
export async function getLivingMembership(allowedRoles?: LivingRole[], options?: { unconfirmedApartment: 'allow' }): Promise<LivingContext | null> {
  const { supabase, user, membership, apartment, apartments, switched, chosenApartment, unconfirmed } = await loadMembershipContext()
  if (!user) return null
  if (unconfirmed && !options) return null
  if (!membership) return null
  if (allowedRoles && !allowedRoles.includes(membership.role)) return null
  if (!apartment) return null

  return { supabase, userId: user.id, email: user.email ?? null, membership, apartment, apartments, switched, chosenApartment, unconfirmed }
}

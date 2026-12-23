'use server'
import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { APARTMENT_COOKIE, isApartmentId } from '@/lib/living/apartmentContextRules'
import { setLivingFlash, setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import { APTS } from '../../_ui/text/apartments'
import { translator } from '../../_ui/i18n'

// PG-D2. Every action runs through the person's own session: the database decides who may join, approve or link. Nothing here grants anything.
const RELATIONSHIPS = ['owner', 'co_owner', 'tenant', 'family'] as const
const tfor = async () => translator(APTS, await getLang())

/**
 * Switch apartment. The target must be one of the person's current memberships that can open here (checked against the database's own list, never the
 * form); then every page and action of the next request works in it. revalidatePath drops the client's cached screens, so nothing of the previous apartment
 * is shown again, and the redirect renders the home page afresh for the new apartment.
 */
export async function switchApartmentAction(fd: FormData): Promise<void> {
  const t = await tfor()
  const target = String(fd.get('apartment') ?? '')
  const { apartments } = await requireMembership()
  const c = isApartmentId(target) ? apartments.find((x) => x.apartment_id === target && x.switchable) : undefined
  if (!c) { await setLivingFlash('error', t('switchRefused')); redirect('/living/apartments') }
  const jar = await cookies()
  // Not httpOnly: an open tab compares it with the apartment it shows (ApartmentGuard). It is only a choice; the server validates it on every request.
  if (c.home) jar.delete({ name: APARTMENT_COOKIE, path: '/living' })
  else jar.set(APARTMENT_COOKIE, c.apartment_id, { path: '/living', sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 24 * 180 })
  revalidatePath('/living', 'layout')
  await setLivingNotice(t('switched', { name: c.apartment_name }))
  redirect('/living/home')
}

export interface JoinState { message?: string; error?: string; values?: Record<string, string> }
export async function requestJoinAction(_prev: JoinState, fd: FormData): Promise<JoinState> {
  const t = await tfor()
  const code = String(fd.get('join_code') ?? '').trim()
  const rel = String(fd.get('relationship') ?? '')
  const values = { join_code: code, relationship: rel }
  if (!code) return { error: t('errCode'), values }
  const relationship = (RELATIONSHIPS as readonly string[]).includes(rel) ? rel : null
  const { supabase } = await requireMembership()
  // No flat here: the requester cannot see another apartment's flats. The administrator links the flat when approving.
  const { error } = await supabase.rpc('biz_request_membership', { p_join_code: code, p_flat: null, p_relationship: relationship })
  if (error) return { error: /join code is not valid/i.test(error.message) ? t('errCodeInvalid') : t('errGeneric'), values }
  revalidatePath('/living/apartments')
  return { message: t('requestSent') }
}

export async function withdrawJoinAction(fd: FormData): Promise<void> {
  const t = await tfor()
  const id = String(fd.get('request') ?? '')
  const { supabase } = await requireMembership()
  const { error } = isApartmentId(id) ? await supabase.rpc('biz_withdraw_join_request', { p_request: id }) : { error: { message: 'bad id' } }
  if (error) await setLivingFlash('error', t('errGeneric')); else await setLivingNotice(t('withdrawn'))
  revalidatePath('/living/apartments'); redirect('/living/apartments')
}

/**
 * An administrator decides a request to join THEIR CURRENT apartment. biz_decide_join_request checks that the caller administers the request's apartment;
 * the form also names the apartment shown on the screen, and the action refuses when it is not the apartment being worked in (a stale tab after a switch).
 * Approving with a flat links the new membership to it through biz_add_flat_relationship (from today), which also checks the administrator's rights.
 * Financial responsibility for the flat is a separate, existing step (Members); approving a request never makes anyone responsible for a flat's bills.
 */
export async function decideJoinAction(fd: FormData): Promise<void> {
  const t = await tfor()
  const id = String(fd.get('request') ?? ''), shown = String(fd.get('apartment') ?? ''), approve = fd.get('decision') === 'approve'
  const note = String(fd.get('note') ?? '').trim().slice(0, 300) || null
  const flat = String(fd.get('flat') ?? ''), rel = String(fd.get('relationship') ?? '')
  const { supabase, apartment } = await requireMembership()
  if (!isApartmentId(id) || shown !== apartment.id) { await setLivingFlash('error', t('errGeneric')); revalidatePath('/living', 'layout'); redirect('/living/apartments') }
  const { data, error } = await supabase.rpc('biz_decide_join_request', { p_request: id, p_approve: approve, p_note: note })
  if (error) { await setLivingFlash('error', /already been decided/i.test(error.message) ? t('decided') : t('errGeneric')); revalidatePath('/living/apartments'); redirect('/living/apartments') }
  if (approve && isApartmentId(flat)) {
    const membership = (data as { membership_id?: string } | null)?.membership_id
    const relationship = (RELATIONSHIPS as readonly string[]).includes(rel) ? rel : 'owner'
    const link = membership ? await supabase.rpc('biz_add_flat_relationship', { p_apartment: apartment.id, p_flat: flat, p_membership: membership, p_relationship: relationship }) : { error: { message: 'no membership', code: 'no_membership' } }
    if (link.error) { console.error('[living] approve join: flat link failed', link.error.code); await setLivingFlash('warning', t('approvedNoFlat')); revalidatePath('/living/apartments'); redirect('/living/apartments') }
  }
  await setLivingNotice(approve ? t('approved') : t('rejected'))
  revalidatePath('/living/apartments'); redirect('/living/apartments')
}

'use server'
import { redirect } from 'next/navigation'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { recordLivingConsent } from '@/lib/living/consentActions'
import { setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import { ensureFoundation, validateCreate } from '@/lib/living/onboarding'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'

export interface FormState { errors?: Record<string, string>; message?: string; values?: Record<string, string> }
const keep = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>

/**
 * Registers an apartment. The legacy function creates the apartment and makes the caller its administrator in one transaction (and refuses an
 * account that already belongs to an apartment, which also stops a second click from creating a second apartment). The money records and the
 * optional blocks are then opened with existing functions; if that part fails, Getting started shows it and offers to finish it.
 */
export async function createApartmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const t = translator(START, await getLang())
  const { value, errors } = validateCreate(Object.fromEntries(fd.entries()))
  if (Object.keys(errors).length) return { errors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, t(v as keyof typeof START)])), message: t('fixBelow'), values: keep(fd) }
  const supabase = await createLivingServerClient()
  const { data, error } = await supabase.rpc('living_create_apartment', { p_name: value.name, p_address: value.address, p_admin_contact: value.contact, p_flat_split: value.split, p_flat_count: value.flatCount })
  if (error) {
    if (/already belongs/i.test(error.message)) redirect('/living/home')
    return { message: t('errGeneric'), values: keep(fd) }
  }
  const apartmentId = (data as { id: string }).id
  await recordLivingConsent()
  const f = await ensureFoundation(supabase, apartmentId)
  if (!f.ok) {
    // The apartment and membership exist; only the records step failed. Say so and let Getting started finish it.
    console.error('[living] create apartment: records step failed', f.step, f.message)
    await setLivingNotice(t('createdNoRecords', { name: value.name }))
    redirect('/living/start')
  }
  for (const b of value.blocks) await supabase.rpc('biz_add_block', { p_apartment: apartmentId, p_code: b, p_name: b })
  await setLivingNotice(t('welcomeCreated', { name: value.name }))
  redirect('/living/start')
}

/** Joins an apartment with its code. A flat whose contact already matches this account is attached at once; otherwise the administrator approves. */
export async function joinApartmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const t = translator(START, await getLang())
  const code = String(fd.get('join_code') ?? '').trim(), flat = String(fd.get('flat_no') ?? '').trim()
  const errors: Record<string, string> = {}
  if (!code) errors.join_code = t('joinCode')
  if (!flat) errors.flat_no = t('flatNo')
  if (Object.keys(errors).length) return { errors, message: t('fixBelow'), values: keep(fd) }
  const supabase = await createLivingServerClient()
  const { data, error } = await supabase.rpc('living_join_apartment', { p_join_code: code, p_flat_no: flat })
  if (error) return { message: error.message, values: keep(fd) }
  const status = (data as { status?: string } | null)?.status
  if (status === 'duplicate') { await setLivingNotice(t('requestPendingAlready')); redirect('/living/signup') }
  if (status === 'pending') redirect('/living/signup')
  redirect('/living/home')
}

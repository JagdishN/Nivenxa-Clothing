'use server'
import { redirect } from 'next/navigation'
import { requireDatabaseLevel } from '@/lib/living/databaseLevel'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { tryRecordLivingConsent } from '@/lib/living/consentActions'
import { setLivingFlash, setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import { ensureFoundation, validateCreate } from '@/lib/living/onboarding'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'

export interface FormState { errors?: Record<string, string>; message?: string; values?: Record<string, string> }
const keep = (fd: FormData) => Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === 'string')) as Record<string, string>

/** The database has no such function (package 7h not installed): PostgREST says PGRST202, Postgres says 42883. */
const missingFn = (e: { code?: string } | null) => !!e && (e.code === 'PGRST202' || e.code === '42883')

/**
 * Registers an apartment. Where package 7h is installed, living_register_apartment creates the apartment, the administrator's membership, the money
 * records and the blocks in ONE transaction: all or nothing, and a second click cannot create a second apartment (one membership per person, serialised
 * by a per-person lock). Where it is not installed yet, the older two-step path runs: the legacy function creates the apartment and membership, then the
 * money records are opened by idempotent functions; if that part fails, Getting started says so, keeps financial work closed and offers a safe retry.
 */
export async function createApartmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const t = translator(START, await getLang())
  const { value, errors } = validateCreate(Object.fromEntries(fd.entries()))
  if (Object.keys(errors).length) return { errors: Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, t(v as keyof typeof START)])), message: t('fixBelow'), values: keep(fd) }
  const supabase = await createLivingServerClient()
  await requireDatabaseLevel(supabase)
  const args = { p_name: value.name, p_address: value.address, p_admin_contact: value.contact, p_flat_split: value.split, p_flat_count: value.flatCount }
  const atomic = await supabase.rpc('living_register_apartment', { ...args, p_blocks: value.blocks })
  if (!atomic.error) {
    // PG-D3: the apartment exists now. If consent could not be recorded, say so and take the administrator to the consent screen to agree again.
    if (!(await tryRecordLivingConsent()).ok) { await setLivingFlash('error', t('consentNotRecorded', { name: value.name })); redirect('/living/consent') }
    await setLivingNotice(t('welcomeCreated', { name: value.name }))
    redirect('/living/start')
  }
  if (!missingFn(atomic.error)) {
    if (/already belongs/i.test(atomic.error.message)) redirect('/living/home')
    console.error('[living] register apartment refused', atomic.error.code, atomic.error.message)
    return { message: t('errGeneric'), values: keep(fd) }
  }
  // Older database: two steps.
  const { data, error } = await supabase.rpc('living_create_apartment', args)
  if (error) {
    if (/already belongs/i.test(error.message)) redirect('/living/home')
    return { message: t('errGeneric'), values: keep(fd) }
  }
  const apartmentId = (data as { id: string }).id
  const consent = await tryRecordLivingConsent()
  const f = await ensureFoundation(supabase, apartmentId)
  if (!f.ok) {
    // The apartment and membership exist; only the records step failed. Say so and let Getting started finish it.
    console.error('[living] create apartment: records step failed', f.step, f.message)
    await setLivingNotice(t('createdNoRecords', { name: value.name }))
    redirect('/living/start')
  }
  for (const b of value.blocks) await supabase.rpc('biz_add_block', { p_apartment: apartmentId, p_code: b, p_name: b })
  if (!consent.ok) { await setLivingFlash('error', t('consentNotRecorded', { name: value.name })); redirect('/living/consent') }
  await setLivingNotice(t('welcomeCreated', { name: value.name }))
  redirect('/living/start')
}

export async function joinApartmentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const t = translator(START, await getLang())
  const code = String(fd.get('join_code') ?? '').trim(), flat = String(fd.get('flat_no') ?? '').trim()
  const errors: Record<string, string> = {}
  if (!code) errors.join_code = t('joinCode')
  if (!flat) errors.flat_no = t('flatNo')
  if (Object.keys(errors).length) return { errors, message: t('fixBelow'), values: keep(fd) }
  const supabase = await createLivingServerClient()
  await requireDatabaseLevel(supabase)
  const { data, error } = await supabase.rpc('living_join_apartment', { p_join_code: code, p_flat_no: flat })
  if (error) return { message: error.message, values: keep(fd) }
  const status = (data as { status?: string } | null)?.status
  if (status === 'duplicate') { await setLivingNotice(t('requestPendingAlready')); redirect('/living/signup') }
  if (status === 'pending') redirect('/living/signup')
  redirect('/living/home')
}

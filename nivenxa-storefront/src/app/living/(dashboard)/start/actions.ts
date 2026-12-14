'use server'
import { revalidatePath } from 'next/cache'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { ensureFoundation, flatNumbers } from '@/lib/living/onboarding'
import { START } from '../../_ui/text/start'
import { translator } from '../../_ui/i18n'

export interface StepState { ok?: boolean; message?: string; skipped?: string[] }

// Set-up actions for the administrator. Each calls an existing security-definer function, which checks the caller is this apartment's administrator.
export async function finishRecordsAction(): Promise<StepState> {
  const { supabase, apartment } = await requireMembership(['admin'])
  const t = translator(START, await getLang())
  const r = await ensureFoundation(supabase, apartment.id)
  revalidatePath('/living/start')
  return r.ok ? { ok: true, message: t('recordsOpened') } : { ok: false, message: t('errGeneric') }
}

export async function addBlockAction(_p: StepState, fd: FormData): Promise<StepState> {
  const { supabase, apartment } = await requireMembership(['admin'])
  const t = translator(START, await getLang())
  const name = String(fd.get('block') ?? '').trim()
  if (!name || name.length > 20) return { ok: false, message: t('errBlockName') }
  const { error } = await supabase.rpc('biz_add_block', { p_apartment: apartment.id, p_code: name, p_name: name })
  if (error) return { ok: false, message: error.code === '23505' ? t('errBlockExists') : t('errGeneric') }
  revalidatePath('/living/start')
  return { ok: true, message: t('blockAdded', { name }) }
}

/** Adds flats one by one (each is its own audited database call); numbers that already exist are skipped and listed, never duplicated. */
export async function addFlatsAction(_p: StepState, fd: FormData): Promise<StepState> {
  const { supabase, apartment } = await requireMembership(['admin'])
  const t = translator(START, await getLang())
  const list = flatNumbers(String(fd.get('flats') ?? ''))
  const block = String(fd.get('block') ?? '') || null
  if (list.length === 0) return { ok: false, message: t('errNoFlats') }
  if (list.length > 75) return { ok: false, message: t('errTooMany') }
  const { data: existing } = await supabase.from('living_flats').select('flat_no').eq('apartment_id', apartment.id)
  const have = new Set((existing ?? []).map((x: { flat_no: string }) => x.flat_no.trim().toLowerCase()))
  const skipped: string[] = []
  let added = 0
  for (const no of list) {
    if (have.has(no.toLowerCase())) { skipped.push(no); continue }
    const { error } = await supabase.rpc('biz_add_flat', { p_apartment: apartment.id, p_flat_no: no, p_block: block, p_area: null, p_flat_type: null })
    if (error) { skipped.push(no); continue }
    added++
  }
  revalidatePath('/living/start')
  return { ok: added > 0, message: [t('flatsAdded', { n: added }), skipped.length ? t('flatsSkipped', { list: skipped.join(', ') }) : ''].filter(Boolean).join(' '), skipped }
}

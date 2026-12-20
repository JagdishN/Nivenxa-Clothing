'use server'
import { revalidatePath } from 'next/cache'
import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { readAll, WITH_TOTAL } from '@/lib/living/readOrFail'
import { ensureFoundation, flatNumbers, validateInitialSettings, type InitialSettingsField } from '@/lib/living/onboarding'
import { START } from '../../_ui/text/start'
import { translator } from '../../_ui/i18n'
import { getApartmentToday } from '@/lib/living/today'

export interface StepState { ok?: boolean; message?: string; skipped?: string[] }

// Set-up actions for the administrator. Each calls an existing security-definer function, which checks the caller is this apartment's administrator.
export interface RecordsState extends StepState { errors?: Partial<Record<InitialSettingsField, string>> }
/**
 * Opens the money records. By default the regional settings apply from the apartment's local today. An apartment moving from its earlier records chooses
 * its cutover month and the date the settings apply from (R50): validated here on the server against the apartment's local date, and again by the database.
 */
export async function finishRecordsAction(_p: RecordsState, fd: FormData): Promise<RecordsState> {
  const { supabase, apartment } = await requireMembership(['admin'])
  const t = translator(START, await getLang())
  const [today, { data: opening }] = await Promise.all([
    getApartmentToday(supabase, apartment.id),
    supabase.from('biz_v_opening_batches').select('cutover_date, status').eq('apartment_id', apartment.id).neq('status', 'cancelled').maybeSingle(),
  ])
  const { value, errors } = validateInitialSettings(Object.fromEntries(fd.entries()), { today, openingCutover: (opening as { cutover_date?: string } | null)?.cutover_date?.slice(0, 10) ?? null })
  if (Object.keys(errors).length) return { ok: false, message: t('errCheckFields'), errors }
  const r = await ensureFoundation(supabase, apartment.id, value)
  revalidatePath('/living/start')
  if (r.ok) return { ok: true, message: value.mode === 'moving' ? t('recordsOpenedFrom', { date: value.effectiveFrom }) : t('recordsOpened') }
  // the database refuses what the form could not know: settings already exist (55000), a rule it enforces itself (22023), or the R50 function is not installed yet
  const msg = r.code === '55000' ? t('errSettingsExist') : r.code === '22023' ? t('errDateRefused') : r.code === 'PGRST202' || r.code === '42883' ? t('errMovingUnavailable') : t('errGeneric')
  return { ok: false, message: msg }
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
  const existing = await readAll<{ flat_no: string }>('the flats', () => supabase.from('living_flats').select('flat_no', WITH_TOTAL).eq('apartment_id', apartment.id).order('flat_no').order('id'))
  const have = new Set(existing.map((x) => x.flat_no.trim().toLowerCase()))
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

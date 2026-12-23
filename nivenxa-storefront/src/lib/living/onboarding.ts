// Apartment onboarding helpers (server only). No new database rules: every step calls an existing security-definer function, so the database still decides who may do what.
import type { SupabaseClient } from '@supabase/supabase-js'

export interface CreateInput { name: string; address: string; contact: string; flatCount: number; split: 'equal' | 'weighted'; blocks: string[]; agreed: boolean }
export type CreateField = 'name' | 'address' | 'contact' | 'flatCount' | 'blocks' | 'agreed'

/** Pure validation of the Create Apartment form (unit-tested). Returns the fields in error, keyed to message keys in _ui/text/start.ts. */
export function validateCreate(raw: Record<string, unknown>): { value: CreateInput; errors: Partial<Record<CreateField, string>> } {
  const str = (k: string) => String(raw[k] ?? '').trim()
  const hasBlocks = str('has_blocks') === 'yes'
  const blocks = hasBlocks ? [...new Set(str('blocks').split(/[,\n]/).map((x) => x.trim()).filter(Boolean))] : []
  const value: CreateInput = { name: str('name'), address: str('address'), contact: str('contact'), flatCount: Number(str('flat_count')), split: str('split') === 'weighted' ? 'weighted' : 'equal', blocks, agreed: raw.agree === 'on' }
  const errors: Partial<Record<CreateField, string>> = {}
  if (value.name.length < 2 || value.name.length > 120) errors.name = 'errName'
  if (!value.address || value.address.length > 300) errors.address = 'errAddress'
  if (!value.contact || value.contact.length > 120) errors.contact = 'errContact'
  if (!Number.isInteger(value.flatCount) || value.flatCount < 1 || value.flatCount > 75) errors.flatCount = 'errCount'
  if (hasBlocks && (blocks.length === 0 || blocks.length > 20 || blocks.some((b) => b.length > 20))) errors.blocks = 'errBlocks'
  if (!value.agreed) errors.agreed = 'errAgree'
  return { value, errors }
}

/** Flat numbers from free text ("101, 102 201") or from floors × flats per floor (101…104, 201…204). Unique, in order; at most 75. */
export function flatNumbers(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))]
}
export function numberFlats(floors: number, perFloor: number, prefix = ''): string[] {
  const out: string[] = []
  if (!Number.isInteger(floors) || !Number.isInteger(perFloor) || floors < 1 || perFloor < 1 || floors * perFloor > 75) return out
  for (let f = 1; f <= floors; f++) for (let n = 1; n <= perFloor; n++) out.push(`${prefix}${f}${String(n).padStart(2, '0')}`)
  return out
}

/** Today's date (YYYY-MM-DD) in a time zone: the apartment's local date, never the server's or UTC. */
export function localToday(timeZone: string, now: Date = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const addMonths = (d: string, n: number) => { const x = new Date(d.slice(0, 7) + '-01T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s

/**
 * R50: the date from which an apartment's FIRST regional settings apply. Two cases only:
 *  - 'today' (the default, and the only one a new apartment ever sees): the settings apply from the apartment's local today. No dates to understand.
 *  - 'moving': the apartment is moving from its earlier records on a CUTOVER date (the first day of a month). The balances brought forward are dated the
 *    day before, so the settings must already apply then: the effective date is chosen between the first day of the month before the cutover and the day
 *    before the cutover, and never after today. The cutover may be at most the first day of next month; there is NO limit on how far back (owner
 *    decision 16 Dec 2026: legitimate migrations of any age). A first month more than 12 months back is only unusual: the administrator sees a warning
 *    and must confirm it explicitly (it catches a mistyped year). A reason is required. Choosing an old month creates no past bills or transactions.
 * The same rules are enforced again by the database function (proposed R50 database package); this check gives clear messages first.
 */
export type InitialSettingsField = 'mode' | 'cutover' | 'effective' | 'reason' | 'confirmOld'
/** A first month this many months (or more) before the current month is unusual: shown with a warning and confirmed explicitly. Not a limit. */
export const UNUSUALLY_OLD_MONTHS = 12
/** Whole months between a first month (YYYY-MM-01) and the month of today. */
export function monthsBack(cutover: string, today: string): number {
  return (Number(today.slice(0, 4)) - Number(cutover.slice(0, 4))) * 12 + (Number(today.slice(5, 7)) - Number(cutover.slice(5, 7)))
}
export function isUnusuallyOld(cutover: string, today: string): boolean { return monthsBack(cutover, today) > UNUSUALLY_OLD_MONTHS }
export interface InitialSettings { mode: 'today' | 'moving'; effectiveFrom: string; cutover: string | null; reason: string }
export function initialSettingsWindow(cutover: string): { earliest: string; latest: string } {
  return { earliest: addMonths(cutover, -1), latest: addDays(cutover, -1) }
}
export function validateInitialSettings(raw: Record<string, unknown>, ctx: { today: string; openingCutover?: string | null }): { value: InitialSettings; errors: Partial<Record<InitialSettingsField, string>> } {
  const str = (k: string) => String(raw[k] ?? '').trim()
  const errors: Partial<Record<InitialSettingsField, string>> = {}
  const mode = str('mode') === 'moving' || ctx.openingCutover ? 'moving' : 'today'
  if (mode === 'today') return { value: { mode, effectiveFrom: ctx.today, cutover: null, reason: '' }, errors }
  const m = str('cutover_month')                                   // YYYY-MM from <input type="month">
  const cutover = /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m + '-01' : ''
  const effectiveFrom = str('effective_from'), reason = str('reason')
  if (!cutover) errors.cutover = 'errCutover'
  else if (cutover > addMonths(ctx.today, 1)) errors.cutover = 'errCutoverRange'
  else if (ctx.openingCutover && cutover !== ctx.openingCutover) errors.cutover = 'errCutoverOpening'
  else if (isUnusuallyOld(cutover, ctx.today) && str('confirm_old') !== 'yes') errors.confirmOld = 'errConfirmOld'
  if (!cutover || errors.cutover) { if (!isDate(effectiveFrom)) errors.effective = 'errEffective' }
  else {
    const w = initialSettingsWindow(cutover)
    if (!isDate(effectiveFrom)) errors.effective = 'errEffective'
    else if (effectiveFrom < w.earliest || effectiveFrom > w.latest) errors.effective = 'errEffectiveWindow'
    else if (effectiveFrom > ctx.today) errors.effective = 'errEffectiveFuture'
  }
  if (reason.length < 10 || reason.length > 300) errors.reason = 'errReason'
  return { value: { mode, effectiveFrom, cutover: cutover || null, reason }, errors }
}

type Rpc = { error: { code?: string; message: string } | null; data?: unknown }
/**
 * Opens the apartment's money records for an apartment created through the legacy route: copies its memberships into the identity tables, applies the
 * regional template and creates the standard accounts. Every call is safe to repeat (the backfill and the accounts skip what exists; a second template
 * is refused with 55000 and treated as already done), so "Finish opening the records" can simply run it again.
 */
export async function ensureFoundation(supabase: SupabaseClient, apartmentId: string, initial?: InitialSettings): Promise<{ ok: true } | { ok: false; step: string; message: string; code?: string }> {
  // 'today' keeps the original call (the database applies its own date); 'moving' calls the bounded, reasoned and audited function of the R50 database package
  const template = !initial || initial.mode === 'today'
    ? () => supabase.rpc('fnd_apply_regional_template', { p_apartment: apartmentId, p_template: 'IN', ...(initial ? { p_effective_from: initial.effectiveFrom } : {}) })
    : () => supabase.rpc('fnd_apply_initial_settings', { p_apartment: apartmentId, p_template: 'IN', p_effective_from: initial.effectiveFrom, p_cutover: initial.cutover, p_reason: initial.reason })
  const steps: [string, () => PromiseLike<Rpc>][] = [
    ['backfill', () => supabase.rpc('fnd_backfill_from_legacy', { p_apartment: apartmentId })],
    ['template', template],
    ['accounts', () => supabase.rpc('fnd_init_apartment', { p_apartment: apartmentId })],
  ]
  for (const [step, run] of steps) {
    const { error } = await run()
    // an apartment that already has settings is "already done" only on the plain path; a chosen historical date that was not applied must be reported
    if (error && !(step === 'template' && error.code === '55000' && (!initial || initial.mode === 'today'))) return { ok: false, step, message: error.message, code: error.code }
  }
  return { ok: true }
}

/** The set-up checklist's state, read from biz_v_apartment_setup and the published-bill count. Shared by Getting started and the managers' overview. */
export type SetupRow = { blocks: number; flats: number; flats_without_area: number; flats_without_responsible: number; treasurers: number; bank_accounts: number; regional_settings: boolean }
export type SetupCheck = { key: 'records' | 'blocks' | 'flats' | 'area' | 'invite' | 'treasurer' | 'bank' | 'bill'; done: boolean; optional: boolean }
export async function readSetup(supabase: SupabaseClient, apartmentId: string): Promise<{ st: SetupRow | null; bills: number /* 0 or 1: whether any bill exists */ }> {
  // One bill row is enough to know a bill exists (and a plain select works with every client; the synthetic acceptance client does not do row counts).
  const [sv, bv] = await Promise.all([
    supabase.from('biz_v_apartment_setup').select('*').eq('apartment_id', apartmentId).maybeSingle(),
    supabase.from('biz_v_bill_dues').select('bill_id').eq('apartment_id', apartmentId).limit(1),
  ])
  return { st: (sv.data as SetupRow | null) ?? null, bills: (bv.data ?? []).length }
}
export function setupChecks(st: SetupRow | null, bills: number, flatSplit: string | null | undefined): SetupCheck[] {
  const n = (x: unknown) => Number(x ?? 0)
  const flats = n(st?.flats)
  return [
    { key: 'records', done: !!st?.regional_settings, optional: false },
    { key: 'blocks', done: n(st?.blocks) > 0, optional: true },
    { key: 'flats', done: flats > 0, optional: false },
    { key: 'area', done: flats > 0 && n(st?.flats_without_area) === 0, optional: flatSplit !== 'weighted' },
    { key: 'invite', done: flats > 0 && n(st?.flats_without_responsible) === 0, optional: false },
    { key: 'treasurer', done: n(st?.treasurers) > 0, optional: true },
    { key: 'bank', done: n(st?.bank_accounts) > 0, optional: false },
    { key: 'bill', done: bills > 0, optional: false },
  ]
}

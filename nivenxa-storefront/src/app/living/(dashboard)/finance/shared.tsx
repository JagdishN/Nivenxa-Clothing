import Link from 'next/link'
import type { ReactNode } from 'react'
import { StatusBadge, type Tone } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import type { Lang } from '@/lib/living/i18n-shared'
import { translator } from '@/app/living/_ui/i18n'
import { COMMON } from '@/app/living/_ui/text/common'
import { READINESS } from '@/app/living/_ui/text/messages'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { readinessDetail, readinessText } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import Choices from '@/app/living/_ui/Choices'
import MonthControl from '@/app/living/_ui/MonthControl'
import { buttonClass } from '@/app/living/_ui/Button'

// Helpers shared by the water and maintenance workspaces (server components).
/** First day of the month from ?month=YYYY-MM (defaults to the month of `today`, the apartment's own day: getApartmentToday). */
export function monthParam(raw: string | string[] | undefined, today: string): string {
  const v = Array.isArray(raw) ? raw[0] : raw
  if (v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v + '-01'
  return today.slice(0, 7) + '-01'
}
export const monthLabel = (m: string) => new Date(m + 'T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const monthKey = (m: string) => m.slice(0, 7)

/** The choices of a page that are kept in its address (?tab=…&month=…): a small switch, or the "View" dropdown when there are more than four or they stand in groups. */
export function Tabs({ base, month, active, tabs, lang = 'en', label }: { base: string; month: string; active: string; tabs: { id: string; label: string; group?: string }[]; lang?: Lang; label?: string }) {
  return <Choices label={label ?? translator(COMMON, lang)('sections')} active={active} options={tabs.map((t) => ({ ...t, href: `${base}?tab=${t.id}&month=${monthKey(month)}` }))} />
}
/** The month of a page kept in its address (?tab=…&month=…). `known`: the months the page has already read records of; they are offered in its list. */
export function MonthPicker({ base, tab, month, param = 'tab', today, known }: { base: string; tab: string; month: string; param?: 'tab' | 'step'; today: string; known?: unknown[] }) {
  return <MonthControl href={`${base}?${param}=${tab}&month=`} month={monthKey(month)} current={monthKey(today)} known={known?.map((x) => monthKey(String(x ?? '')))} />
}

export interface ReadinessItem { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; count?: number; amount?: number; water_period_status?: string }
export interface ReadinessResult { ready: boolean; period_id: string | null; period_status: string | null; items: ReadinessItem[] }
const TONE: Record<string, Tone> = { blocker: 'warn', warning: 'warn', info: 'info' }
const SEV: Record<string, 'sevBlocker' | 'sevWarning' | 'sevInfo'> = { blocker: 'sevBlocker', warning: 'sevWarning', info: 'sevInfo' }
type FixKey = 'fixSetRule' | 'fixReading' | 'fixCost' | 'fixReadings' | 'fixExpense' | 'fixEstimates' | 'fixAddCharge' | 'fixCharges' | 'fixSchedule' | 'fixPreview' | 'fixWater' | 'fixTariff' | 'fixFaults' | 'fixRecords'
/** Where each readiness code is resolved. Water codes point into the water workspace, maintenance codes into the maintenance workspace; no administrator has to guess where to go. */
// The readings, supply and charges of a month are entered in Prepare bills (its steps 1 to 3); the water rule in Sources and rule; the rest where it always was.
const PB = '/living/finance/billing', WT = '/living/finance/water', MT = '/living/finance/maintenance'
const FIX: Record<string, { base: string; tab: string; text: FixKey; key?: 'step' }> = {
  rule_missing: { base: WT, tab: 'sources', text: 'fixSetRule' },
  legacy_rule_missing: { base: WT, tab: 'sources', text: 'fixSetRule' },
  reading_missing: { base: PB, tab: 'meter_readings', key: 'step', text: 'fixReading' },
  meter_reading_missing: { base: PB, tab: 'meter_readings', key: 'step', text: 'fixReading' },
  cost_missing: { base: PB, tab: 'water_supply', key: 'step', text: 'fixCost' },
  no_consumption: { base: PB, tab: 'meter_readings', key: 'step', text: 'fixReadings' },
  double_recovery: { base: '/living/finance/expenses', tab: '', text: 'fixExpense' },
  estimated_readings: { base: PB, tab: 'meter_readings', key: 'step', text: 'fixEstimates' },
  no_tariff: { base: WT, tab: 'tariff', text: 'fixTariff' },
  nonmetered_basis_missing: { base: WT, tab: 'tariff', text: 'fixTariff' },
  meter_fault_estimate: { base: WT, tab: 'faults', text: 'fixFaults' },
  no_charges: { base: PB, tab: 'common_maintenance', key: 'step', text: 'fixAddCharge' },
  calculation_blocked: { base: PB, tab: 'common_maintenance', key: 'step', text: 'fixCharges' },
  recovery_schedule_missing: { base: '/living/finance/expenses', tab: '', text: 'fixSchedule' },
  recovery_due: { base: MT, tab: 'readiness', text: 'fixPreview' },
  water_status: { base: WT, tab: 'billing', text: 'fixWater' },
  settings_missing: { base: '/living/start', tab: '', text: 'fixRecords' },
}
const fixHref = (fx: { base: string; tab: string; key?: 'step' }, month: string) => `${fx.base}${fx.tab ? `?${fx.key ?? 'tab'}=${fx.tab}&month=${monthKey(month)}` : ''}`
/** The items that need attention (blockers and warnings), each as one sentence in the reader's language with the link to where it is fixed: the To check list and the amber lines of a view. */
export function readinessItems(r: ReadinessResult, month: string, lang: Lang = 'en') {
  const t = translator(READINESS, lang)
  return r.items.filter((i) => i.severity !== 'info').map((i, n) => { const fx = FIX[i.code], detail = readinessDetail(i, lang)
    return { key: `${i.code}-${n}`, severity: i.severity, text: `${readinessText(i, lang, formatCurrency)}${detail ? ` (${detail})` : ''}`, href: fx ? fixHref(fx, month) : undefined, link: fx ? t(fx.text) : undefined } })
}
/** Readiness items in the reader's language, translated by code (lib/living/messages.ts); each links to where it is fixed. */
export function Readiness({ r, month, lang = 'en', children }: { r: ReadinessResult; month: string; lang?: Lang; children?: ReactNode }) {
  const t = translator(READINESS, lang)
  const blockers = r.items.filter((i) => i.severity === 'blocker').length
  return (
    <section aria-label={t('readinessTitle')}>
      <p><StatusBadge tone={r.ready ? 'ok' : 'warn'}>{r.ready ? t('ready') : t('toFixN', { n: blockers })}</StatusBadge></p>
      {r.items.length === 0 ? null : <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{r.items.map((i, n) => { const fx = FIX[i.code]; const detail = readinessDetail(i, lang); return (
        <li key={n} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--nx-border)' }}>
          <StatusBadge tone={TONE[i.severity] ?? 'info'}>{t(SEV[i.severity] ?? 'sevInfo')}</StatusBadge>
          <span style={{ flex: '1 1 12rem' }}>{readinessText(i, lang, formatCurrency)}{detail ? <span className={s.sub} style={{ display: 'block' }}>{t('detail')}: {detail}</span> : null}</span>
          {fx ? <Link className={buttonClass('text')} href={fixHref(fx, month)}>{t(fx.text)} →</Link> : null}
        </li>) })}</ul>}
      {children}
    </section>
  )
}
export { s as ui }

/** Turns the stored calculation inputs of a bill line into a plain sentence in the reader's language. Unknown or empty details are left out; identifiers are never shown. */
export function explainInputs(inputs: unknown, lang: Lang = 'en'): string {
  if (!inputs || typeof inputs !== 'object') return ''
  const t = translator(MAINT, lang), i = inputs as Record<string, unknown>, out: string[] = []
  const n = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v))) ? Number(v) : null)
  const mk = (m: unknown) => `m_${String(m)}` as keyof typeof MAINT
  if (typeof i.method === 'string' && mk(i.method) in MAINT) out.push(t('ex_method', { method: t(mk(i.method)) }))
  if (n(i.charge_total) !== null && n(i.flat_count) !== null) out.push(t('ex_total', { total: formatCurrency(n(i.charge_total) as number), n: String(n(i.flat_count)) }))
  if (n(i.instalment_seq) !== null && n(i.instalments_in_schedule) !== null) out.push(t('ex_instalment', { seq: String(n(i.instalment_seq)), of: String(n(i.instalments_in_schedule)) }))
  if (typeof i.allocation === 'string' && i.method === undefined && mk(i.allocation) in MAINT) out.push(t(mk(i.allocation)))
  if (n(i.units) !== null) out.push(t('ex_units', { n: String(n(i.units)) }))
  return out.join('; ')
}

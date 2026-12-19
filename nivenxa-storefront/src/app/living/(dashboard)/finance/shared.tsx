import Link from 'next/link'
import type { ReactNode } from 'react'
import { StatusBadge, type Tone } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import type { Lang } from '@/lib/living/i18n-shared'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import { COMMON } from '@/app/living/_ui/text/common'
import { READINESS } from '@/app/living/_ui/text/messages'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { readinessDetail, readinessText } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'

// Helpers shared by the water and maintenance workspaces (server components).
/** First day of the month from ?month=YYYY-MM (defaults to the current month in India Standard Time). */
export function monthParam(raw: string | string[] | undefined): string {
  const v = Array.isArray(raw) ? raw[0] : raw
  if (v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v)) return v + '-01'
  const now = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7)
  return now + '-01'
}
export const monthLabel = (m: string) => new Date(m + 'T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const monthKey = (m: string) => m.slice(0, 7)

export function Tabs({ base, month, active, tabs, lang = 'en', label }: { base: string; month: string; active: string; tabs: { id: string; label: string }[]; lang?: Lang; label?: string }) {
  return <nav aria-label={label ?? translator(COMMON, lang)('sections')} className={s.toolbar} style={{ borderBottom: '1px solid var(--nx-border)' }}>{tabs.map((t) => (
    <Link key={t.id} href={`${base}?tab=${t.id}&month=${monthKey(month)}`} aria-current={t.id === active ? 'page' : undefined} className={t.id === active ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>{t.label}</Link>))}</nav>
}
export function MonthPicker({ base, tab, month, param = 'tab', lang = 'en' }: { base: string; tab: string; month: string; param?: 'tab' | 'step'; lang?: Lang }) {
  const d = new Date(month + 'T00:00:00Z'); const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7)
  const t = translator(COMMON, lang), link = { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' } as const
  const label = new Date(month + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <div className={s.toolbar} role="group" aria-label={t('month')}><Link className={s.btnQuiet} style={link} href={`${base}?${param}=${tab}&month=${prev}`}>{t('previous')}</Link><strong aria-live="polite">{label}</strong><Link className={s.btnQuiet} style={link} href={`${base}?${param}=${tab}&month=${next}`}>{t('next')}</Link></div>
}

export interface ReadinessItem { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; count?: number; amount?: number; water_period_status?: string }
export interface ReadinessResult { ready: boolean; period_id: string | null; period_status: string | null; items: ReadinessItem[] }
const TONE: Record<string, Tone> = { blocker: 'bad', warning: 'warn', info: 'info' }
const SEV: Record<string, 'sevBlocker' | 'sevWarning' | 'sevInfo'> = { blocker: 'sevBlocker', warning: 'sevWarning', info: 'sevInfo' }
type FixKey = 'fixSetRule' | 'fixReading' | 'fixCost' | 'fixReadings' | 'fixExpense' | 'fixEstimates' | 'fixAddCharge' | 'fixCharges' | 'fixSchedule' | 'fixPreview' | 'fixWater' | 'fixTariff' | 'fixFaults' | 'fixRecords'
/** Where each readiness code is resolved. Water codes point into the water workspace, maintenance codes into the maintenance workspace; no administrator has to guess where to go. */
const FIX: Record<string, { base: string; tab: string; text: FixKey }> = {
  rule_missing: { base: '/living/finance/water', tab: 'supply', text: 'fixSetRule' },
  legacy_rule_missing: { base: '/living/finance/water', tab: 'supply', text: 'fixSetRule' },
  reading_missing: { base: '/living/finance/water', tab: 'readings', text: 'fixReading' },
  meter_reading_missing: { base: '/living/finance/water', tab: 'readings', text: 'fixReading' },
  cost_missing: { base: '/living/finance/water', tab: 'supply', text: 'fixCost' },
  no_consumption: { base: '/living/finance/water', tab: 'readings', text: 'fixReadings' },
  double_recovery: { base: '/living/finance/expenses', tab: '', text: 'fixExpense' },
  estimated_readings: { base: '/living/finance/water', tab: 'readings', text: 'fixEstimates' },
  no_tariff: { base: '/living/finance/water', tab: 'tariff', text: 'fixTariff' },
  nonmetered_basis_missing: { base: '/living/finance/water', tab: 'tariff', text: 'fixTariff' },
  meter_fault_estimate: { base: '/living/finance/water', tab: 'faults', text: 'fixFaults' },
  no_charges: { base: '/living/finance/maintenance', tab: 'calculation', text: 'fixAddCharge' },
  calculation_blocked: { base: '/living/finance/maintenance', tab: 'calculation', text: 'fixCharges' },
  recovery_schedule_missing: { base: '/living/finance/expenses', tab: '', text: 'fixSchedule' },
  recovery_due: { base: '/living/finance/maintenance', tab: 'preview', text: 'fixPreview' },
  water_status: { base: '/living/finance/water', tab: 'billing', text: 'fixWater' },
  settings_missing: { base: '/living/start', tab: '', text: 'fixRecords' },
}
/** Readiness items in the reader's language, translated by code (lib/living/messages.ts); each links to where it is fixed. */
export function Readiness({ r, month, lang = 'en', children }: { r: ReadinessResult; month: string; lang?: Lang; children?: ReactNode }) {
  const t = translator(READINESS, lang)
  const blockers = r.items.filter((i) => i.severity === 'blocker').length
  return (
    <section aria-label={t('readinessTitle')}>
      <p><StatusBadge tone={r.ready ? 'ok' : 'bad'}>{r.ready ? t('ready') : t('toFixN', { n: blockers })}</StatusBadge></p>
      {r.items.length === 0 ? null : <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{r.items.map((i, n) => { const fx = FIX[i.code]; const detail = readinessDetail(i, lang); return (
        <li key={n} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--nx-border)' }}>
          <StatusBadge tone={TONE[i.severity] ?? 'info'}>{t(SEV[i.severity] ?? 'sevInfo')}</StatusBadge>
          <span style={{ flex: 1 }}>{readinessText(i, lang, formatCurrency)}{detail ? <span className={s.sub} style={{ display: 'block' }}>{t('detail')}: {detail}</span> : null}</span>
          {fx ? <Link className={s.linkBtn} style={{ display: 'inline-flex', alignItems: 'center' }} href={`${fx.base}${fx.tab ? `?tab=${fx.tab}&month=${monthKey(month)}` : ''}`}>{t(fx.text)} →</Link> : null}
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

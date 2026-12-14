import Link from 'next/link'
import type { ReactNode } from 'react'
import { StatusBadge, type Tone } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import type { Lang } from '@/lib/living/i18n-shared'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import { COMMON } from '@/app/living/_ui/text/common'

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

export function Tabs({ base, month, active, tabs }: { base: string; month: string; active: string; tabs: { id: string; label: string }[] }) {
  return <nav aria-label="Sections" className={s.toolbar} style={{ borderBottom: '1px solid var(--nx-border)' }}>{tabs.map((t) => (
    <Link key={t.id} href={`${base}?tab=${t.id}&month=${monthKey(month)}`} aria-current={t.id === active ? 'page' : undefined} className={t.id === active ? s.btn : s.btnQuiet} style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}>{t.label}</Link>))}</nav>
}
export function MonthPicker({ base, tab, month, param = 'tab', lang = 'en' }: { base: string; tab: string; month: string; param?: 'tab' | 'step'; lang?: Lang }) {
  const d = new Date(month + 'T00:00:00Z'); const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 7)
  const t = translator(COMMON, lang), link = { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' } as const
  const label = new Date(month + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return <div className={s.toolbar} role="group" aria-label={t('month')}><Link className={s.btnQuiet} style={link} href={`${base}?${param}=${tab}&month=${prev}`}>{t('previous')}</Link><strong aria-live="polite">{label}</strong><Link className={s.btnQuiet} style={link} href={`${base}?${param}=${tab}&month=${next}`}>{t('next')}</Link></div>
}

export interface ReadinessItem { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; count?: number; amount?: number }
export interface ReadinessResult { ready: boolean; period_id: string | null; period_status: string | null; items: ReadinessItem[] }
const TONE: Record<string, Tone> = { blocker: 'bad', warning: 'warn', info: 'info' }
const LABEL: Record<string, string> = { blocker: 'Must fix', warning: 'Check', info: 'For information' }
/** Where each readiness code is resolved. Water codes point into the water workspace, maintenance codes into the maintenance workspace; no administrator has to guess where to go. */
const FIX: Record<string, { base: string; tab: string; text: string }> = {
  period_missing: { base: '', tab: '', text: '' },
  rule_missing: { base: '/living/finance/water', tab: 'supply', text: 'Set the billing rule' },
  reading_missing: { base: '/living/finance/water', tab: 'readings', text: 'Enter the reading' },
  meter_reading_missing: { base: '/living/finance/water', tab: 'readings', text: 'Enter the reading' },
  cost_missing: { base: '/living/finance/water', tab: 'supply', text: 'Enter the supply cost' },
  no_consumption: { base: '/living/finance/water', tab: 'readings', text: 'Check the readings' },
  double_recovery: { base: '/living/finance/expenses', tab: '', text: 'Review the expense' },
  estimated_readings: { base: '/living/finance/water', tab: 'readings', text: 'Review estimates' },
  no_charges: { base: '/living/finance/maintenance', tab: 'calculation', text: 'Add a charge' },
  calculation_blocked: { base: '/living/finance/maintenance', tab: 'calculation', text: 'Review the charges' },
  recovery_schedule_missing: { base: '/living/finance/expenses', tab: '', text: 'Schedule recovery' },
  recovery_due: { base: '/living/finance/maintenance', tab: 'preview', text: 'See in the preview' },
  water_status: { base: '/living/finance/water', tab: 'billing', text: 'Open water billing' },
  no_billable_flats: { base: '/living/finance/maintenance', tab: 'readiness', text: '' },
  settings_missing: { base: '/living/finance/maintenance', tab: 'readiness', text: '' },
}
export function Readiness({ r, month, children }: { r: ReadinessResult; month: string; children?: ReactNode }) {
  const blockers = r.items.filter((i) => i.severity === 'blocker').length
  return (
    <section aria-label="Readiness">
      <p><StatusBadge tone={r.ready ? 'ok' : 'bad'}>{r.ready ? 'Ready to calculate' : `${blockers} thing${blockers === 1 ? '' : 's'} to fix first`}</StatusBadge></p>
      {r.items.length === 0 ? null : <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>{r.items.map((i, n) => { const fx = FIX[i.code]; return (
        <li key={n} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center', padding: '0.4rem 0', borderBottom: '1px solid var(--nx-border)' }}>
          <StatusBadge tone={TONE[i.severity]}>{LABEL[i.severity]}</StatusBadge><span style={{ flex: 1 }}>{i.message}</span>
          {fx && fx.text ? <Link className={s.linkBtn} style={{ display: 'inline-flex', alignItems: 'center' }} href={`${fx.base}${fx.tab ? `?tab=${fx.tab}&month=${monthKey(month)}` : ''}`}>{fx.text} →</Link> : null}
        </li>) })}</ul>}
      {children}
    </section>
  )
}
export { s as ui }

const METHOD_TEXT: Record<string, string> = { equal: 'shared equally between flats', fixed: 'a fixed amount per flat', area: 'shared by flat area', flat_type: 'set by flat type', consumption: 'shared by water used', hybrid: 'part equal, part by area' }
/** Turns the stored calculation inputs of a bill line into a plain sentence. Unknown or empty details are left out; identifiers are never shown. */
export function explainInputs(inputs: unknown): string {
  if (!inputs || typeof inputs !== 'object') return ''
  const i = inputs as Record<string, unknown>; const parts: string[] = []
  const n = (v: unknown) => (typeof v === 'number' || (typeof v === 'string' && v !== '' && !Number.isNaN(Number(v))) ? Number(v) : null)
  if (typeof i.method === 'string' && METHOD_TEXT[i.method]) parts.push(`Charge ${METHOD_TEXT[i.method]}`)
  if (n(i.charge_total) !== null && n(i.flat_count) !== null) parts.push(`total ${n(i.charge_total)} across ${n(i.flat_count)} flats`)
  if (n(i.instalment_seq) !== null && n(i.instalments_in_schedule) !== null) parts.push(`instalment ${n(i.instalment_seq)} of ${n(i.instalments_in_schedule)}${n(i.instalment_amount) !== null ? `, instalment total ${n(i.instalment_amount)}` : ''}`)
  if (typeof i.allocation === 'string' && i.method === undefined) parts.push(`shared ${i.allocation === 'equal' ? 'equally' : `by ${i.allocation}`}`)
  if (n(i.units) !== null) parts.push(`${n(i.units)} units used`)
  return parts.join('; ')
}

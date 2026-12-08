import type { ReactNode } from 'react'
import { formatCurrency } from '@/lib/living/format'
import s from './ui.module.scss'

// Shared Living finance interface primitives (server- and client-safe, no hooks). Status is always conveyed by TEXT and an icon glyph as well as colour.
export type Tone = 'ok' | 'warn' | 'bad' | 'neutral' | 'info'
const GLYPH: Record<Tone, string> = { ok: '✓', warn: '!', bad: '✕', neutral: '•', info: 'i' }

export function StatusBadge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`${s.badge} ${s[tone]}`}><span aria-hidden="true">{GLYPH[tone]}</span>{children}</span>
}
/** Financial amount: tabular figures, apartment currency formatting, negative shown with an explicit minus. */
export function Money({ value }: { value: number | string | null | undefined }) {
  const n = Number(value ?? 0)
  return <span className={s.num}>{formatCurrency(n)}</span>
}
export function StatCard({ label, value }: { label: string; value: ReactNode }) {
  return <div className={s.stat}><div className={s.statLabel}>{label}</div><div className={s.statValue}>{value}</div></div>
}
export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return <div className={s.state} role="status"><strong>{title}</strong>{hint ? <p>{hint}</p> : null}</div>
}
export function ErrorState({ title, hint }: { title: string; hint?: string }) {
  return <div className={s.stateError} role="alert"><strong>{title}</strong>{hint ? <p>{hint}</p> : null}</div>
}
export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return <div className={s.header}><div><h1 className={s.title}>{title}</h1>{sub ? <p className={s.sub}>{sub}</p> : null}</div>{children}</div>
}

import type { ReactNode } from 'react'
import { formatCurrency } from '@/lib/living/format'
import Icon from './Icon'
import NothingYet from './NothingYet'
import s from './ui.module.scss'

// Shared Living finance interface primitives (server- and client-safe, no hooks). Status is always conveyed by TEXT and an icon glyph as well as colour.
// 'wait': in preparation, waiting, proposed: the colours of warn with a clock, so that a waiting step does not read as something to fix
export type Tone = 'ok' | 'warn' | 'bad' | 'neutral' | 'info' | 'wait'
const GLYPH: Record<Tone, string> = { ok: '✓', warn: '!', bad: '✕', neutral: '•', info: 'i', wait: '!' }
/** The line icon of a status label (owner decision, 22 Dec): a tick for done, a clock for waiting, a warning triangle for something to fix, a cross for an error; a pencil for a draft (Expenses, Prompt E). */
export type StatusMark = 'done' | 'wait' | 'fix' | 'error' | 'draft'
const MARK: Record<Tone, StatusMark | null> = { ok: 'done', wait: 'wait', info: 'wait', warn: 'fix', bad: 'error', neutral: null }
const MARK_ICON = { done: 'check', wait: 'clock', fix: 'alert', error: 'close', draft: 'pencil' } as const

export function StatusBadge({ tone, plain, mark, children }: { tone: Tone; /** only the word, without the sign before it */ plain?: boolean; /** the icon, where it is not the tone's own (Not calculated: grey, with a clock) */ mark?: StatusMark; children: ReactNode }) {
  const m = mark ?? MARK[tone]
  // the icon is hidden from screen readers: the word says it
  return <span className={`${s.badge} ${s[tone]}`}>{plain ? null : m ? <span className={s.badgeIcon} aria-hidden="true"><Icon name={MARK_ICON[m]} size={14} /></span> : <span aria-hidden="true">{GLYPH[tone]}</span>}{children}</span>
}
/** Financial amount: tabular figures, apartment currency formatting, negative shown with an explicit minus. */
export function Money({ value }: { value: unknown }) {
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

// ── Added with the shared UI foundation (step 1). Every amount shown is the server's figure: these components format, they never calculate balances. ──

/** A date in the reader's locale (default "5 Dec 2026"); `month` shows only the month ("December 2026"). Invalid or missing dates show a dash, never "Invalid Date". */
export function DateText({ value, month, locale = 'en-IN' }: { value: string | Date | null | undefined; month?: boolean; locale?: string }) {
  const d = value instanceof Date ? value : value ? new Date(String(value).length === 10 ? `${value}T00:00:00` : String(value)) : null
  if (!d || Number.isNaN(d.getTime())) return <span>—</span>
  const text = d.toLocaleDateString(locale, month ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' })
  return <time dateTime={d.toISOString().slice(0, 10)}>{text}</time>
}

export interface Column<R> { key: string; label: string; numeric?: boolean; render: (row: R) => ReactNode }
/** A table that reads as a table on wide screens and as a stack of labelled rows on a phone (each cell carries its column label). */
export function DataTable<R>({ caption, columns, rows, rowKey, empty }: { caption: string; columns: Column<R>[]; rows: R[]; rowKey: (row: R) => string; empty?: ReactNode }) {
  if (rows.length === 0) return <>{empty ?? <NothingYet />}</>
  return (
    <div className={s.tableWrap} tabIndex={0} role="region" aria-label={caption}>
      <table className={`${s.table} ${s.stack}`}>
        <caption className={s.sr}>{caption}</caption>
        <thead><tr>{columns.map((c) => <th key={c.key} scope="col" className={c.numeric ? s.num : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={rowKey(r)}>{columns.map((c) => <td key={c.key} data-label={c.label} className={c.numeric ? s.num : undefined}>{c.render(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

/** An in-page message that stays (validation summaries, warnings, explanations). Toasts are for short confirmations only. */
export function Notice({ tone = 'info', title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return (
    <div className={`${s.callout} ${s['callout_' + tone]}`} role={tone === 'bad' ? 'alert' : undefined}>
      <span aria-hidden="true" className={s.calloutGlyph}>{GLYPH[tone]}</span>
      <div>{title ? <strong>{title}</strong> : null}{children ? <div>{children}</div> : null}</div>
    </div>
  )
}
/** Shown when the reader's role may not see or do something: says why and who can help, instead of an empty page. */
export function PermissionState({ title, hint }: { title: string; hint?: string }) {
  return <div className={s.state} role="status"><span className={s.stateGlyph}><Icon name="lock" size={28} /></span><strong>{title}</strong>{hint ? <p>{hint}</p> : null}</div>
}
/** A loading placeholder in the shape of a page; screen readers hear "Loading". */
export function LoadingState({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-live="polite">
      <span className={s.sr}>{label}</span>
      <div aria-hidden="true">
        <div className={`${s.skeleton} ${s.skTitle}`} />
        <div className={s.cards}>{[0, 1, 2, 3].map((i) => <div key={i} className={`${s.skeleton} ${s.skCard}`} />)}</div>
        {Array.from({ length: rows }, (_, i) => <div key={i} className={`${s.skeleton} ${s.skLine}`} />)}
      </div>
    </div>
  )
}
export { Page, Section, Card, CardGrid } from './Page'
/** A share shown as a bar with its words beside it (the words carry the meaning; the bar is decoration). `pct` null shows an empty track. */
export function Meter({ pct, label }: { pct: number | null; label: ReactNode }) {
  return (
    <div className={s.meter}>
      <div className={s.meterTrack} aria-hidden="true"><span style={{ inlineSize: `${pct ?? 0}%` }} /></div>
      <div className={s.meterLabel}>{label}</div>
    </div>
  )
}

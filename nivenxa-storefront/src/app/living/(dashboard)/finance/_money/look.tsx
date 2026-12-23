import type { ReactNode } from 'react'
import Link from 'next/link'
import Icon, { type IconName } from '@/app/living/_ui/Icon'
import { Money } from '@/app/living/_ui/ui'
import p from './Pay.module.scss'

// The small pieces the Payments pages share (Prompt P, owner designs "Payments · …", 23 Dec). Server- and client-safe; they only lay out the server's figures.
export { p as payStyles }
/** A grey dash for nothing (zero, or no figure at all), so that the amounts that matter stand out. */
export const Dash = () => <span className={p.dash} aria-label="0">—</span>
/** An amount, or a grey dash when it is zero. `tone`: the money colour of a non-zero amount (an advance, money owed). `strong`: bold. */
export function Amount({ value, tone, strong }: { value: unknown; tone?: 'advance' | 'due' | 'have'; strong?: boolean }) {
  const n = Number(value ?? 0)
  if (value === null || value === undefined || n === 0) return <Dash />
  return <span className={[tone ? p[tone] : '', strong ? p.strong : ''].join(' ').trim() || undefined}><Money value={n} /></span>
}
/** "Flat 202" in bold, as the first thing of a row. */
export const FlatName = ({ no, label }: { no: unknown; label: string }) => <strong className={p.flat}>{label} {String(no ?? '')}</strong>
/** The words of a row with a second, smaller line under them (a method and its reference, a description and its details). */
export const Two = ({ top, sub }: { top: ReactNode; sub?: ReactNode }) => <span className={p.two}><span>{top}</span>{sub ? <span className={p.sub}>{sub}</span> : null}</span>
/** The links at the end of a row (2 changes, Reverse), side by side. */
export const RowLinks = ({ children }: { children: ReactNode }) => <span className={p.rowLinks}>{children}</span>
/** Tiles that open another page, with an icon, a name and a short line (Expenses · 1 waiting), four in a row on a laptop. */
export const LinkTiles = ({ children, label }: { children: ReactNode; label: string }) => <ul className={p.tiles} aria-label={label}>{children}</ul>
export function LinkTile({ href, icon, title, line }: { href: string; icon: IconName; title: string; line: string }) {
  return <li><Link className={p.tile} href={href}><span className={p.tileIcon} aria-hidden="true"><Icon name={icon} size={18} /></span><span className={p.two}><strong>{title}</strong><span className={p.sub}>{line}</span></span><span className={p.chev} aria-hidden="true"><Icon name="chevronRight" size={16} /></span></Link></li>
}
/** What kind of entry a row is (a payment, income, a transfer, a deposit), as a small coloured label; the word always says it, the colour only helps to scan. */
export type KindTone = 'have' | 'info' | 'tag' | 'advance' | 'due' | 'plain'
export const Kind = ({ tone, children }: { tone: KindTone; children: ReactNode }) => <span className={`${p.kind} ${p['k_' + tone]}`}>{children}</span>

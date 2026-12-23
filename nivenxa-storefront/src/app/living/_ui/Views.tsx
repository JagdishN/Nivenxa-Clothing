import type { ReactNode } from 'react'
import Link from 'next/link'
import Icon from './Icon'
import type { IconName } from './Icon'
import SubjectIcon, { type Subject } from './SubjectIcon'
import s from './Views.module.scss'
import { Money } from './ui'

// The parts of a page with views (docs/living-ui-rules.md, Views of a page): the row of choices with the view's main action on the right, the cards that lead to a step of
// Prepare bills, small tiles and the "To check" list. Server- and client-safe.

/** The row above the content: the choices on the left (a switch, small buttons), the view's main action on the right (at most one primary and one secondary). */
export function ViewRow({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <div className={s.row} data-view-row><div className={s.left}>{children}</div>{actions ? <div className={s.actions}>{actions}</div> : null}</div>
}

/** A link in the content that opens another page or view: Deep Jamun, underlined, with the small arrow after it. */
export function GoLink({ href, children, label }: { href: string; children: ReactNode; /** the full wording, when the link is shortened */ label?: string }) {
  return <Link href={href} className={s.go} aria-label={label}>{children}<Icon name="chevronRight" size={16} /></Link>
}

/** Cards side by side (three on a laptop), below each other on a phone. */
export function StepCards({ children }: { children: ReactNode }) {
  return <div className={s.cards}>{children}</div>
}

/** A card about one part of the month: its heading, a short label over the main figure, and the link to where it is done. */
export function StepCard({ icon, title, line, badge, label, value, children, href, link, linkLabel }: {
  icon: [Subject, IconName]; title: string; line?: string; badge?: ReactNode; label: string; value: ReactNode; children?: ReactNode; href?: string; link?: string; linkLabel?: string
}) {
  return (
    <section className={s.card} data-step-card>
      <div className={s.head}>
        <SubjectIcon head subject={icon[0]} name={icon[1]} />
        <div className={s.names}><h2 className={s.title}>{title}</h2>{line ? <p className={s.line}>{line}</p> : null}</div>
        {badge ? <span className={s.badge}>{badge}</span> : null}
      </div>
      <p className={s.label}>{label}</p>
      <p className={s.value}>{value}</p>
      {children}
      {href && link ? <p className={s.foot}><GoLink href={href} label={linkLabel}>{link}</GoLink></p> : null}
    </section>
  )
}

/** Small grey tiles of figures or words, side by side; `tone` "warn" marks one that needs attention (amber), never by colour alone: its label says what it is. */
export function InfoTiles({ children }: { children: ReactNode }) {
  return <dl className={s.tiles}>{children}</dl>
}
export function InfoTile({ label, value, tone }: { label: string; value: ReactNode; tone?: 'warn' }) {
  return <div className={tone === 'warn' ? `${s.tile} ${s.warn}` : s.tile}><dt>{label}</dt><dd>{value}</dd></div>
}

/** The open points of a view, one sentence each with the link where it is fixed. Empty: says so. */
export function CheckList({ items, empty }: { items: { key: string; text: ReactNode; href?: string; link?: string }[]; empty: string }) {
  if (items.length === 0) return <p className={s.none}>{empty}</p>
  return <ul className={s.checks}>{items.map((i) => <li key={i.key}><span>{i.text}</span>{i.href && i.link ? <GoLink href={i.href}>{i.link}</GoLink> : null}</li>)}</ul>
}

/** An amount owed, in the colours of dues (docs/living-ui-rules.md, Money). Its label or column says what it is. */
export function Due({ children }: { children: ReactNode }) {
  return <span className={s.due}>{children}</span>
}

/** An overview that fits the window on a laptop (docs/living-ui-rules.md, Views of a page): `grow` is the card that takes the height that is left and scrolls inside (its table or list), the
 *  rest keep their size. Once a closed card in it is opened, or the window is small, the page scrolls as usual. */
export function FitPage({ children }: { children: ReactNode }) {
  return <div className={s.fit}>{children}</div>
}
export function Grow({ children }: { children: ReactNode }) {
  return <div className={s.grow}>{children}</div>
}

/** The month's three figures, each a tile with a coloured icon and label (docs/living-ui-rules.md, Money): Billed in plum, Paid or settled in green, Still owed in the dues colours.
 *  A figure at zero is a plain tile. Only formats the server's amounts. */
export function FigureTiles({ label, children }: { label: string; children: ReactNode }) {
  // the group and its name on a wrapper: a role on the list itself would hide it as a list from screen readers (axe dlitem, final audit 23 Dec)
  return <div role="group" aria-label={label}><dl className={s.figures}>{children}</dl></div>
}
const FIGURE: Record<'billed' | 'paid' | 'owed', IconName> = { billed: 'receipt', paid: 'check', owed: 'alert' }
export function FigureTile({ kind, label, value }: { kind: 'billed' | 'paid' | 'owed'; label: string; value: unknown }) {
  const zero = !(Number(value ?? 0) > 0)
  return <div className={`${s.figure} ${s[kind]}${zero ? ` ${s.zero}` : ''}`} data-figure={zero ? 'zero' : kind}><dt><span className={s.figureIcon} aria-hidden="true"><Icon name={FIGURE[kind]} size={16} /></span>{label}</dt><dd><Money value={value} /></dd></div>
}

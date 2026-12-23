import type { ReactNode } from 'react'
import Link from 'next/link'
import Icon, { type IconName } from '@/app/living/_ui/Icon'
import { Money } from '@/app/living/_ui/ui'
import { Card } from '@/app/living/_ui/Page'
import f from './Figure.module.scss'

// The figure cards of the Reports pages (owner review 10c, 23 Dec): the shared card of the Overview (Page.tsx Card: white, 20 px corners, the soft shadow, the 40 px icon chip, the
// label and the detail line under it), with the amount in it and, when Compare is on, the change under the amount. Colour only on the chip and the amount, in the money colours:
// held (green), due (red), or neutral (a grey chip and a Deep Jamun amount). An amount of zero is neutral; a held amount below zero is shown as owed. Server- and client-safe;
// it only formats the server's amounts.
// Expenses (Prompt E) adds `wait`: something waiting for a decision, an amber chip, and `count`, a number of things in place of an amount.
export type FigureTone = 'held' | 'due' | 'billed' | 'neutral' | 'wait'
export function Figures({ label, children, five, three, pairs }: { label: string; children: ReactNode; /** five in one row (Detailed reports) instead of four */ five?: boolean; /** three in one row (Payments) */ three?: boolean; /** two by two on a phone too (Expenses), instead of one a row */ pairs?: boolean }) {
  return <div role="group" className={[f.figures, five ? f.five : '', three ? f.three : '', pairs ? f.pairs : ''].join(' ').trim()} aria-label={label}>{children}</div>
}
export function Figure({ icon, label, value, line, line2, tone, count }: { icon: IconName; label: string; value: number; line?: string; /** a second line: the change against the period before, when Compare is on */ line2?: string; tone: FigureTone; /** a number of things, not an amount */ count?: boolean }) {
  const look = value === 0 || tone === 'billed' ? 'neutral' : tone === 'held' && value < 0 ? 'due' : tone   // money held below zero (an overdrawn bank) is shown as owed, never in green
  return (
    <div className={`${f.figure} ${f[look]}`} data-money={look}>
      <Card icon={[look === 'held' ? 'have' : look === 'due' ? 'due' : look === 'wait' ? 'attention' : 'other', icon]} title={label} line={line}>
        <p className={f.amount}>{count ? value.toLocaleString('en-IN') : <Money value={value} />}</p>
        {line2 ? <p className={f.line} title={line2.trim() ? line2 : undefined}>{line2}</p> : null}
      </Card>
    </div>
  )
}

/** A link in a card: in a card's header (Detailed reports) or a count in a list (3 to fix). Deep Jamun, underlined, with the small arrow after it; it stays on one line. */
export function CardLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className={f.link}>{children}<Icon name="chevronRight" size={16} /></Link>
}

'use client'
import { useId, useState, type MouseEvent, type ReactNode } from 'react'
import Icon from './Icon'
import SubjectIcon, { type Subject } from './SubjectIcon'
import type { IconName } from './Icon'
import s from './DetailsCard.module.scss'

/**
 * The accordion card (docs/living-ui-rules.md, Accordion card): a main card that is closed until it is opened. Its heading row (a chevron, the subject icon, the title and a one-line
 * summary) opens and closes it: by mouse anywhere on the row, and by Enter or Space on its button, which carries aria-expanded. Its actions stand on the right of the row, beside that
 * button and never inside it, and do not toggle it. Used for "Details for December" on Water and Maintenance.
 */
export default function DetailsCard({ icon, title, summary, actions, children, open: startOpen = false }: { icon: [Subject, IconName]; title: string; summary?: string; actions?: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(startOpen), id = useId()
  // a press anywhere on the row opens or closes it, except on its actions and on the button itself (which does it on its own)
  const onRow = (e: MouseEvent<HTMLDivElement>) => { if (!(e.target as HTMLElement).closest('[data-details-actions], [data-details-toggle]')) setOpen(!open) }
  return (
    <section className={s.card} data-details-card>
      {/* the row only repeats what its button does for a mouse; the keyboard uses the button */}
      <div className={s.head} onClick={onRow}>
        <button type="button" className={s.toggle} data-details-toggle aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span className={open ? `${s.chevron} ${s.down}` : s.chevron} aria-hidden="true"><Icon name="chevronRight" size={18} /></span>
          <SubjectIcon head subject={icon[0]} name={icon[1]} />
          <span className={s.names}><span className={s.title}>{title}</span>{summary ? <span className={s.summary}>{summary}</span> : null}</span>
        </button>
        {actions ? <div className={s.actions} data-details-actions>{actions}</div> : null}
      </div>
      <div id={id} hidden={!open} className={s.body}>{children}</div>
    </section>
  )
}

/** Rows of an accordion card on one line each, about 44px (a table inside). */
export function DetailsRows({ children }: { children: ReactNode }) { return <div className={s.rows}>{children}</div> }

/** A row of an accordion card that opens to show more (Maintenance: why each line was charged): a chevron, its name and its amount on one line. */
export function DetailsItem({ name, amount, children }: { name: ReactNode; amount?: ReactNode; children: ReactNode }) {
  return <details className={s.item}><summary><Icon name="chevronRight" size={16} /><span className={s.itemName}>{name}</span>{amount ? <span className={s.itemAmount}>{amount}</span> : null}</summary>{children}</details>
}

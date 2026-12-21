'use client'
import { useRef, useState, type MouseEvent, type ReactNode } from 'react'
import Icon from './Icon'
import { useT } from './LangContext'
import { COMMON } from './text/common'
import s from './Table.module.scss'

/** A row of the shared table. On a phone it is a card: a press on it, or its arrow button, shows and hides the other columns. */
export default function TableRow({ children, more }: { children: ReactNode; more: boolean }) {
  const t = useT(COMMON), [open, setOpen] = useState(false), button = useRef<HTMLButtonElement>(null)
  const press = (e: MouseEvent) => {
    // only where the arrow is shown (a phone), and not on something that has its own work
    if (!button.current?.offsetParent || !(e.target instanceof Element) || e.target.closest('a, button, input, select, textarea, label, summary, dialog') || window.getSelection()?.toString()) return
    setOpen(!open)
  }
  return (
    <tr role="row" data-open={open || undefined} onClick={more ? press : undefined}>
      {children}
      {more ? <td role="cell" className={s.toggle}><button ref={button} type="button" aria-expanded={open} aria-label={t(open ? 'hideDetails' : 'showDetails')} onClick={() => setOpen(!open)}><Icon name="chevronDown" /></button></td> : null}
    </tr>
  )
}

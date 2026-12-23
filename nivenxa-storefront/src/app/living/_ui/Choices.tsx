'use client'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import Dropdown, { type Option } from './Dropdown'
import { useT } from './LangContext'
import { useFit } from './useFit'
import { COMMON } from './text/common'
import s from './Choices.module.scss'

const LOOK = { switch: s.switch, buttons: s.buttons, tabs: s.underline }

/**
 * The choices inside one page (docs/living-ui-rules.md, Tabs and choices): two to four short ones are a small switch, five or more a dropdown, and two to four that do not fit on one line
 * are a dropdown too. With addresses (href) the choices are links; without, they are tabs that call onPick. `label` names the choices for a screen reader; `caption` is the word before the
 * dropdown, "View" unless given. `max`: the most choices that still stand as a switch (four unless given; a page may allow five short ones). `look` "buttons": a row of small separate
 * buttons instead of the switch, for the views under a switch (Water: Overview, History). "tabs": underlined text with a count, at the top of a card (Bills: All, Still owed, Overdue, Settled).
 */
export default function Choices({ label, caption, options, active, onPick, prefetch, panel, max = 4, look = 'switch', fixed = false }: { label: string; caption?: string; options: Option[]; active: string; onPick?: (id: string) => void; prefetch?: false; panel?: string; max?: number; look?: 'switch' | 'buttons' | 'tabs'; /** two short choices that fit on every screen (This month | Setup): always the switch, nothing measured */ fixed?: boolean }) {
  const t = useT(COMMON), id = useId(), box = useRef<HTMLDivElement>(null), ruler = useRef<HTMLSpanElement>(null), row = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(true)
  const many = !fixed && (options.length > max || options.some((o) => o.group))
  useFit(box, ruler, options.map((o) => `${o.label}${o.badge ?? ''}`).join('|'), (room, widths) => setFits(widths.reduce((a, b) => a + b, 0) + (look === 'buttons' ? 10 * options.length : 6) <= room))
  const current = options.find((o) => o.id === active), badge = (o: Option) => (o.badge !== undefined ? <span className={s.badge}>{o.badge}</span> : null)
  // the arrow keys move between the tabs of a switch, as in any row of tabs
  const move = (e: KeyboardEvent) => {
    const n = options.findIndex((o) => o.id === active), to = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: options.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault(); const at = (to + options.length) % options.length
    onPick?.(options[at].id); row.current?.querySelectorAll<HTMLElement>('button')[at]?.focus()
  }
  const dropdown = (
    <>
      <span className={s.caption} id={id}>{caption ?? t('view')}</span>
      <Dropdown options={options} active={active} onPick={onPick} prefetch={prefetch} className={s.select} name={current?.label ?? ''} aria-label={`${caption ?? t('view')}: ${current?.label ?? t('choose')}`}><span className={s.selectName}>{current?.label ?? t('choose')}{current ? badge(current) : null}</span></Dropdown>
    </>
  )
  const links = options.some((o) => o.href !== undefined)
  return (
    <div className={s.choices} ref={box} data-choices>
      {many || (!fits && !fixed)
        ? (links ? <nav className={s.view} aria-label={label}>{dropdown}</nav> : <div className={s.view} role="group" aria-label={label}>{dropdown}</div>)
        : links
          ? <nav className={LOOK[look]} aria-label={label}>{options.map((o) => <Link key={o.id} href={o.href!} prefetch={prefetch} className={s.part} aria-current={o.id === active ? 'page' : undefined}>{o.label}{badge(o)}</Link>)}</nav>
          : <div className={LOOK[look]} role="tablist" aria-label={label} ref={row} onKeyDown={move}>{options.map((o) => <button key={o.id} type="button" role="tab" aria-selected={o.id === active} aria-controls={panel} tabIndex={o.id === active ? 0 : -1} className={s.part} onClick={() => onPick?.(o.id)}>{o.label}{badge(o)}</button>)}</div>}
      {many ? null : <span className={s.ruler} aria-hidden="true"><span ref={ruler}>{options.map((o) => <span key={o.id} className={s.part} data-text={o.badge !== undefined ? `${o.label} ${o.badge}   ` : o.label} />)}</span></span>}
    </div>
  )
}

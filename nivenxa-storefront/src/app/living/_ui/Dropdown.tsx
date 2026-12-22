'use client'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import Icon, { type IconName } from './Icon'
import { useFloating } from './useFloating'
import s from './Choices.module.scss'

/** One choice: a link (href) or, without an address, a button that calls onPick. Neighbours with the same `group` stand under that heading. */
export interface Option { id: string; label: string; href?: string; /** the icon of a section tab */ icon?: IconName; badge?: number | string; group?: string; /** a letter in a small tile before the label */ tile?: string; /** small English text under the label */ note?: string; /** the language the label is written in */ lang?: string; /** one short line under the label, in the reader's language (what the action does) */ hint?: string; /** shown, but cannot be chosen now */ disabled?: boolean; /** `href` answers with a file: a plain download link, never fetched ahead */ file?: boolean; /** a thin line above it: it starts a second group of actions, with no heading */ divider?: boolean }
export const optionClass = s.item
/** What stands in a row of a list; the chosen row ends with a tick. */
export function OptionText({ option: o, current }: { option: Option; current: boolean }) {
  return <>{o.tile ? <span className={s.letter} lang={o.lang} aria-hidden="true">{o.tile}</span> : null}<span className={s.text}><span lang={o.lang}>{o.label}</span>{o.note ? <small lang="en"> {o.note}</small> : null}{o.hint ? <small className={s.hint}>{o.hint}</small> : null}</span>{o.badge !== undefined ? <span className={s.badge}>{o.badge}</span> : null}{current ? <span className={s.tick}><Icon name="check" size={18} /></span> : null}</>
}

/**
 * A button that opens a list of choices (the "More" of the section tabs and the "View" of a page). The list is drawn over everything (position fixed), so the scrolling content area, the
 * header and the footer never cut it off. Keyboard: Enter, Space or an arrow opens it on the current choice; arrows, Home, End and the first letters move; Escape closes and returns to
 * the button; Tab leaves it.
 */
export default function Dropdown({ options, active, onPick, prefetch, className, name, children, align, ...aria }: {
  options: Option[]; active: string | null; onPick?: (id: string) => void; prefetch?: false; className: string; name: string; children?: ReactNode; align?: 'start' | 'end'; 'aria-label'?: string; 'aria-current'?: 'page'
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), typed = useRef({ text: '', at: 0 })
  const id = useId()
  const choices = () => [...(list.current?.querySelectorAll<HTMLElement>('a, button:not(:disabled)') ?? [])]
  const close = (back: boolean) => { setOpen(false); if (back) button.current?.focus() }

  useFloating(open, setOpen, button, list, (box) => {
    const now = box.querySelector<HTMLElement>('[aria-current]') ?? box.querySelector<HTMLElement>('a, button')
    if (now) { box.scrollTop = now.offsetTop - box.clientHeight / 2; now.focus({ preventScroll: true }) }
  }, align)

  const onListKey = (e: KeyboardEvent) => {
    const all = choices(), at = all.indexOf(document.activeElement as HTMLElement), to = (n: number) => { e.preventDefault(); all[(n + all.length) % all.length]?.focus() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) }
    else if (e.key === 'ArrowDown') to(at + 1)
    else if (e.key === 'ArrowUp') to(at - 1)
    else if (e.key === 'Home') to(0)
    else if (e.key === 'End') to(all.length - 1)
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = typed.current; t.text = e.timeStamp - t.at < 700 ? t.text + e.key.toLowerCase() : e.key.toLowerCase(); t.at = e.timeStamp
      all.find((x) => x.dataset.text?.trim().toLowerCase().startsWith(t.text))?.focus()
    }
  }
  const item = (o: Option) => {
    const current = o.id === active, inner = <OptionText option={o} current={current} />
    return (
      <li key={o.id} className={o.divider ? s.divider : undefined}>
        {o.href !== undefined && o.file
          ? <a href={o.href} download className={s.item} data-text={o.label} onClick={() => close(true)}>{inner}</a>
          : o.href !== undefined
          ? <Link href={o.href} prefetch={prefetch} className={s.item} data-text={o.label} aria-current={current ? 'page' : undefined} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) close(true) }}>{inner}</Link>
          : <button type="button" className={s.item} data-text={o.label} disabled={o.disabled} aria-current={current ? 'true' : undefined} onClick={() => { close(true); onPick?.(o.id) }}>{inner}</button>}
      </li>
    )
  }
  const groups = options.reduce<{ name?: string; options: Option[] }[]>((all, o) => { const last = all.at(-1); if (last && last.name === o.group) last.options.push(o); else all.push({ name: o.group, options: [o] }); return all }, [])

  return (
    <>
      <button ref={button} type="button" className={className} aria-expanded={open} aria-controls={open ? id : undefined} data-menu-button data-name={name} {...aria}
        onClick={() => setOpen(!open)} onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); setOpen(true) } }}>
        {children}<Icon name="chevronDown" size={14} />
      </button>
      {open ? (
        <div ref={list} id={id} className={s.list} data-menu onKeyDown={onListKey}>
          {groups.map((g, n) => g.name
            ? <div key={g.name} role="group" aria-labelledby={`${id}-${n}`} className={s.group}><p id={`${id}-${n}`} className={s.groupName}>{g.name}</p><ul>{g.options.map(item)}</ul></div>
            : <ul key={n}>{g.options.map(item)}</ul>)}
        </div>
      ) : null}
    </>
  )
}

'use client'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import Link from 'next/link'
import Icon from './Icon'
import s from './Choices.module.scss'

/** One choice: a link (href) or, without an address, a button that calls onPick. Neighbours with the same `group` stand under that heading. */
export interface Option { id: string; label: string; href?: string; badge?: number | string; group?: string }
const GAP = 4, EDGE = 8

/**
 * A button that opens a list of choices (the "More" of the section tabs and the "View" of a page). The list is drawn over everything (position fixed), so the scrolling content area, the
 * header and the footer never cut it off. Keyboard: Enter, Space or an arrow opens it on the current choice; arrows, Home, End and the first letters move; Escape closes and returns to
 * the button; Tab leaves it.
 */
export default function Dropdown({ options, active, onPick, prefetch, className, name, children, ...aria }: {
  options: Option[]; active: string | null; onPick?: (id: string) => void; prefetch?: false; className: string; name: string; children: ReactNode; 'aria-label'?: string; 'aria-current'?: 'page'
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), typed = useRef({ text: '', at: 0 })
  const id = useId()
  const choices = () => [...(list.current?.querySelectorAll<HTMLElement>('a, button') ?? [])]
  const close = (back: boolean) => { setOpen(false); if (back) button.current?.focus() }

  useLayoutEffect(() => {
    const box = list.current, b = button.current
    if (!open || !box || !b) return
    const r = b.getBoundingClientRect(), W = document.documentElement.clientWidth, H = window.visualViewport?.height ?? window.innerHeight
    const below = H - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE, up = below < Math.min(box.scrollHeight, 240) && above > below
    box.style.maxHeight = `${Math.max(up ? above : below, 96)}px`
    if (up) box.style.bottom = `${window.innerHeight - r.top + GAP}px`; else box.style.top = `${r.bottom + GAP}px`
    box.style.minWidth = `${Math.min(r.width, W - 2 * EDGE)}px`
    box.style.left = `${Math.max(EDGE, Math.min(r.left, W - EDGE - box.offsetWidth))}px`
    const now = box.querySelector<HTMLElement>('[aria-current]') ?? box.querySelector<HTMLElement>('a, button')
    if (now) { box.scrollTop = now.offsetTop - box.clientHeight / 2; now.focus({ preventScroll: true }) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const inside = (e: Event) => e.target instanceof Node && (list.current?.contains(e.target) || button.current?.contains(e.target))
    const away = (e: Event) => { if (!inside(e)) setOpen(false) }
    const size = () => setOpen(false)
    // the list stands still on the screen, so it closes when what is behind it moves
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away); document.addEventListener('scroll', away, true); window.addEventListener('resize', size)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('scroll', away, true); window.removeEventListener('resize', size) }
  }, [open])

  const onListKey = (e: KeyboardEvent) => {
    const all = choices(), at = all.indexOf(document.activeElement as HTMLElement), to = (n: number) => { e.preventDefault(); all[(n + all.length) % all.length]?.focus() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true) }
    else if (e.key === 'ArrowDown') to(at + 1)
    else if (e.key === 'ArrowUp') to(at - 1)
    else if (e.key === 'Home') to(0)
    else if (e.key === 'End') to(all.length - 1)
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = typed.current; t.text = e.timeStamp - t.at < 700 ? t.text + e.key.toLowerCase() : e.key.toLowerCase(); t.at = e.timeStamp
      all.find((x) => x.textContent?.trim().toLowerCase().startsWith(t.text))?.focus()
    }
  }
  const item = (o: Option) => {
    const current = o.id === active, inner = <>{o.label}{o.badge !== undefined ? <span className={s.badge}>{o.badge}</span> : null}</>
    return (
      <li key={o.id}>
        {o.href !== undefined
          ? <Link href={o.href} prefetch={prefetch} className={s.item} aria-current={current ? 'page' : undefined} onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) close(true) }}>{inner}</Link>
          : <button type="button" className={s.item} aria-current={current ? 'true' : undefined} onClick={() => { close(true); onPick?.(o.id) }}>{inner}</button>}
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

'use client'
import { useEffect, useRef, type ReactNode } from 'react'
import Icon from './Icon'
import { useT } from './LangContext'
import { COMMON } from './text/common'
import s from './Explain.module.scss'

/**
 * The help of a page or a part of it: an info icon beside the title it explains, which opens a small panel. Warnings about money, approvals or what cannot be undone do not belong here:
 * they stay beside their form or button. It is the browser's own disclosure, so it works by click, tap and keyboard as soon as it is on screen; once the page's program runs,
 * Escape and a press outside also close it. `heading`: the title of the panel, when it is not `title`. The panel is placed in the nearest positioned parent (the title's own group).
 */
export default function Explain({ title, heading, children }: { title: string; heading?: string; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null), t = useT(COMMON)
  useEffect(() => {
    const el = box.current
    const press = (e: PointerEvent) => { if (el?.open && !el.contains(e.target as Node)) el.open = false }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && el?.open) { const inside = el.contains(document.activeElement); el.open = false; if (inside) el.querySelector('summary')?.focus() } }
    document.addEventListener('pointerdown', press); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', press); document.removeEventListener('keydown', key) }
  }, [])
  // it may already have been opened when the program arrives
  return (
    <details ref={box} className={s.explain} suppressHydrationWarning>
      <summary aria-label={`${title}: ${t('howItWorks')}`}><Icon name="info" size={18} /></summary>
      <div className={s.panel}><strong>{heading ?? title}</strong>{typeof children === 'string' ? <p>{children}</p> : children}</div>
    </details>
  )
}

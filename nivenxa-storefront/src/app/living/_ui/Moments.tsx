'use client'
import { Children, useEffect, useRef, useState, type ReactNode } from 'react'
import s from './Landing.module.scss'

// The four moments of the public page (Prompt L). Laptop: four cards in a row; tablet: two by two; phone: a sideways swipe with dots under it.
// Nothing moves by itself. Every card is in the page for screen readers, the row can be scrolled by keyboard (it takes focus), and each dot is a button that brings its card
// into view, at once when the reader asks for less motion.
export default function Moments({ label, dotsLabel, dotLabels, children }: { label: string; dotsLabel: string; dotLabels: string[]; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null), [at, setAt] = useState(0), items = Children.toArray(children)
  useEffect(() => {
    const el = track.current; if (!el) return
    const onScroll = () => { const cards = [...el.children] as HTMLElement[]; let best = 0, gap = Infinity
      cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - el.offsetLeft - el.scrollLeft); if (d < gap) { gap = d; best = i } }); setAt(best) }
    el.addEventListener('scroll', onScroll, { passive: true }); return () => el.removeEventListener('scroll', onScroll)
  }, [])
  const go = (i: number) => { const el = track.current, card = el?.children[i] as HTMLElement | undefined; if (!el || !card) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ left: card.offsetLeft - el.offsetLeft, behavior: still ? 'auto' : 'smooth' }); setAt(i) }
  return (
    <div className={s.moments}>
      {/* the row takes focus so that a keyboard can scroll it on a phone; on wider screens every card is already in view */}
      <ul ref={track} className={s.momentRow} aria-label={label} tabIndex={0}>{items.map((c, i) => <li key={i} className={s.momentItem}>{c}</li>)}</ul>
      <div className={s.dots} role="group" aria-label={dotsLabel}>
        {items.map((_, i) => <button key={i} type="button" className={s.dot} aria-label={dotLabels[i]} aria-current={at === i ? 'true' : undefined} onClick={() => go(i)}><span /></button>)}
      </div>
    </div>
  )
}

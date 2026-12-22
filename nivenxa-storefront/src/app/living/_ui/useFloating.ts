import { useEffect, useLayoutEffect, type RefObject } from 'react'

const GAP = 4, EDGE = 8
/**
 * A list or small panel that opens below its button and is drawn over everything (position: fixed), so that a scrolling area, the header and the footer never cut it off. It opens upwards when
 * there is no room below, stays inside the screen, and closes on a press or focus outside it and when what is behind it moves. `ready` runs once it stands in its place.
 */
export function useFloating(open: boolean, setOpen: (open: boolean) => void, button: RefObject<HTMLElement | null>, box: RefObject<HTMLElement | null>, ready: (box: HTMLElement) => void, align: 'start' | 'end' = 'start') {
  useLayoutEffect(() => {
    const el = box.current, b = button.current
    if (!open || !el || !b) return
    const r = b.getBoundingClientRect(), W = document.documentElement.clientWidth, H = window.visualViewport?.height ?? window.innerHeight
    const below = H - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE, up = below < Math.min(el.scrollHeight, 240) && above > below
    const css = (k: string, v: number) => el.style.setProperty(k, `${v}px`)
    css('max-height', Math.max(up ? above : below, 96))
    if (up) css('bottom', window.innerHeight - r.top + GAP); else css('top', r.bottom + GAP)
    if (align === 'start') css('min-width', Math.min(r.width, W - 2 * EDGE))
    css('left', 0) // measured where it has the whole width: at its first place, beside the button, it would squeeze into the room left before the edge
    css('left', Math.max(EDGE, Math.min(align === 'end' ? r.right - el.offsetWidth : r.left, W - EDGE - el.offsetWidth)))
    ready(el)
    // only when it opens: `ready` and the rest are the same for as long as it stays open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!(e.target instanceof Node && (box.current?.contains(e.target) || button.current?.contains(e.target)))) setOpen(false) }
    const size = () => setOpen(false)
    // the end of a scroll that began before it opened leaves the button where it is: only a button that moves closes the list
    const at = button.current?.getBoundingClientRect(), moved = (e: Event) => { const now = button.current?.getBoundingClientRect(); if (!at || !now || Math.abs(now.top - at.top) > 2 || Math.abs(now.left - at.left) > 2) away(e) }
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away); document.addEventListener('scroll', moved, true); window.addEventListener('resize', size)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('scroll', moved, true); window.removeEventListener('resize', size) }
  }, [open, setOpen, box, button])
}

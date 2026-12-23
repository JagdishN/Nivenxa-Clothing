import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

const keyOf = () => {
  const entry = (window as { navigation?: { currentEntry?: { key?: string } | null } }).navigation?.currentEntry?.key
  return { id: `nx-scroll:${entry ?? location.pathname + location.search}`, exact: !!entry }
}
const read = (id: string) => { try { const v = sessionStorage.getItem(id); return v === null ? null : Number(v) } catch { return null } }
const write = (id: string, top: number) => { try { sessionStorage.setItem(id, String(Math.round(top))) } catch { /* the position is a convenience only */ } }

/**
 * In the frame only the content area scrolls, and a browser keeps the scroll position of the window, not of an area inside it. This does for the area what the browser does for a
 * window: a new page opens at the top, Back, Forward and Reload return to where the reader was, and a link to a section (#…) is left alone.
 */
export function useContentScroll(area: RefObject<HTMLElement | null>, pathname: string) {
  const shown = useRef(pathname), returning = useRef(false), stop = useRef<() => void>(() => undefined)

  useEffect(() => {
    const el = area.current
    if (!el) return
    // The page may still be loading, so the position is held until it is reached and stays reached, the reader does something, or four seconds have passed.
    const restore = (top: number) => {
      stop.current()
      let frame = 0, steady = 0
      const until = Date.now() + 4000, acts = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
      const end = () => { cancelAnimationFrame(frame); for (const a of acts) window.removeEventListener(a, end, true); returning.current = false; stop.current = () => undefined }
      const step = () => {
        if (shown.current === location.pathname) { el.scrollTop = top; steady = Math.abs(el.scrollTop - top) <= 1 ? steady + 1 : 0 }
        if (steady > 20 || Date.now() > until) end(); else frame = requestAnimationFrame(step)
      }
      returning.current = true
      for (const a of acts) window.addEventListener(a, end, { capture: true, passive: true })
      stop.current = end
      step()
    }
    const remember = () => { if (!returning.current) write(keyOf().id, el.scrollTop) }
    const back = () => { if (!location.hash) restore(read(keyOf().id) ?? 0) }
    const { id, exact } = keyOf(), type = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type
    const before = exact || type === 'reload' || type === 'back_forward' ? read(id) : null
    if (before) restore(before)
    // Page Up, Page Down, Home, End, arrows and Space act on the content before anything in it has been focused.
    const keys = (e: KeyboardEvent) => { if (document.activeElement === document.body && /^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown| )$/.test(e.key)) el.querySelector<HTMLElement>('main')?.focus({ preventScroll: true }) }
    el.addEventListener('scroll', remember, { passive: true }); window.addEventListener('popstate', back); document.addEventListener('keydown', keys)
    return () => { stop.current(); el.removeEventListener('scroll', remember); window.removeEventListener('popstate', back); document.removeEventListener('keydown', keys) }
  }, [area])

  useLayoutEffect(() => {
    if (shown.current === pathname) return
    shown.current = pathname
    if (!returning.current && !location.hash) area.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [area, pathname])
}

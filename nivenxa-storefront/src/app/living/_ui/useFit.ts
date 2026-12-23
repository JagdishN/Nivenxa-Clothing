import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Calls `fit` with the room there is and the width each label needs: at once, when the room changes, and when a font has loaded. The labels are measured in a hidden copy (`ruler`), so that
 * a choice that is not shown at the moment can still be measured. A resize observer answers before the browser paints, so nothing jumps.
 */
export function useFit(box: RefObject<HTMLElement | null>, ruler: RefObject<HTMLElement | null>, key: string, fit: (room: number, widths: number[]) => void) {
  const now = useRef(fit)
  useLayoutEffect(() => { now.current = fit })
  useLayoutEffect(() => {
    const el = box.current, r = ruler.current
    if (!el || !r) return
    const run = () => {
      const c = getComputedStyle(el)
      now.current(el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), [...r.children].map((x) => Math.ceil(x.getBoundingClientRect().width)))
    }
    const o = new ResizeObserver(run)
    o.observe(el); o.observe(r)
    return () => o.disconnect()
  }, [box, ruler, key])
}

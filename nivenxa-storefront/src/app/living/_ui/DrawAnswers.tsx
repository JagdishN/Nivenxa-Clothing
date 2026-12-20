'use client'
import { useEffect, useReducer } from 'react'

/**
 * In a production build the answer to a saved form, or the next page, arrived completely but was sometimes not drawn until something else on the screen changed (Next 16.2.6 with React 19.2.4; measured on
 * 20 Dec 2026: always on the expenses page). The person saw neither the result nor the message, and could think that nothing was saved. React had put the update aside and was not told to look again.
 * Any change of state makes it look again, so this component changes its own (it draws nothing) a few times after each answer is complete. It does not repeat a request or save anything.
 * A later Next.js version may not need it: it can go when scripts/dev/synthetic-ui-review-corrections.cjs (the DRAWN checks, on the production build) passes without it.
 */
const AFTER_MS = [0, 60, 250, 1000, 2500]
const listeners = new Set<() => void>()
function install() {
  const w = window as Window & { __livingDraw?: boolean }
  if (w.__livingDraw) return
  w.__livingDraw = true
  const send = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const r = await send(input, init)
    const h = init?.headers ? new Headers(init.headers) : null
    if (h && (h.has('next-action') || (h.has('rsc') && !h.has('next-router-prefetch') && !h.has('next-router-segment-prefetch')))) {
      const look = () => { for (const ms of AFTER_MS) setTimeout(() => { for (const l of listeners) l() }, ms) }
      try { r.clone().arrayBuffer().then(look, look) } catch { look() }
    }
    return r
  }
}

export default function DrawAnswers() {
  const [, look] = useReducer((n: number) => n + 1, 0)
  useEffect(() => { install(); listeners.add(look); return () => { listeners.delete(look) } }, [])
  return null
}

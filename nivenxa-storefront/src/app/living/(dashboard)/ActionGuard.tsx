'use client'
import { useLayoutEffect } from 'react'
import { APARTMENT_HEADER } from '@/lib/living/apartmentRequest'

/**
 * RV-08 and RV-18, for every Server Action of the dashboard:
 * - each one carries the apartment this screen shows (see lib/living/apartmentRequest.ts; the server compares it);
 * - the same form is not sent a second time while its first sending is still on its way. Other forms are not held up.
 */
let shown = ''
const busy = new Set<HTMLFormElement>()
let running = 0

function install() {
  const w = window as Window & { __livingActions?: boolean }
  if (w.__livingActions) return
  w.__livingActions = true
  const send = window.fetch.bind(window)
  const release = () => { if (running === 0) { for (const f of busy) f.removeAttribute('aria-busy'); busy.clear() } }
  window.fetch = async (input, init) => {
    const headers = init?.headers ? new Headers(init.headers) : null
    if (!headers?.has('next-action')) return send(input, init)
    if (shown) headers.set(APARTMENT_HEADER, shown)
    running++
    // the answer is in; the next screen needs a moment before this form is gone
    try { const r = await send(input, { ...init, headers }); running--; setTimeout(release, 500); return r }
    catch (e) { running--; release(); throw e }   // no answer: the person may press again at once
  }
  // window, not document: after React has seen the event, so a form that asked for a confirmation first (preventDefault) is not held
  window.addEventListener('submit', (e) => {
    const f = e.target as HTMLFormElement
    if (busy.has(f)) return
    busy.add(f); f.setAttribute('aria-busy', 'true')
    setTimeout(release, 300)   // nothing was sent (a confirmation, or a search form)
  })
  document.addEventListener('submit', (e) => { if (busy.has(e.target as HTMLFormElement)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
}

export default function ActionGuard({ apartmentId }: { apartmentId: string }) {
  useLayoutEffect(() => { shown = apartmentId; install() }, [apartmentId])
  return null
}

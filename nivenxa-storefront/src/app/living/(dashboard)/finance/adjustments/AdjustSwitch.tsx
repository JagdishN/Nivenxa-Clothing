'use client'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { PanelDialog } from '@/app/living/_ui/SidePanel'
import { openModal } from '@/app/living/_ui/modal'
import { StatusBadge } from '@/app/living/_ui/ui'
import x from './Adjustments.module.scss'

/**
 * The automatic adjustment switch (owner decision, 22 Dec). Flipping it never changes the setting: it opens the existing "Propose a change" form in a side panel, with the new state
 * already chosen, and the setting changes only when another manager approves. Closing the panel without sending puts the switch back. While a proposal waits, the switch shows
 * that state and cannot be flipped. All words come from the page (the translation system).
 */
export default function AdjustSwitch({ label, on, pending, state, title, children }: {
  label: string; on: boolean; pending: boolean; state: string; title: string; children: ReactNode
}) {
  const [flipped, setFlipped] = useState(false), d = useRef<HTMLDialogElement>(null), stateId = useId(), shown = flipped ? !on : on
  // whatever closes the panel (Cancel, ×, Escape, a press outside, or the proposal sent), the switch shows the setting again; a sent proposal comes back as "waiting"
  useEffect(() => { const el = d.current; if (!el) return; const back = () => setFlipped(false); el.addEventListener('close', back); return () => el.removeEventListener('close', back) }, [])
  const flip = () => { if (pending) return; setFlipped(true); openModal(d.current) }
  return (
    <>
      <div className={x.switchRow}>
        <button type="button" role="switch" aria-checked={shown} aria-describedby={stateId} aria-disabled={pending || undefined} data-pending={pending || undefined} className={x.switch} onClick={flip}>
          <span className={x.track} aria-hidden="true"><span className={x.thumb} /></span>
          <span className={x.switchLabel}>{label}</span>
        </button>
        <span id={stateId}><StatusBadge tone={pending ? 'wait' : on ? 'ok' : 'neutral'}>{state}</StatusBadge></span>
      </div>
      <PanelDialog ref={d} title={title}>{children}</PanelDialog>
    </>
  )
}

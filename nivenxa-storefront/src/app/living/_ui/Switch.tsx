'use client'
import { useState } from 'react'
import { useT } from './LangContext'
import { COMMON } from './text/common'
import s from './Kit.module.scss'

/**
 * On or off. It shows what is recorded (`on`) and moves only when that has changed: `onToggle` does the work, with its confirmation where there is one, and the page then gives the new value.
 * While it runs the switch takes no other press. `quiet`: no On/Off text beside it, and the Peacock and light grey track (the label alone says what it does).
 */
export default function Switch({ on, label, onToggle, quiet }: { on: boolean; label: string; onToggle: (next: boolean) => Promise<void> | void; quiet?: boolean }) {
  const t = useT(COMMON), [busy, setBusy] = useState(false)
  async function press() { if (busy) return; setBusy(true); try { await onToggle(!on) } finally { setBusy(false) } }
  return (
    <button type="button" role="switch" aria-checked={on} aria-busy={busy || undefined} aria-disabled={busy || undefined} className={quiet ? `${s.switch} ${s.quiet}` : s.switch} onClick={() => void press()}>
      <span className={s.track} aria-hidden="true" /><span>{label}</span>{quiet ? null : <span className={s.state} aria-hidden="true">{t(busy ? 'working' : on ? 'on' : 'off')}</span>}
    </button>
  )
}

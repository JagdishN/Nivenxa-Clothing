import type { ReactNode } from 'react'
import Icon from './Icon'
import s from './StepBar.module.scss'

/**
 * The row of a step (docs/living-ui-rules.md, Steps): a white card 16 px below the tabs of the section, never in that row. On the left "Step 2 of 5" in small grey text, then the name of the
 * step and a short status; on the right the step's buttons, at most one primary and one secondary. The header, the tabs and this row stay in place while the content scrolls.
 * On a phone the left part is in the card of steps, and the buttons stand in a white bar fixed just above the bottom menu.
 */
export default function StepBar({ where, name, status, label, children }: { where?: string; name: string; status?: string; label: string; children?: ReactNode }) {
  return (
    <div className={s.bar} role="group" aria-label={label} data-step-bar><div className={s.card}>
      <div className={s.where}>{where ? <span className={s.of}>{where}</span> : null}<p className={s.name}><strong>{name}</strong>{status ? <span className={s.status}> · {status}</span> : null}</p></div>
      {children ? <div className={s.actions} data-step-actions>{children}</div> : null}
    </div></div>
  )
}
/** Why the primary action cannot be used now, beside it in amber. Give the button `aria-describedby` with the same id. */
export function Why({ id, children }: { id: string; children: ReactNode }) {
  return <span id={id} className={s.why}>{children}</span>
}
/** The lock in a primary button that cannot be used now. */
export function Locked() {
  return <Icon name="lock" size={16} />
}

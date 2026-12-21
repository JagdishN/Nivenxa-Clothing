import type { ReactNode } from 'react'
import s from './StepBar.module.scss'

/** The last thing on a page of steps: one white bar with where the reader is on the left and the actions of the step on the right. It stays in sight while long content scrolls; on a phone it does not, and its buttons take the full width. */
export default function StepBar({ where, note, label, children }: { where: string; note?: ReactNode; label: string; children: ReactNode }) {
  return <div className={s.bar} role="group" aria-label={label} data-step-bar><div className={s.where}><strong>{where}</strong>{note}</div><div className={s.actions}>{children}</div></div>
}

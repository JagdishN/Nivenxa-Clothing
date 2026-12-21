import Link from 'next/link'
import { StatusBadge, type Tone } from './ui'
import s from './Steps.module.scss'

export interface Step { id: string; label: string; href: string; tone: Tone; status: string }
/** The steps of one piece of work, in order, each with its number and status; links, so any step can be opened. They are not buttons and do not look like them. */
export default function Steps({ label, steps, active }: { label: string; steps: Step[]; active: string }) {
  return (
    <nav aria-label={label} className={s.steps}>
      <ol>{steps.map((x, n) => <li key={x.id}><Link href={x.href} aria-current={x.id === active ? 'step' : undefined}><span className={s.number}>{n + 1}</span><span className={s.name}>{x.label}</span> <StatusBadge tone={x.tone}>{x.status}</StatusBadge></Link></li>)}</ol>
    </nav>
  )
}

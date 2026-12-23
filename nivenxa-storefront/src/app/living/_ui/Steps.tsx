import Link from 'next/link'
import type { ReactNode } from 'react'
import Icon from './Icon'
import s from './Steps.module.scss'

/** How far a step is. `fix`: something in it must be put right. `open`: not started, or begun. `wait`: it waits for an earlier step. */
export type StepState = 'fix' | 'open' | 'wait' | 'done'
export interface Step { id: string; label: string; /** a shorter name for the narrow row on a tablet */ short?: string; href: string; state: StepState; status: string }
/**
 * The steps of one piece of work in one white card (docs/living-ui-rules.md, Steps): numbered circles joined by a line, each with its name and its status in words. Every step is a link.
 * On a phone: where the reader is, a bar with one part per step, the steps that need fixing, and "All steps" with the full list. `help` is the page's info icon, shown here on a phone only.
 */
export default function Steps({ label, steps, active, where, allSteps, help }: { label: string; steps: Step[]; active: string; /** "Step 1 of 5" */ where: string; allSteps: string; help?: ReactNode }) {
  const now = steps.find((x) => x.id === active) ?? steps[0], fix = steps.filter((x) => x.state === 'fix' && x.id !== now.id)
  const list = (
    <ol>{steps.map((x, n) => (
      <li key={x.id} data-state={x.state}><Link href={x.href} aria-current={x.id === active ? 'step' : undefined}>
        <span className={s.circle}>{x.state === 'done' ? <Icon name="check" size={18} /> : n + 1}</span><span className={s.words}><span className={s.name}>{x.short ? <><span className={s.long}>{x.label}</span><span className={s.short}>{x.short}</span></> : x.label}</span> <span className={s.status}>{x.status}</span></span>
      </Link></li>
    ))}</ol>
  )
  return (
    <div className={s.card} data-steps>
      <nav aria-label={label} className={s.line}>{list}</nav>
      <div className={s.phone}>
        <div className={s.now}><div><p className={s.where}>{where}</p><p className={s.nowName}>{now.label}</p></div><span className={s.status} data-state={now.state}>{now.status}</span>{help}</div>
        <div className={s.bar} aria-hidden="true">{steps.map((x) => <span key={x.id} data-state={x.state} data-now={x.id === active || undefined} />)}</div>
        {fix.length ? <ul className={s.fix}>{fix.map((x) => <li key={x.id}><Link href={x.href}>{x.label}</Link><span className={s.status} data-state="fix">{x.status}</span></li>)}</ul> : null}
        <details className={s.all}><summary>{allSteps}<Icon name="chevronDown" size={16} /></summary><nav aria-label={label}>{list}</nav></details>
      </div>
    </div>
  )
}

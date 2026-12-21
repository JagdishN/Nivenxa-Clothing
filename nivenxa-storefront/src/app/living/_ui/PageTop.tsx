import type { ReactNode } from 'react'
import Icon, { type IconName } from './Icon'
import { HowItWorks } from './SidePanel'
import ui from './ui.module.scss'
import s from './Kit.module.scss'

// The parts a page with the shared components starts with. Server- and client-safe.

/**
 * The title of a page (the frame shows it in its header) and the line above its content: `left` is the month, on the right the explanation of the page and its actions.
 * `line`: at most one line of help; longer help is `help`, behind "How this works".
 */
export function PageTop({ title, line, help, left, children }: { title: string; line?: string; help?: ReactNode; left?: ReactNode; children?: ReactNode }) {
  return (
    <div className={s.top}>
      <h1 className={ui.title}>{title}</h1>
      {left || line ? <div className={s.left}>{left}{line ? <p className={s.line}>{line}</p> : null}</div> : null}
      {help || children ? <div className={s.right}>{help ? <HowItWorks title={title}>{typeof help === 'string' ? <p>{help}</p> : help}</HowItWorks> : null}{children}</div> : null}
    </div>
  )
}
/** Nothing here yet: a small icon, one sentence and, where the reader's role can act, the next action. */
export function Empty({ text, icon = 'folder', action }: { text: string; icon?: IconName; action?: ReactNode }) {
  return <div className={s.empty} role="status"><span className={s.emptyIcon}><Icon name={icon} size={22} /></span><p>{text}</p>{action}</div>
}
/** Parts below each other, 16 px apart. `sides`: a wide part and a narrow one beside it, below each other on a small screen. */
export function Stack({ children, sides }: { children: ReactNode; sides?: boolean }) {
  return <div className={sides ? s.sides : s.stack}>{children}</div>
}

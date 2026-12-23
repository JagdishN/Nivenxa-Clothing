import type { ReactNode } from 'react'
import Icon, { type IconName } from './Icon'
import Explain from './Explain'
import ui from './ui.module.scss'
import s from './Kit.module.scss'

// The parts a page with the shared components starts with. Server- and client-safe.

/**
 * The title of a page (the frame shows it in its header) and the line above its content: `left` is the month, on the right its actions.
 * `line`: at most one line of help; longer help is `help`, behind the info icon after it.
 * `helpInHead`: a page with no month (Automatic adjustments, Late charges) puts its info icon beside the title, on a phone too, not in a row of its own.
 * `month`: the page's month (HeaderMonth), beside the title in the header with the info icon after it. On a phone there is no room for that icon there: the page puts the same help in its first card.
 */
export function PageTop({ title, month, line, help: explained, left, children, helpInHead }: { title: string; month?: ReactNode; helpInHead?: boolean; line?: string; help?: ReactNode; left?: ReactNode; children?: ReactNode }) {
  const head = !month && helpInHead && explained
  const help = month || head ? null : explained
  return (
    <div className={s.top}>
      {month ? <div data-page-head><h1 className={ui.title}>{title}</h1>{month}{explained ? <span className={s.headHelp}><Explain title={title}>{explained}</Explain></span> : null}</div> : head ? <div data-page-head><h1 className={ui.title}>{title}</h1><Explain title={title}>{explained}</Explain></div> : <h1 className={ui.title}>{title}</h1>}
      {left || line || help ? <div className={s.left}>{left}{line ? <p className={s.line}>{line}</p> : null}{help ? <Explain title={title}>{help}</Explain> : null}</div> : null}
      {children ? <div className={s.right}>{children}</div> : null}
    </div>
  )
}
/** Nothing here yet: a small icon, one sentence and, where the reader's role can act, the next action. */
/** The shared empty state: icon chip, an optional title, one line and an optional action. `fill`: the whole content area is empty, so the card takes the room that is left and centres its content (inside Grow of a FitPage). */
export function Empty({ text, icon = 'folder', action, title, fill }: { text: string; icon?: IconName; action?: ReactNode; title?: string; fill?: boolean }) {
  return <div className={fill ? `${s.empty} ${s.emptyFill}` : s.empty} role="status"><span className={s.emptyIcon}><Icon name={icon} size={22} /></span>{title ? <h2 className={s.emptyTitle}>{title}</h2> : null}<p>{text}</p>{action}</div>
}
/** Parts below each other, 16 px apart. `sides`: a wide part and a narrow one beside it, below each other on a small screen. */
export function Stack({ children, sides }: { children: ReactNode; sides?: boolean }) {
  return <div className={sides ? s.sides : s.stack}>{children}</div>
}

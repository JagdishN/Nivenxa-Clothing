import type { ReactNode } from 'react'
import Explain from './Explain'
import type { IconName } from './Icon'
import SubjectIcon, { type MoneySubject, type Subject } from './SubjectIcon'
import s from './Page.module.scss'

// The shared page, section and card of Living. They own the spacing (docs/living-ui-rules.md): a page is built from them and sets no margins or padding of its own. Server- and client-safe.

/** The content of a page, centred, with the space around it. The frame (AppShell) puts one around every member page, so a page does not add its own. */
export function Page({ children }: { children: ReactNode }) {
  return <div className={s.page} data-living-page>{children}</div>
}
interface HeadProps { title: string; actions?: ReactNode; /** its explanation, behind the info icon beside the title */ help?: ReactNode; /** the title of that explanation, when it is not `title` */ helpTitle?: string; /** a main card: the subject and icon its heading starts with (a figure card: the money colour of its amount) */ icon?: [Subject | MoneySubject, IconName]; /** a short line under the title */ line?: string }
function Head({ title, actions, icon, help, helpTitle, line }: HeadProps) {
  const name = <h2 className={s.title}>{title}</h2>
  return (
    <div className={icon ? `${s.head} ${s.main}` : s.head}>
      {icon || help || line ? (
        <div className={s.named}>
          {icon ? <SubjectIcon head subject={icon[0]} name={icon[1]} /> : null}
          <div className={s.names}><div className={s.helped}>{name}{help ? <Explain title={title} heading={helpTitle}>{help}</Explain> : null}</div>{line ? <p className={s.line}>{line}</p> : null}</div>
        </div>
      ) : name}
      {actions}
    </div>
  )
}
/** A titled block of a page. */
export function Section({ children, ...head }: Omit<HeadProps, 'icon' | 'line'> & { children: ReactNode }) {
  return <section className={s.section}><Head {...head} />{children}</section>
}
/** A white card. With a title it starts with that heading (and the card's actions beside it). */
export function Card({ title, children, ...head }: Partial<HeadProps> & { children: ReactNode }) {
  return <section className={s.card}>{title ? <Head title={title} {...head} /> : null}{children}</section>
}
/** Cards side by side where there is room, below each other where there is not. */
export function CardGrid({ children }: { children: ReactNode }) {
  return <div className={s.cards}>{children}</div>
}

import type { ReactNode } from 'react'
import s from './Page.module.scss'

// The shared page, section and card of Living. They own the spacing (docs/living-ui-rules.md): a page is built from them and sets no margins or padding of its own. Server- and client-safe.

/** The content of a page, centred, with the space around it. The frame (AppShell) puts one around every member page, so a page does not add its own. */
export function Page({ children }: { children: ReactNode }) {
  return <div className={s.page} data-living-page>{children}</div>
}
function Head({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return <div className={s.head}><h2 className={s.title}>{title}</h2>{actions}</div>
}
/** A titled block of a page. */
export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className={s.section}><Head title={title} actions={actions} />{children}</section>
}
/** A white card. With a title it starts with that heading (and the card's actions beside it). */
export function Card({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className={s.card}>{title ? <Head title={title} actions={actions} /> : null}{children}</section>
}
/** Cards side by side where there is room, below each other where there is not. */
export function CardGrid({ children }: { children: ReactNode }) {
  return <div className={s.cards}>{children}</div>
}

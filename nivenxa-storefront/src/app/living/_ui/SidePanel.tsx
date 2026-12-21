'use client'
import { createContext, useContext, useRef, type ReactNode, type Ref } from 'react'
import { buttonClass, type ButtonKind } from './Button'
import Icon from './Icon'
import { useT } from './LangContext'
import { openModal } from './modal'
import { COMMON } from './text/common'
import s from './SidePanel.module.scss'

/** Closes the side panel a form stands in; null outside one. A form in a panel shows Cancel and its main action at the bottom of the panel. */
const Panel = createContext<{ close: () => void } | null>(null)
export const usePanel = () => useContext(Panel)
export { s as panelStyles }

/** The panel itself: the title and × stay at the top, the fields scroll, and the buttons of the form in it (.foot) stay at the bottom. Full screen on a phone. */
export function PanelDialog({ title, children, ref, small }: { title: string; children: ReactNode; ref?: Ref<HTMLDialogElement>; small?: boolean }) {
  const own = useRef<HTMLDialogElement>(null), t = useT(COMMON), close = () => own.current?.close()
  const both = (el: HTMLDialogElement | null) => { own.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }
  return (
    <dialog ref={both} className={small ? s.small : s.panel} aria-label={title} onClick={(e) => { if (e.target === own.current) close() }}>
      <div className={s.head}><h2>{title}</h2><button type="button" className={s.close} aria-label={t('close')} onClick={close}><Icon name="close" /></button></div>
      <div className={s.body}><Panel.Provider value={small ? null : { close }}>{children}</Panel.Provider></div>
    </dialog>
  )
}
/** A button that opens a side panel. Escape, × or a press outside closes it, what was typed stays, and focus returns to the button (as before the redesign). */
export default function SidePanel({ label, title, children, kind = 'primary' }: { label: string; title?: string; children: ReactNode; kind?: ButtonKind }) {
  const d = useRef<HTMLDialogElement>(null)
  return <><button type="button" className={buttonClass(kind)} aria-haspopup="dialog" onClick={() => openModal(d.current)}>{label}</button><PanelDialog ref={d} title={title ?? label}>{children}</PanelDialog></>
}
/** "How this works": the explanation of a page or a part of it, in a small panel. Warnings about money, approvals or what cannot be undone do not belong here: they stay beside their form or button. */
export function HowItWorks({ title, children }: { title: string; children: ReactNode }) {
  const d = useRef<HTMLDialogElement>(null), t = useT(COMMON)
  return <><button type="button" className={buttonClass('text')} aria-haspopup="dialog" onClick={() => openModal(d.current)}>{t('howItWorks')}</button><PanelDialog ref={d} small title={title}>{children}</PanelDialog></>
}

'use client'
import { createContext, useContext, useEffect, useRef, type ReactNode, type Ref } from 'react'
import { buttonClass, type ButtonKind } from './Button'
import Icon, { type IconName } from './Icon'
import { useT } from './LangContext'
import { openModal } from './modal'
import { COMMON } from './text/common'
import s from './SidePanel.module.scss'

/** Closes the side panel a form stands in; null outside one. A form in a panel shows Cancel and its main action at the bottom of the panel. */
const Panel = createContext<{ close: () => void } | null>(null)
export const usePanel = () => useContext(Panel)
export { s as panelStyles }

/** The panel itself: the title and × stay at the top, the fields scroll, and the buttons of the form in it (.foot) stay at the bottom. Full screen on a phone. */
export function PanelDialog({ title, sub, children, ref }: { title: string; /** one short line under the title, such as the month */ sub?: string; children: ReactNode; ref?: Ref<HTMLDialogElement> }) {
  const own = useRef<HTMLDialogElement>(null), t = useT(COMMON), close = () => own.current?.close()
  const both = (el: HTMLDialogElement | null) => { own.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el }
  return (
    <dialog ref={both} className={s.panel} aria-label={title} onClick={(e) => { if (e.target === own.current) close() }}>
      <div className={s.head}>{sub ? <div className={s.titles}><h2>{title}</h2><p>{sub}</p></div> : <h2>{title}</h2>}<button type="button" className={s.close} aria-label={t('close')} onClick={close}><Icon name="close" /></button></div>
      <div className={s.body}><Panel.Provider value={{ close }}>{children}</Panel.Provider></div>
    </dialog>
  )
}
/**
 * A button that opens a side panel. Escape, × or a press outside closes it, what was typed stays, and focus returns to the button (as before the redesign).
 * `open`: it opens by itself with the page, for the old address of a tab that became this panel (tab=add). `name`: the accessible name of the button, when its label is one short word (Edit, Respond) that needs what it is about.
 */
export default function SidePanel({ label, title, sub, icon, children, kind = 'primary', open, name }: { label: string; title?: string; sub?: string; /** a small icon before the label, such as plus for Add */ icon?: IconName; children: ReactNode; kind?: ButtonKind; open?: boolean; name?: string }) {
  const d = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) openModal(d.current) }, [open])
  return <><button type="button" className={buttonClass(kind)} aria-haspopup="dialog" aria-label={name} onClick={() => openModal(d.current)}>{icon ? <Icon name={icon} size={18} /> : null}{label}</button><PanelDialog ref={d} title={title ?? label} sub={sub}>{children}</PanelDialog></>
}

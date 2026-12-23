'use client'
import { openModal } from './modal'
import { useRef, type ReactNode } from 'react'
import { useKit } from './Kit'
import { useT } from './LangContext'
import SidePanel from './SidePanel'
import { COMMON } from './text/common'
import s from './ui.module.scss'

/** A button that opens a side panel holding a form or details. The panel scrolls on its own; the page behind keeps its scroll position, menu and main actions.
 *  In a page with the shared components it is the new SidePanel. Escape, the close button or a click on the shaded area closes it. Focus returns to the button (native <dialog> behaviour). */
export default function Drawer({ label, title, children, quiet = false }: { label: string; title?: string; children: ReactNode; quiet?: boolean }) {
  const d = useRef<HTMLDialogElement>(null); const c = useT(COMMON), kit = useKit()
  const head = title ?? label
  if (kit) return <SidePanel label={label} title={title} kind={quiet ? 'secondary' : 'primary'}>{children}</SidePanel>
  return (
    <>
      <button type="button" className={quiet ? s.btnQuiet : s.btn} aria-haspopup="dialog" onClick={() => openModal(d.current)}>{label}</button>
      <dialog ref={d} className={s.drawer} aria-label={head} onClick={(e) => { if (e.target === d.current) d.current?.close() }}>
        <div className={s.drawerHead}><h2>{head}</h2><button type="button" className={s.btnQuiet} onClick={() => d.current?.close()}>{c('close')}</button></div>
        <div className={s.drawerBody}>{children}</div>
      </dialog>
    </>
  )
}

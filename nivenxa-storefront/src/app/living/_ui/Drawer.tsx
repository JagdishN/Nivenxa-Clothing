'use client'
import { openModal } from './modal'
import { useRef, type ReactNode } from 'react'
import { useT } from './LangContext'
import { COMMON } from './text/common'
import s from './ui.module.scss'

/** A button that opens a side panel holding a form or details. The panel scrolls on its own; the page behind keeps its scroll position, menu and main actions.
 *  Escape, the close button or a click on the shaded area closes it. Focus returns to the button (native <dialog> behaviour). */
export default function Drawer({ label, title, children, quiet = false }: { label: string; title?: string; children: ReactNode; quiet?: boolean }) {
  const d = useRef<HTMLDialogElement>(null); const c = useT(COMMON)
  const head = title ?? label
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

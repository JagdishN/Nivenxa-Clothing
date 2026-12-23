'use client'
import { createContext, useContext, useRef, useState, useTransition, type CSSProperties, type ReactNode } from 'react'
import { unstable_rethrow } from 'next/navigation'
import ConfirmDialog from '../(dashboard)/ConfirmDialog'
import { useT } from './LangContext'
import { GUARD } from './text/guard'
import s from './ui.module.scss'

/**
 * A form that keeps what was typed until it is really saved (RV-09). The action answers { error } when nothing (or not everything) was saved, and the message stands in the form; on success it redirects or
 * answers without an error; what was typed is then what was saved (give the rows a key with their saved values, so that a later change by someone else is shown). React empties a form with `action={...}` after every run, also a refused one, so this one sends it itself. It is sent once at a time,
 * and "no answer" is never shown as "saved".
 * `emptyAfter`: a form that adds something is empty again afterwards. `ask`: a confirmation first. `once`: the name of a field with an id for this one entry; sending it again after no answer came carries the same id, so the database can tell it is the same entry.
 */
export type KeepResult = { error?: string } | void
/** What happens once a form inside it was saved: a card that shows its table to edit goes back to reading (EditableCard). */
export const AfterSave = createContext<(() => void) | null>(null)
export interface Ask { message: string; cancel: string; confirm: string; pending: string }
export default function KeepForm({ action, children, className, style, id, label, ask, once, emptyAfter, onSaved, foot }: {
  action: (fd: FormData) => Promise<KeepResult>
  children?: ReactNode
  className?: string
  style?: CSSProperties
  id?: string
  label?: string
  ask?: Ask | null
  once?: string
  emptyAfter?: boolean
  /** runs once it was saved, such as closing the side panel the form stands in */
  onSaved?: () => void
  /** the buttons of a form in a side panel: they come after the message, at the bottom of the panel */
  foot?: ReactNode
}) {
  const t = useT(GUARD), after = useContext(AfterSave)
  const form = useRef<HTMLFormElement>(null), running = useRef(false), entry = useRef(''), held = useRef<FormData | null>(null)
  const [pending, start] = useTransition()
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')

  function send(fd: FormData): Promise<void> {
    if (running.current) return Promise.resolve()
    running.current = true
    if (once) { entry.current ||= crypto.randomUUID(); fd.set(once, entry.current) }
    const saved = () => { entry.current = ''; if (emptyAfter) form.current?.reset(); onSaved?.(); after?.() }
    setError('')
    return new Promise((done) => start(async () => {
      try { const r = await action(fd); if (r?.error) setError(r.error); else saved() }
      catch (x) {
        try { unstable_rethrow(x) } catch (next) { saved(); throw next }   // it was saved, and the next page is on its way
        setError(t('noAnswer'))
      }
      finally { running.current = false; done() }
    }))
  }
  return (
    <>
      <form ref={form} id={id} className={className} style={style} aria-label={label} aria-busy={pending || undefined} onSubmit={(e) => {
        e.preventDefault()
        if (running.current) return
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter)
        if (ask) { held.current = fd; setAsking(true) } else void send(fd)
      }}>
        {children}
        {error ? <p role="alert" className={s.fieldError} style={{ flexBasis: '100%', margin: '0.5rem 0 0' }}>{error}</p> : null}
        {foot}
      </form>
      {ask ? <ConfirmDialog open={asking} message={ask.message} cancelLabel={ask.cancel} confirmLabel={ask.confirm} pendingLabel={ask.pending}
        onConfirm={async () => { if (held.current) await send(held.current) }} onClose={() => setAsking(false)} /> : null}
    </>
  )
}

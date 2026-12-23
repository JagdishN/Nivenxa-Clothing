'use client'
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { buttonClass } from './Button'
import Icon, { type IconName } from './Icon'
import { AfterSave } from './KeepForm'
import { useT } from './LangContext'
import { Card } from './Page'
import type { Subject } from './SubjectIcon'
import { COMMON } from './text/common'
import s from './Lists.module.scss'

const Back = createContext<(() => void) | null>(null)

/**
 * A main card with a list to read (`view`, with Edit per row) and the same list as a table to edit (`edit`, the grid as it was before, with Save all changes and Cancel). "Edit as a table"
 * switches to the grid; Cancel goes back without saving and leaves nothing typed behind; once Save all changes went through it goes back by itself. `find`: the box in the heading, while reading.
 */
export default function EditableCard({ icon, title, line, find, editLabel, view, edit }: { icon: [Subject, IconName]; title: string; line?: string; find?: ReactNode; editLabel: string; view: ReactNode; edit: ReactNode | null }) {
  const [editing, setEditing] = useState(false), box = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null), moved = useRef(false)
  useEffect(() => {
    if (!moved.current) return
    if (editing) box.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
    else opener.current?.focus()
  }, [editing])
  const go = (on: boolean) => { moved.current = true; setEditing(on) }
  const actions = editing ? null : <div className={s.headActions}>{find}{edit ? <button ref={opener} type="button" className={buttonClass('secondary')} onClick={() => go(true)}><Icon name="pencil" size={18} />{editLabel}</button> : null}</div>
  return (
    <Card icon={icon} title={title} line={line} actions={actions}>
      <div ref={box}>{editing ? <Back.Provider value={() => go(false)}><AfterSave.Provider value={() => go(false)}>{edit}</AfterSave.Provider></Back.Provider> : view}</div>
    </Card>
  )
}

/** The buttons under the table to edit: Cancel, which goes back to reading, and Save all changes. */
export function EditBar({ save }: { save: string }) {
  const back = useContext(Back), t = useT(COMMON)
  return <div className={s.bar}><button type="button" className={buttonClass('secondary')} onClick={() => back?.()}>{t('cancel')}</button><button type="submit" className={buttonClass('primary')}>{save}</button></div>
}

'use client'
import { useEffect, useRef, useState } from 'react'
import { buttonClass } from './Button'
import Icon from './Icon'
import s from './Lists.module.scss'
import ui from './ui.module.scss'

/**
 * The box to choose a file in a form: a dashed box with an icon, its name, and a real Choose file button. The file field itself is the browser's own, under the button, so the form sends
 * exactly what it sent before; the name of the chosen file replaces the title. `hint`: only rules that exist today.
 */
export default function FileBox({ name, title, choose, label, hint, accept, required }: { name: string; title: string; choose: string; label: string; hint?: string; accept?: string; required?: boolean }) {
  const input = useRef<HTMLInputElement>(null), [file, setFile] = useState('')
  useEffect(() => {
    const form = input.current?.form, clear = () => setFile('')
    form?.addEventListener('reset', clear)
    return () => form?.removeEventListener('reset', clear)
  }, [])
  return (
    <div className={s.fileBox}>
      <span className={s.fileIcon}><Icon name="upload" size={22} /></span>
      <p className={s.fileTitle}>{file || title}</p>
      {hint ? <p className={s.hint}>{hint}</p> : null}
      <input ref={input} type="file" name={name} accept={accept} required={required} aria-label={label} tabIndex={-1} className={ui.sr} onChange={(e) => setFile(e.target.files?.[0]?.name ?? '')} />
      <button type="button" className={buttonClass('secondary')} aria-label={`${choose}: ${label}`} onClick={() => input.current?.click()}><Icon name="upload" size={18} />{choose}</button>
    </div>
  )
}

'use client'
import { useState } from 'react'
import Icon from './Icon'
import { useT } from './LangContext'
import { COMMON } from './text/common'
import s from './Lists.module.scss'

/**
 * "Find a document" in the heading of a card: it shows only the rows of the list `target` (an element id) whose words contain what is typed. It hides rows on this page only; it reads and sends
 * nothing. When no row is left it says so.
 */
export default function Find({ target, label }: { target: string; label: string }) {
  const t = useT(COMMON), [none, setNone] = useState(false)
  const filter = (typed: string) => {
    const box = document.getElementById(target), words = typed.trim().toLocaleLowerCase()
    if (!box) return
    let shown = 0
    box.querySelectorAll<HTMLElement>('tbody > tr, [data-find-row]').forEach((row) => {
      const hit = !words || (row.textContent ?? '').toLocaleLowerCase().includes(words)
      row.hidden = !hit
      if (hit) shown++
    })
    setNone(words !== '' && shown === 0)
  }
  return (
    <div className={s.findBox}>
      <label className={s.find}>
        <Icon name="search" size={18} />
        <input type="search" placeholder={label} aria-label={label} aria-controls={target} onChange={(e) => filter(e.target.value)} />
      </label>
      <p className={none ? s.findNone : s.sr} role="status">{none ? t('nothingFound') : ''}</p>
    </div>
  )
}

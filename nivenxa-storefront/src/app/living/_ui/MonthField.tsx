'use client'
import { useRef, useState, type KeyboardEvent } from 'react'
import Icon from './Icon'
import { useLang, useT } from './LangContext'
import { monthName, monthText } from './dates'
import { isMonth } from './months'
import { COMMON } from './text/common'
import { useFloating } from './useFloating'
import { useDayOf } from './ZoneContext'
import s from './MonthField.module.scss'

/**
 * Chooses a month and year. It shows "Dec 2026" and gives "2026-12", the same value the typed field gave, so what a form sends does not change. `name` adds a hidden field for a plain form.
 * Keyboard: Enter or Space opens it on the chosen month; arrows, Home and End move between the months; Page Up and Page Down change the year; Escape closes it.
 */
export default function MonthField({ id, value, onChange, name, clear, invalid, describedBy }: { id: string; value: string; onChange: (month: string) => void; name?: string; clear?: boolean; invalid?: boolean; describedBy?: string }) {
  const lang = useLang(), t = useT(COMMON), chosen = isMonth(value) ? value : null, dayOf = useDayOf()
  /** where the picker opens: the chosen month, or the month of the apartment's own day */
  const start = () => { const m = chosen ?? dayOf(new Date().toISOString()); return { year: Number(m.slice(0, 4)), at: Number(m.slice(5, 7)) - 1 } }
  const [open, setOpen] = useState(false), [year, setYear] = useState(2000)
  const button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null)
  const months = () => [...(box.current?.querySelectorAll<HTMLElement>('[data-month]') ?? [])]
  const toggle = () => { if (!open) setYear(start().year); setOpen(!open) }
  const close = () => { setOpen(false); button.current?.focus() }
  useFloating(open, setOpen, button, box, () => { const all = months(); (all[start().at] ?? all[0])?.focus({ preventScroll: true }) })
  const key = (e: KeyboardEvent) => {
    const all = months(), at = all.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); setYear(year + (e.key === 'PageUp' ? -1 : 1)); return }
    const to = at < 0 ? undefined : { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + 3, ArrowUp: at - 3, Home: 0, End: 11 }[e.key]
    if (to === undefined) return
    e.preventDefault(); all[Math.max(0, Math.min(11, to))]?.focus()
  }
  return (
    <>
      <button ref={button} id={id} type="button" className={s.field} aria-haspopup="dialog" aria-expanded={open} aria-describedby={describedBy} data-invalid={invalid || undefined} data-month-field data-value={value} onClick={toggle}>
        <span className={chosen ? undefined : s.none}>{chosen ? monthText(chosen, lang) : t('chooseMonth')}</span><Icon name="calendar" size={18} />
      </button>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {open ? (
        <div ref={box} className={s.box} role="dialog" aria-label={t('chooseMonth')} data-menu onKeyDown={key}>
          <div className={s.year}>
            <button type="button" aria-label={t('previousYear')} onClick={() => setYear(year - 1)}><Icon name="chevronLeft" /></button>
            <strong aria-live="polite">{year}</strong>
            <button type="button" aria-label={t('nextYear')} onClick={() => setYear(year + 1)}><Icon name="chevronRight" /></button>
          </div>
          <div className={s.months}>
            {Array.from({ length: 12 }, (_, n) => { const m = `${year}-${String(n + 1).padStart(2, '0')}`; return (
              <button key={n} type="button" data-month={m} aria-label={`${monthName(n + 1, lang)} ${year}`} aria-pressed={m === chosen} onClick={() => { onChange(m); close() }}>{monthName(n + 1, lang, true)}</button>
            ) })}
          </div>
          {clear && chosen ? <button type="button" className={s.clear} onClick={() => { onChange(''); close() }}>{t('clear')}</button> : null}
        </div>
      ) : null}
    </>
  )
}

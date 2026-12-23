'use client'
import { useRef, useState, type KeyboardEvent } from 'react'
import Icon from './Icon'
import { useLang, useT } from './LangContext'
import { dayText, monthText } from './dates'
import { LOCALE } from './i18n'
import { COMMON } from './text/common'
import { useFloating } from './useFloating'
import s from './MonthField.module.scss'
import d from './DayField.module.scss'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (y: number, m: number, day: number) => `${y}-${pad(m + 1)}-${pad(day)}`
/** the weekday of a date, Monday 0 to Sunday 6, from the date itself (never the time zone of the browser) */
const weekday = (y: number, m: number, day: number) => (new Date(Date.UTC(y, m, day)).getUTCDay() + 6) % 7
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

/**
 * Chooses a day. It shows "23 Dec 2026" and gives "2026-12-23", the same value the typed date field gave, so what a form sends does not change. `name` adds a hidden field for a plain form;
 * `max` and `min` (YYYY-MM-DD) leave the days outside them unpressable. The month opens on the chosen day, or on `start` when none is chosen.
 * Keyboard: Enter or Space opens it; the arrows move a day or a week, Home and End go to the start and end of the week, Page Up and Page Down change the month; Escape closes it.
 */
export default function DayField({ id, value, onChange, name, start, min, max, invalid, describedBy }: { id: string; value: string; onChange: (day: string) => void; name?: string; start: string; min?: string; max?: string; invalid?: boolean; describedBy?: string }) {
  const lang = useLang(), t = useT(COMMON), chosen = ISO.test(value) ? value : null
  const from = () => { const v = chosen ?? (ISO.test(start) ? start : '2000-01-01'); return { y: Number(v.slice(0, 4)), m: Number(v.slice(5, 7)) - 1, day: Number(v.slice(8, 10)) } }
  const [open, setOpen] = useState(false), [at, setAt] = useState({ y: 2000, m: 0 }), [focusDay, setFocusDay] = useState(1)
  const button = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null)
  const out = (v: string) => (min !== undefined && v < min) || (max !== undefined && v > max)
  const focusOn = (day: number) => box.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus({ preventScroll: true })
  const toggle = () => { if (!open) { const f = from(); setAt({ y: f.y, m: f.m }); setFocusDay(f.day) } setOpen(!open) }
  const close = () => { setOpen(false); button.current?.focus() }
  useFloating(open, setOpen, button, box, () => focusOn(focusDay))
  /** moves to another month and keeps the day (the last day of a shorter month) */
  const shift = (n: number, day = focusDay) => { const y = at.y + Math.floor((at.m + n) / 12), m = (((at.m + n) % 12) + 12) % 12, k = Math.min(day, daysIn(y, m)); setAt({ y, m }); setFocusDay(k); requestAnimationFrame(() => focusOn(k)) }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); shift(e.key === 'PageUp' ? -1 : 1); return }
    const now = Number((document.activeElement as HTMLElement | null)?.dataset.day ?? 0)
    if (!now) return
    const wd = weekday(at.y, at.m, now), step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7, Home: -wd, End: 6 - wd }[e.key]
    if (step === undefined) return
    e.preventDefault()
    const to = now + step, last = daysIn(at.y, at.m)
    if (to < 1) { const py = at.m === 0 ? at.y - 1 : at.y, pm = (at.m + 11) % 12; shift(-1, daysIn(py, pm) + to) }
    else if (to > last) shift(1, to - last)
    else { setFocusDay(to); focusOn(to) }
  }
  // the names of the days, Monday first, in the reader's language (5 Jan 2026 was a Monday)
  const names = Array.from({ length: 7 }, (_, n) => new Date(Date.UTC(2026, 0, 5 + n)).toLocaleDateString(LOCALE[lang], { weekday: 'narrow', timeZone: 'UTC' }))
  const long = Array.from({ length: 7 }, (_, n) => new Date(Date.UTC(2026, 0, 5 + n)).toLocaleDateString(LOCALE[lang], { weekday: 'long', timeZone: 'UTC' }))
  const blanks = weekday(at.y, at.m, 1), count = daysIn(at.y, at.m)
  return (
    <>
      <button ref={button} id={id} type="button" className={s.field} aria-haspopup="dialog" aria-expanded={open} aria-describedby={describedBy} data-invalid={invalid || undefined} data-day-field data-value={value} onClick={toggle}>
        <span className={chosen ? undefined : s.none}>{chosen ? dayText(chosen, lang) : t('chooseDate')}</span><Icon name="calendar" size={18} />
      </button>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {open ? (
        <div ref={box} className={`${s.box} ${d.box}`} role="dialog" aria-label={t('chooseDate')} data-menu onKeyDown={key}>
          <div className={s.year}>
            <button type="button" aria-label={t('previousMonth')} onClick={() => shift(-1)}><Icon name="chevronLeft" /></button>
            <strong aria-live="polite">{monthText(iso(at.y, at.m, 1), lang, true)}</strong>
            <button type="button" aria-label={t('nextMonth')} onClick={() => shift(1)}><Icon name="chevronRight" /></button>
          </div>
          <div className={d.days} role="group" aria-label={monthText(iso(at.y, at.m, 1), lang, true)}>
            {names.map((n, i) => <abbr key={i} className={d.name} title={long[i]} aria-hidden="true">{n}</abbr>)}
            {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} aria-hidden="true" />)}
            {Array.from({ length: count }, (_, i) => { const day = i + 1, v = iso(at.y, at.m, day), off = out(v); return (
              <button key={day} type="button" data-day={day} tabIndex={day === focusDay ? 0 : -1} aria-label={`${long[weekday(at.y, at.m, day)]}, ${dayText(v, lang)}`} aria-pressed={v === chosen} aria-disabled={off || undefined} data-today={v === start || undefined}
                onClick={() => { if (off) return; onChange(v); close() }}>{day.toLocaleString(LOCALE[lang])}</button>
            ) })}
          </div>
        </div>
      ) : null}
    </>
  )
}

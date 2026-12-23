'use client'
import Link from 'next/link'
import Dropdown from './Dropdown'
import Icon from './Icon'
import { useLang, useT } from './LangContext'
import { monthName, monthText } from './dates'
import { monthChoices, shiftMonth } from './months'
import { COMMON } from './text/common'
import s from './Kit.module.scss'

/**
 * The month of a page: ‹ December 2026 ›. The arrows and the choices are links to the page's own address (`href` + the month). `known` are the months the page already has records of; without
 * them there is no list to choose from, only the arrows. `only`: no other month can be opened, so the arrows go to the month before and after in the list. All months are written "2026-12";
 * `suffix` is what the address adds to them.
 */
export default function MonthControl({ href, month, current, known, only, suffix = '' }: { href: string; month: string; current: string; known?: string[]; only?: boolean; suffix?: string }) {
  const lang = useLang(), t = useT(COMMON), name = monthText(month, lang, true)
  const choices = known ? monthChoices(known, month, current) : []
  const at = choices.indexOf(month), before = only ? choices[at + 1] : shiftMonth(month, -1), after = only ? choices[at - 1] : shiftMonth(month, 1)
  const step = (to: string | undefined, label: string, icon: 'chevronLeft' | 'chevronRight') => (to
    ? <Link className={s.step} href={href + to + suffix} aria-label={label}><Icon name={icon} /></Link>
    : <span className={s.step} role="link" aria-disabled="true" aria-label={label}><Icon name={icon} /></span>)
  return (
    <div className={s.month} role="group" aria-label={t('month')} data-month-control>
      {step(before, t('previousMonth'), 'chevronLeft')}
      {choices.length > 1 ? (
        <Dropdown className={s.monthName} name={name} active={month} aria-label={`${t('month')}: ${name}`} options={choices.map((m) => ({ id: m, label: monthName(Number(m.slice(5)), lang), group: m.slice(0, 4), href: href + m + suffix, badge: m === current ? t('currentMonth') : undefined }))}><span>{name}</span></Dropdown>
      ) : <strong className={s.monthName} aria-live="polite">{name}</strong>}
      {step(after, t('nextMonth'), 'chevronRight')}
    </div>
  )
}

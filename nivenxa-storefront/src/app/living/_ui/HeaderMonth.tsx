'use client'
import Dropdown from './Dropdown'
import { useLang, useT } from './LangContext'
import { monthText } from './dates'
import { monthRange } from './months'
import { COMMON } from './text/common'
import s from './Kit.module.scss'

/**
 * The month of a page, beside its title in the header (`month` of PageTop). A list of links to the page's own address (`href` + the month + `suffix`), newest first, with the chosen month marked. It offers every
 * month from a year before to a year after the month on screen and the current month, and every month in `known` (the months that have records), so any month can be reached. Months are written "2026-12".
 */
export default function HeaderMonth({ href, month, current, known = [], suffix = '' }: { href: string; month: string; current: string; known?: string[]; suffix?: string }) {
  const lang = useLang(), t = useT(COMMON), name = monthText(month, lang, true)
  return (
    <Dropdown className={s.monthName} name={name} active={month} prefetch={false} aria-label={`${t('month')}: ${name}`}
      options={monthRange(known, month, current).map((m) => ({ id: m, label: monthText(m, lang, true), href: href + m + suffix, badge: m === current ? t('currentMonth') : undefined }))}>
      <span className={s.long}>{name}</span><span className={s.short}>{monthText(month, lang)}</span>
    </Dropdown>
  )
}

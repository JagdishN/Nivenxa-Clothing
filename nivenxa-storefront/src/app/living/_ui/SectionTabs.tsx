'use client'
import { useRef, useState } from 'react'
import Link from 'next/link'
import Dropdown, { type Option } from './Dropdown'
import Icon, { type IconName } from './Icon'
import { useFit } from './useFit'
import s from './Choices.module.scss'

/**
 * The one row of tabs of a section: soft card tabs with an icon in one rounded track, links to its pages; the current one is a white card. The pages in `more`, and the tabs that do not fit, are under "More" at the end; it never
 * takes a second row. When the current page is there, its name stands in place of "More".
 */
export default function SectionTabs({ label, tabs, more, active, moreLabel }: { label: string; tabs: Option[]; more: Option[]; active: string | null; moreLabel: string }) {
  const line = useRef<HTMLDivElement>(null), ruler = useRef<HTMLSpanElement>(null)
  const [fitting, setFitting] = useState(tabs.length)
  const all = [...tabs, ...more], names = [...all.map((o) => o.label), moreLabel]
  /** the name on the last button when the first n tabs are shown; null when it is not needed */
  const last = (n: number) => { const rest = all.slice(n); return rest.length === 0 ? null : rest.find((o) => o.id === active)?.label ?? moreLabel }
  useFit(line, ruler, `${names.join('|')}#${active}`, (room, widths) => {
    const CHEVRON = 20, TRACK = 8   // the arrow of More and the gap before it; the track's padding on both sides
    let n = tabs.length
    for (; n > 0; n--) {
      const end = last(n)
      if (TRACK + widths.slice(0, n).reduce((a, b) => a + b, 0) + (end === null ? 0 : widths[names.indexOf(end)] + CHEVRON) <= room) break
    }
    setFitting(n)
  })
  const shown = Math.min(fitting, tabs.length), end = last(shown), current = end !== null && end !== moreLabel
  return (
    <nav className={s.tabs} aria-label={label} data-section-tabs>
      <div className={s.tabLine} ref={line}>
        <div className={s.track}>
        {tabs.slice(0, shown).map((o) => <Link key={o.id} href={o.href!} className={s.tab} aria-current={o.id === active ? 'page' : undefined}>{square(o.icon)}<span className={s.tabName}>{o.label}</span></Link>)}
        {end !== null ? (
          <Dropdown options={all.slice(shown)} active={active} className={s.tab} name={end} aria-label={current ? `${end}, ${moreLabel}` : undefined} aria-current={current ? 'page' : undefined}>
            {square('more')}<span className={s.tabName}>{end}</span>
          </Dropdown>
        ) : null}
        </div>
        <span className={s.ruler} aria-hidden="true"><span ref={ruler}>{names.map((x, i) => <span key={i} className={s.tab}>{square(all[i]?.icon ?? 'more')}<span data-text={x} /></span>)}</span></span>
      </div>
    </nav>
  )
}

/** the icon of a tab in its 26px square; hidden from screen readers, the name is the label */
const square = (name: IconName | undefined) => <span className={s.tabIcon} aria-hidden="true">{name ? <Icon name={name} size={16} /> : null}</span>

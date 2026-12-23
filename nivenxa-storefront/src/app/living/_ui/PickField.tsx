'use client'
import { useId } from 'react'
import Dropdown, { type Option } from './Dropdown'
import f from './MonthField.module.scss'
import s from './Kit.module.scss'

/**
 * A form field that picks one of a list, in the shared field look (44 px, the label above): the Living version of a browser select. With `name` it keeps a hidden field, so a plain
 * form sends the same name and value a select sent; with option addresses (`href`) a choice opens its address at once, as a filter that applies when changed.
 */
export default function PickField({ label, value, options, onPick, name, wide, narrow, className }: { label: string; value: string; options: Option[]; onPick?: (id: string) => void; name?: string; wide?: boolean; narrow?: boolean; /** a width of the page's own */ className?: string }) {
  const id = useId(), current = options.find((o) => o.id === value)
  return (
    <div className={[s.pick, wide ? s.pickWide : narrow ? s.pickNarrow : '', className ?? ''].filter(Boolean).join(' ')}>
      <span id={id} className={s.pickLabel}>{label}</span>
      <Dropdown options={options} active={value} onPick={onPick} className={f.field} name={current?.label ?? ''} aria-label={`${label}: ${current?.label ?? ''}`}>
        <span className={s.pickValue}>{current?.label ?? ''}</span>
      </Dropdown>
      {name ? <input type="hidden" name={name} value={value} /> : null}
    </div>
  )
}

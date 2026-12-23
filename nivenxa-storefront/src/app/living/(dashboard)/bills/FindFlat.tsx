'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Icon from '@/app/living/_ui/Icon'
import s from './FindFlat.module.scss'

/**
 * "Find a flat" on the right of the Bills row. It is a plain search form (month, show and q in the address, as before), so Enter works without scripts; with scripts the list follows as you type
 * (a short pause after the last key). The × inside the box clears it.
 */
export default function FindFlat({ month, show, q, label, placeholder, clear }: { month: string; show: string; q: string; label: string; placeholder: string; clear: string }) {
  const router = useRouter(), [value, setValue] = useState(q), timer = useRef<ReturnType<typeof setTimeout> | null>(null), input = useRef<HTMLInputElement>(null)
  const go = (v: string) => router.replace(`/living/bills?month=${month}&show=${show}${v.trim() ? `&q=${encodeURIComponent(v.trim())}` : ''}`, { scroll: false })
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  return (
    <form method="get" action="/living/bills" role="search" aria-label={label} className={s.find} onSubmit={(e) => { e.preventDefault(); if (timer.current) clearTimeout(timer.current); go(value) }}>
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="show" value={show} />
      <span className={s.icon} aria-hidden="true"><Icon name="search" size={18} /></span>
      <input ref={input} className={s.input} name="q" value={value} aria-label={label} placeholder={placeholder} inputMode="search" autoComplete="off" maxLength={20}
        onChange={(e) => { const v = e.target.value; setValue(v); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => go(v), 350) }} />
      {value ? <button type="button" className={s.clear} aria-label={clear} onClick={() => { setValue(''); if (timer.current) clearTimeout(timer.current); go(''); input.current?.focus() }}><Icon name="close" size={16} /></button> : null}
    </form>
  )
}

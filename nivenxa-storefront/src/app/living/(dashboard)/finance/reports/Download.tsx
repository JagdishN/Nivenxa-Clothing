'use client'
import Dropdown from '@/app/living/_ui/Dropdown'
import Icon from '@/app/living/_ui/Icon'
import SplitButton from '@/app/living/_ui/SplitButton'
import { buttonClass } from '@/app/living/_ui/Button'
import c from './Download.module.scss'

// The Download button of the Reports pages (owner design, Reports): the main part is the first format (Download Excel), the arrow holds the other formats the page already offered.
// On a phone it is one icon button with the same formats in its menu. Every choice is a plain download link to the export the page had before; nothing is fetched ahead.
export default function Download({ label, formats }: { label: string; formats: { id: string; label: string; href: string }[] }) {
  if (formats.length === 0) return null
  return (
    <>
      <span className={c.wide}><SplitButton kind="secondary" actions={formats.map((f) => ({ id: f.id, label: f.label, href: f.href, file: true }))} /></span>
      <span className={c.narrow}>
        <Dropdown className={`${buttonClass('secondary')} ${c.icon}`} name={label} aria-label={label} active={null} align="end" options={formats.map((f) => ({ id: f.id, label: f.label, href: f.href, file: true }))}>
          <Icon name="download" size={20} />
        </Dropdown>
      </span>
    </>
  )
}

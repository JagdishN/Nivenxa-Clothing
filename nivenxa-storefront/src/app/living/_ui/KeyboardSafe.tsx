'use client'
import { useEffect } from 'react'

const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="file"]):not([type="range"]), textarea, [contenteditable="true"]'

/**
 * On a phone or tablet the on-screen keyboard covers the lower part of the page. While it is open, the frame, side panels and dialogs are given the height that is really visible
 * (--nx-visible-height), the bottom bar and the fixed footer step aside (data-nx-keyboard), and the field being typed in, with its button when both fit, is brought into view.
 */
export default function KeyboardSafe() {
  useEffect(() => {
    const vv = window.visualViewport, root = document.documentElement
    if (!vv || !window.matchMedia('(any-pointer: coarse)').matches) return
    let width = window.innerWidth, full = window.innerHeight, frame = 0
    const reveal = (field: HTMLElement) => {
      const button = [...(field.closest('form, [role="dialog"], dialog')?.querySelectorAll<HTMLElement>('button[type="submit"], button:not([type])') ?? [])]
        .find((b) => b.getClientRects().length > 0 && field.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      field.scrollIntoView({ block: 'center' })
      if (button && button.getBoundingClientRect().bottom - field.getBoundingClientRect().top < vv.height * 0.7) { button.scrollIntoView({ block: 'nearest' }); field.scrollIntoView({ block: 'nearest' }) }
    }
    const clear = () => { root.removeAttribute('data-nx-keyboard'); root.style.removeProperty('--nx-visible-height'); root.style.removeProperty('--nx-visible-top') }
    const run = () => {
      if (window.innerWidth !== width) { width = window.innerWidth; full = window.innerHeight }   // turned round
      full = Math.max(full, window.innerHeight)
      const at = document.activeElement, field = at instanceof HTMLElement && at.matches(TYPING) ? at : null
      if (!field || vv.scale > 1.05 || full - vv.height <= 120) { clear(); return }
      root.setAttribute('data-nx-keyboard', '')
      root.style.setProperty('--nx-visible-height', `${Math.round(vv.height)}px`)
      root.style.setProperty('--nx-visible-top', `${Math.round(vv.offsetTop)}px`)
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => reveal(field))
    }
    vv.addEventListener('resize', run); document.addEventListener('focusin', run); document.addEventListener('focusout', run)
    return () => { cancelAnimationFrame(frame); vv.removeEventListener('resize', run); document.removeEventListener('focusin', run); document.removeEventListener('focusout', run); clear() }
  }, [])
  return null
}

import { useEffect, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent, SyntheticEvent } from 'react'

/**
 * CR-06: shared rules for every Living confirmation, so that a keyboard or a quick double press can never publish, approve, post, reverse or remove anything by
 * accident.
 *
 * Modal dialogs (native <dialog> opened with showModal): the page behind is inert; Escape closes; focus returns to the button that opened it; `containTab` keeps Tab inside.
 * `openModal` adds the one thing the browser leaves to chance: where focus starts. It goes to the element marked `data-initial-focus` (the safe choice: Cancel in a
 * pure confirmation, the first field in a form), never to the button that carries out the action. `holdWhileBusy` keeps Escape from closing a dialog while its
 * request is still running, so the person sees the outcome.
 *
 * Two-step confirmations inside a form (`useConfirmFocus`): the first press shows what will happen and moves focus to that text; the second step must be a separate,
 * deliberate press of the Confirm button. While confirming, that button is type="button" and the form ignores submission, so Enter in a field never confirms; and the second click of a double click is ignored (`event.detail > 1`). A keyboard press
 * of the button reports detail 0, so a keyboard user confirms by Tab and Enter (or Space) on the button itself.
 */
export function openModal(d: HTMLDialogElement | null): void {
  if (!d || d.open) return
  containTab(d)
  d.showModal()
  d.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
}

// A native modal dialog makes the page inert, but Chrome still lets Tab move from the dialog's last control to the browser's own toolbar (measured, CR-06 browser test).
// So Tab and Shift+Tab wrap at the dialog's first and last control. A dialog nested inside another (a confirmation inside a side panel) handles its own Tab; the outer one
// ignores keys that come from inside an inner dialog.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
const contained = new WeakSet<HTMLDialogElement>()
export function containTab(d: HTMLDialogElement): void {
  if (contained.has(d)) return
  contained.add(d)
  d.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || (e.target as Element | null)?.closest('dialog') !== d) return
    const items = [...d.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.closest('dialog') === d && el.getClientRects().length > 0)
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0], last = items[items.length - 1], at = document.activeElement
    if (e.shiftKey && (at === first || !items.includes(at as HTMLElement) && !d.contains(at))) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  })
}

/** onCancel handler for a <dialog>: Escape does nothing while `busy`. */
export const holdWhileBusy = (busy: boolean) => (e: SyntheticEvent<HTMLDialogElement>) => { if (busy) e.preventDefault() }

/** True when a click on a confirming button is deliberate: not the second (or later) click of a multiple click. */
export const isDeliberate = (e: ReactMouseEvent) => e.detail <= 1

/** Ref for the box that explains a two-step confirmation: focus moves to it when `confirming` turns true, so the effect is read first and a held or repeated
 *  Enter in a field (or on the first button) lands on text, not on Confirm. The box needs tabIndex={-1}. */
export function useConfirmFocus(confirming: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (confirming) ref.current?.focus() }, [confirming])
  return ref
}

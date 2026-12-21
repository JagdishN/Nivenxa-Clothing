import type { ButtonHTMLAttributes, ReactNode } from 'react'
import Link from 'next/link'
import s from './Button.module.scss'

/**
 * The buttons of Living (docs/living-ui-rules.md, Buttons): primary (Peacock, at most one per view), secondary (white with a border), text, and danger (Deep Jamun outline, solid in the
 * confirmation). All are 40 px high, 44 px on touch. Server- and client-safe.
 */
export type ButtonKind = 'primary' | 'secondary' | 'text' | 'danger'
export const buttonClass = (kind: ButtonKind = 'secondary') => `${s.button} ${s[kind]}`
export default function Button({ kind = 'secondary', type = 'button', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind }) {
  return <button type={type} className={className ? `${buttonClass(kind)} ${className}` : buttonClass(kind)} {...rest} />
}
/** A link to another page that is an action of this one (Open, Export). `file`: an address that answers with a file, which must not be fetched ahead. */
export function ButtonLink({ kind = 'secondary', href, file, children, ...rest }: { kind?: ButtonKind; href: string; file?: boolean; children: ReactNode; 'aria-label'?: string; 'aria-describedby'?: string }) {
  return file ? <a className={buttonClass(kind)} href={href} download {...rest}>{children}</a> : <Link className={buttonClass(kind)} href={href} {...rest}>{children}</Link>
}
/** Buttons side by side, 8 px apart. `end`: at the end of the line. */
export function Buttons({ children, end }: { children: ReactNode; end?: boolean }) {
  return <div className={end ? `${s.row} ${s.end}` : s.row}>{children}</div>
}

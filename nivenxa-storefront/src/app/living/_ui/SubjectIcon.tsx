import Icon, { type IconName } from './Icon'
import s from './SubjectIcon.module.scss'

/** The subjects that have a colour of their own (docs/living-ui-rules.md, Subject icons); any other subject is `other`. */
export type Subject = 'billing' | 'money' | 'approval' | 'water' | 'attention' | 'payment' | 'other'
/** The icon of a subject: a line icon in a rounded square of 32 px with a light background or, `solid`, the white icon in a 40 px square of its colour that starts the heading of a main card. The colours are for icons only, never for amounts, cards or status. Decorative: the subject is always written beside it. */
export default function SubjectIcon({ subject, name, solid }: { subject: Subject; name: IconName; solid?: boolean }) {
  return <span className={`${s.icon} ${s[subject]}${solid ? ` ${s.solid}` : ''}`} aria-hidden="true"><Icon name={name} size={solid ? 24 : 18} /></span>
}

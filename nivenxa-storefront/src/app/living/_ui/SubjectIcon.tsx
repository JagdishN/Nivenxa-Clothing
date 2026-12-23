import Icon, { type IconName } from './Icon'
import s from './SubjectIcon.module.scss'

/** The subjects that have a colour of their own (docs/living-ui-rules.md, Subject icons); any other subject is `other`. */
export type Subject = 'billing' | 'money' | 'approval' | 'water' | 'attention' | 'payment' | 'other'
/** The chip of a figure card (Reports, owner review 10c): an amount held (green) or owed (red), in the money colours of the amount beside it. */
export type MoneySubject = 'have' | 'due'
/** The icon of a subject: a line icon in a rounded square of 32 px with a light background or, `head`, a 40 px square that starts the heading of a main card, or `white`, on a row that is a tile itself. The colours are for icons only, never for amounts, cards or status. Decorative: the subject is always written beside it. */
export default function SubjectIcon({ subject, name, head, white }: { subject: Subject | MoneySubject; name: IconName; head?: boolean; white?: boolean }) {
  return <span className={`${s.icon} ${s[subject]}${head ? ` ${s.head}` : white ? ` ${s.white}` : ''}`} aria-hidden="true"><Icon name={name} size={head ? 22 : 18} /></span>
}

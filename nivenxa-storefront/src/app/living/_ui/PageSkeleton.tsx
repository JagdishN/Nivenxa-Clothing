import Kit from './Kit'
import ui from './ui.module.scss'
import s from './PageSkeleton.module.scss'

// The loading picture of a Living page with the shared parts (owner, 23 Dec): grey blocks from the shared skeleton (ui .skeleton, the one LoadingState uses), laid out like the page
// that is coming, so nothing jumps when it arrives: the row below the section tabs (a view switch, filter fields or a line, and the main button), the figure cards, and a card with
// line tabs and table rows. The words for screen readers arrive from the caller, translated.
export interface SkeletonShape {
  /** the row below the section tabs: a view switch, filter fields, a short line, or nothing; `action`: the main button on its right */
  top?: 'switch' | 'filters' | 'line' | 'none'; action?: boolean
  /** figure cards in one row (two per row on a phone) */
  figures?: 0 | 3 | 4
  /** cards of short lines side by side (Flat accounts' summary, Approvals' two lists) */
  lists?: 0 | 2 | 3
  /** line tabs at the top of the table card */
  tabs?: boolean
  /** table rows in the card; 0 leaves the card out */
  rows?: number
}
const Block = ({ className }: { className: string }) => <div className={`${ui.skeleton} ${className}`} />

export default function PageSkeleton({ label, top = 'none', action = true, figures = 0, lists = 0, tabs = false, rows = 6 }: SkeletonShape & { label: string }) {
  return (
    <Kit>
      <div role="status" aria-live="polite" aria-busy="true">
        <span className={ui.sr}>{label}</span>
        <div aria-hidden="true" className={s.stack}>
          {top !== 'none' || action ? <div className={s.top}>
            {top === 'switch' ? <Block className={s.switch} /> : top === 'filters' ? <div className={s.fields}><div className={s.field}><Block className={s.label} /><Block className={s.input} /></div><div className={s.field}><Block className={s.label} /><Block className={s.input} /></div></div> : top === 'line' ? <Block className={s.line} /> : <span />}
            {action ? <Block className={s.button} /> : null}
          </div> : null}
          {figures ? <div className={figures === 3 ? `${s.figures} ${s.three}` : s.figures}>{Array.from({ length: figures }, (_, i) => <div key={i} className={s.card}><div className={s.figHead}><Block className={s.icon} /><Block className={s.figLabel} /></div><Block className={s.amount} /></div>)}</div> : null}
          {lists ? <div className={lists === 3 ? `${s.lists} ${s.three}` : s.lists}>{Array.from({ length: lists }, (_, i) => <div key={i} className={s.card}><div className={s.figHead}><Block className={s.icon} /><Block className={s.figLabel} /></div>{[0, 1, 2, 3].map((k) => <Block key={k} className={s.row} />)}</div>)}</div> : null}
          {rows ? <div className={s.card}>
            {tabs ? <div className={s.tabs}>{[0, 1, 2].map((k) => <Block key={k} className={s.tab} />)}</div> : null}
            <Block className={s.head} />
            {Array.from({ length: rows }, (_, k) => <Block key={k} className={s.row} />)}
          </div> : null}
        </div>
      </div>
    </Kit>
  )
}

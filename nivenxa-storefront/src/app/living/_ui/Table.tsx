import type { ReactNode } from 'react'
import TableRow from './TableRow'
import ui from './ui.module.scss'
import s from './Table.module.scss'

/** `part` says what a phone shows before the row is opened: the name or flat (the first column unless given), the amount and the status. `total` is the column's figure in the last row. */
export interface Column<R> { key: string; label: string; numeric?: boolean; part?: 'name' | 'amount' | 'status'; total?: ReactNode; render: (row: R) => ReactNode }
/**
 * The table of Living (docs/living-ui-rules.md, Tables). Laptop: the full table. Tablet: it scrolls sideways inside its own box and the first column stays. Phone: each row is a card with the
 * name, amount and status; a press on it shows every other column. `fields`: a table that is filled in, whose cards are always open. Every column and action is there on every device.
 */
export default function Table<R>({ caption, columns, rows, rowKey, empty, fields, totalLabel, plain }: { caption: string; columns: Column<R>[]; rows: R[]; rowKey: (row: R, n: number) => string; empty?: ReactNode; fields?: boolean; totalLabel?: string; /** inside a card: no frame of its own */ plain?: boolean }) {
  if (rows.length === 0 && empty && !totalLabel) return <>{empty}</>
  const parts = columns.map((c, n) => c.part ?? (n === 0 && !columns.some((x) => x.part === 'name') ? 'name' : null))
  const cls = (n: number) => [parts[n] ? s[parts[n]] : s.other, columns[n].numeric ? s.num : ''].join(' ').trim()
  const more = !fields && parts.some((p) => p === null)
  const table = (
    <div className={plain ? `${s.box} ${s.plain}` : s.box} tabIndex={0} role="region" aria-label={caption}>
      <table className={s.table} role="table" data-fields={fields || undefined}>
        <caption className={ui.sr}>{caption}</caption>
        <thead role="rowgroup"><tr role="row">{columns.map((c, n) => <th key={c.key} role="columnheader" scope="col" className={cls(n)}>{c.label}</th>)}{more ? <th className={s.toggle} aria-hidden="true" /> : null}</tr></thead>
        <tbody role="rowgroup">{rows.map((r, i) => (
          <TableRow key={rowKey(r, i)} more={more}>{columns.map((c, n) => <td key={c.key} role="cell" data-label={c.label} className={cls(n)}>{c.render(r)}</td>)}</TableRow>
        ))}</tbody>
        {totalLabel ? <tfoot role="rowgroup"><tr role="row" data-open>{columns.map((c, n) => <td key={c.key} role="cell" data-label={c.label} className={cls(n)}>{parts[n] === 'name' ? totalLabel : c.total}</td>)}{more ? <td className={s.toggle} aria-hidden="true" /> : null}</tr></tfoot> : null}
      </table>
    </div>
  )
  return rows.length === 0 && empty ? <div className={s.withTotal}>{empty}{table}</div> : table
}

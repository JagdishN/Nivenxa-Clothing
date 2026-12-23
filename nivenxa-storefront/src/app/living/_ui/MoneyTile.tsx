import type { ReactNode } from 'react'
import { moneyLook, type MoneyKind } from './money'
import { Money } from './ui'
import s from './MoneyTile.module.scss'

/** The shared amount tile: a label and an amount in the colours of what the amount is. It only formats the server's figure. Use it inside MoneyTiles. */
export default function MoneyTile({ kind, label, value, small, count }: { kind: MoneyKind; label: string; value: unknown; /** one of three beside each other; a full-width row on a phone */ small?: boolean; /** a number of things, not an amount */ count?: boolean }) {
  const look = moneyLook(kind, value)
  return <div className={`${s.tile} ${s[look]}${small ? ` ${s.small}` : ''}`} data-money={look}><dt>{label}</dt><dd>{count ? <span className={s.count}>{Number(value ?? 0).toLocaleString('en-IN')}</span> : <Money value={value} />}</dd></div>
}
export function MoneyTiles({ children }: { children: ReactNode }) { return <dl className={s.tiles}>{children}</dl> }

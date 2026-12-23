// RV-06: the meter readings a person has typed but not yet saved or entered, kept in their own browser until they are. Pure: no network, no React; the storage is passed in.
// Rules: a value is never dropped without saying so; it is never put over something newer (a reading entered meanwhile, or a shared draft changed meanwhile) unless the person chooses to; and nothing here is sent anywhere.
import { emptyRow, isPending, rowKey, toApiRows, type ReadingRow } from './readingText'

/** One value kept in the browser. `expected`: the saved reading it was typed over. `under`: the closing of the shared-draft row it was typed over (null = there was none, '?' = the shared draft could not be read). */
export interface KeptRow { serial: string; flat_no: string; closing: string; opening: string; date: string; estimated: boolean; note: string; expected: string | null; under: string | null; item?: string; reviewed?: boolean }
export interface Kept { v: 3; date: string; rows: Record<string, KeptRow> }
export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** One entry per person, apartment and month. Values kept under the earlier key (without the person) are not used: nobody can tell whose they are. */
export const keptKey = (userId: string, apartmentId: string, month: string) => `nx-bulk-readings:${userId}:${apartmentId}:${month.slice(0, 7)}`

/** What a row would save, so that "unsaved" means "different from what a reload would show". */
const meaning = (r: ReadingRow, date: string) => { if (!isPending(r)) return JSON.stringify([r.closing.trim(), r.estimated, r.note.trim(), r.date, r.item ?? '']); const a = { ...toApiRows([r], date)[0] } as Record<string, unknown>; delete a.expected; delete a.serial; delete a.flat_no; return JSON.stringify(a) }
const isEmpty = (r: ReadingRow) => r.closing.trim() === '' && !r.estimated && r.note.trim() === '' && r.date === '' && !r.item

/** The rows that differ from `base` (saved readings with the shared draft on top). `shared` = the closing of every shared-draft row by meter, or null when the shared draft could not be read. */
export function unsavedRows(rows: ReadingRow[], base: ReadonlyMap<string, ReadingRow>, shared: ReadonlyMap<string, string> | null, date: string): Record<string, KeptRow> {
  const out: Record<string, KeptRow> = {}
  for (const r of rows) {
    const k = rowKey(r), b = base.get(k); if (b ? meaning(r, date) === meaning(b, date) : isEmpty(r)) continue
    out[k] = { serial: r.serial, flat_no: r.flat_no, closing: r.closing, opening: r.opening, date: r.date, estimated: r.estimated, note: r.note, expected: r.expected ?? null, under: shared ? (shared.get(k) ?? null) : '?', ...(r.item ? { item: r.item } : {}), ...(r.reviewed ? { reviewed: true } : {}) }
  }
  return out
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')
const orNull = (v: unknown) => (typeof v === 'string' ? v : null)
/** Reads what is kept; anything that is not in the expected form is ignored (and left where it is). Throws when the browser refuses its storage. */
export function readKept(store: KeyValue, key: string): Kept | null {
  const raw = store.getItem(key); if (!raw) return null
  let p: unknown; try { p = JSON.parse(raw) } catch { return null }
  if (typeof p !== 'object' || p === null || (p as Kept).v !== 3 || typeof (p as Kept).rows !== 'object' || (p as Kept).rows === null) return null
  const rows: Record<string, KeptRow> = {}
  for (const [k, x] of Object.entries((p as Kept).rows)) { if (typeof x !== 'object' || x === null) continue
    rows[k] = { serial: text(x.serial), flat_no: text(x.flat_no), closing: text(x.closing), opening: text(x.opening), date: text(x.date), estimated: x.estimated === true, note: text(x.note), expected: orNull(x.expected), under: orNull(x.under), ...(typeof x.item === 'string' ? { item: x.item } : {}), ...(x.reviewed === true ? { reviewed: true } : {}) } }
  return { v: 3, date: text((p as Kept).date), rows }
}
/** Writes this page's rows and removes the ones that are no longer unsaved (`gone`). Everything else is left: another tab, or a value the person still has to decide on. */
export function writeKept(store: KeyValue, key: string, mine: Record<string, KeptRow>, gone: Iterable<string>, date: string): void {
  const rows = { ...(readKept(store, key)?.rows ?? {}) }; for (const k of gone) if (!(k in mine)) delete rows[k]
  Object.assign(rows, mine)
  if (Object.keys(rows).length) store.setItem(key, JSON.stringify({ v: 3, date, rows } satisfies Kept)); else store.removeItem(key)
}

export interface Conflict { key: string; kind: 'saved' | 'draft'; mine: KeptRow; current: string }
/** Compares what was kept with what the page shows now: `apply` can go back by itself, `conflicts` must be decided by the person, `done` is already what the database holds. */
export function compareKept(kept: Record<string, KeptRow>, base: ReadonlyMap<string, ReadingRow>, shared: ReadonlyMap<string, string> | null): { apply: [string, KeptRow][]; conflicts: Conflict[]; done: string[] } {
  const apply: [string, KeptRow][] = [], conflicts: Conflict[] = [], done: string[] = []
  for (const [k, m] of Object.entries(kept)) {
    const b = base.get(k), saved = b?.expected ?? '', typed = m.closing.trim()
    if ((m.expected ?? '') !== saved) { if (typed === saved.trim()) done.push(k); else conflicts.push({ key: k, kind: 'saved', mine: m, current: b?.closing ?? saved }); continue }
    const now = shared?.get(k)
    if (now !== undefined && now !== m.under && now.trim() !== typed) { conflicts.push({ key: k, kind: 'draft', mine: m, current: now }); continue }
    apply.push([k, m])
  }
  return { apply, conflicts, done }
}
/** Puts a kept value into the grid, over the reading that is saved NOW. A row for a meter that is not in the grid is added again (the check names the problem). */
export function putBack(rows: ReadingRow[], kept: KeptRow): ReadingRow[] {
  const k = rowKey(kept), over = { closing: kept.closing, date: kept.date, estimated: kept.estimated, note: kept.note, opening: kept.opening, item: kept.item, reviewed: kept.reviewed }
  return rows.some((r) => rowKey(r) === k) ? rows.map((r) => (rowKey(r) === k ? { ...r, ...over } : r)) : [...rows, { ...emptyRow(), serial: kept.serial, flat_no: kept.flat_no, ...over }]
}
/** After a batch was entered: a row that is still what was sent is now the saved reading; a row typed over while the batch was on its way keeps the new value, over the reading that was entered. */
export function afterEntered(rows: ReadingRow[], sentRows: ReadingRow[], date: string): ReadingRow[] {
  const sent = new Map(sentRows.filter(isPending).map((r) => [rowKey(r), r]))
  return rows.map((r) => { const x = sent.get(rowKey(r)); if (!x) return r
    const same = meaning(r, date) === meaning(x, date); return same ? { ...r, expected: x.closing.trim(), closing: x.closing.trim(), item: undefined, reviewed: undefined } : { ...r, expected: x.closing.trim(), ...(r.item === x.item ? { item: undefined, reviewed: undefined } : {}) } })
}

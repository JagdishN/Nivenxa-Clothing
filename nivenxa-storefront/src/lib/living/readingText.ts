// Turns pasted spreadsheet text (tab or comma separated, with or without a header row) or a parsed sheet into meter-reading rows. Pure: no network, no database. The database still validates every row.
export interface ReadingRow { serial: string; flat_no: string; closing: string; opening: string; date: string; estimated: boolean; note: string; /** the closing reading the grid was loaded with ('' = none yet); sent so a reading changed meanwhile by someone else is refused */ expected?: string; /** the extracted photograph item this value came from (evidence), and whether the user checked it against the photograph */ item?: string; reviewed?: boolean }
export const emptyRow = (): ReadingRow => ({ serial: '', flat_no: '', closing: '', opening: '', date: '', estimated: false, note: '' })
type HeaderKey = Exclude<keyof ReadingRow, 'expected' | 'item' | 'reviewed'>
const HEADERS: Record<HeaderKey, string[]> = {
  serial: ['serial', 'serial no', 'serial number', 'meter', 'meter no', 'meter number', 'meter serial'],
  flat_no: ['flat', 'flat no', 'flat number', 'unit', 'flat/meter'],
  closing: ['closing', 'closing reading', 'current', 'current reading', 'reading', 'present reading', 'new reading'],
  opening: ['opening', 'opening reading', 'previous', 'previous reading', 'last reading'],
  date: ['date', 'reading date', 'read on'],
  estimated: ['estimated', 'estimate', 'is estimate'],
  note: ['note', 'notes', 'remarks', 'reason'],
}
const norm = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, ' ')
/** Split delimited text into cells. Handles quoted cells (with doubled quotes and embedded delimiters/newlines). The delimiter is a tab if the text has one, otherwise a comma. */
export function parseDelimited(text: string): string[][] {
  const t = text.replace(/\r\n?/g, '\n'); const d = t.includes('\t') ? '\t' : ','
  const out: string[][] = []; let row: string[] = [], cell = '', q = false
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c }
    else if (c === '"' && cell === '') q = true
    else if (c === d) { row.push(cell); cell = '' }
    else if (c === '\n') { row.push(cell); out.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); out.push(row) }
  return out.filter((r) => r.some((x) => x.trim() !== ''))
}
const truthy = (s: string) => ['true', 'yes', 'y', '1', 'estimate', 'estimated'].includes(norm(s))
/** Map table cells to reading rows. With a recognisable header row the columns follow it; without one the columns are taken as: flat or serial, closing reading[, date]. Returns what could not be understood instead of guessing. */
export function rowsFromTable(table: string[][], limit = 500): { rows: ReadingRow[]; problems: string[] } {
  const problems: string[] = []; if (table.length === 0) return { rows: [], problems: ['The sheet is empty.'] }
  const idx: Partial<Record<HeaderKey, number>> = {}
  table[0].forEach((h, i) => { for (const k of Object.keys(HEADERS) as HeaderKey[]) if (idx[k] === undefined && HEADERS[k].includes(norm(h))) idx[k] = i })
  const hasHeader = idx.closing !== undefined && (idx.serial !== undefined || idx.flat_no !== undefined)
  const body = hasHeader ? table.slice(1) : table
  if (!hasHeader) { idx.flat_no = 0; idx.closing = 1; if (table[0].length > 2) idx.date = 2 }
  if (body.length > limit) problems.push(`Only the first ${limit} rows were read.`)
  const rows = body.slice(0, limit).map((c): ReadingRow => {
    const g = (k: HeaderKey) => (idx[k] === undefined ? '' : (c[idx[k]!] ?? '').trim())
    return { serial: g('serial'), flat_no: g('flat_no'), closing: g('closing').replace(/,/g, ''), opening: g('opening').replace(/,/g, ''), date: g('date'), estimated: truthy(g('estimated')), note: g('note') }
  })
  return { rows, problems }
}
export const rowKey = (r: Pick<ReadingRow, 'serial' | 'flat_no'>) => (r.serial.trim() ? 's:' + r.serial.trim().toLowerCase() : 'f:' + r.flat_no.trim().toLowerCase())
/** A row belongs to the batch when it has a closing reading that is not simply the reading the grid was loaded with: readings already entered and left alone are not sent again. */
export const isPending = (r: ReadingRow) => r.closing.trim() !== '' && (r.expected === undefined || r.closing.trim() !== r.expected.trim())
/** The body the database validates: empty and unchanged cells are left out. */
export function toApiRows(rows: ReadingRow[], defaultDate: string) {
  return rows.filter(isPending).map((r) => ({
    ...(r.serial.trim() ? { serial: r.serial.trim() } : r.flat_no.trim() ? { flat_no: r.flat_no.trim() } : {}),
    closing: r.closing.trim(), date: (r.date.trim() || defaultDate),
    ...(r.opening.trim() ? { opening: r.opening.trim() } : {}), ...(r.estimated ? { estimated: true } : {}), ...(r.note.trim() ? { note: r.note.trim() } : {}), ...(r.expected !== undefined ? { expected: r.expected } : {}), ...(r.item ? { item: r.item } : {}), ...(r.item && r.reviewed ? { reviewed: true } : {}),
  }))
}

/** The inverse of toApiRows, for rows kept in a shared draft: what was saved is put back into the grid's own row shape. */
export function fromApiRows(api: Record<string, unknown>[]): ReadingRow[] {
  const t = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
  return api.map((a) => ({ serial: t(a.serial), flat_no: t(a.flat_no), closing: t(a.closing), opening: t(a.opening), date: t(a.date), estimated: a.estimated === true, note: t(a.note), expected: a.expected === undefined ? undefined : t(a.expected), ...(typeof a.item === 'string' ? { item: a.item } : {}), ...(a.reviewed === true ? { reviewed: true } : {}) }))
}

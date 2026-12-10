import ExcelJS from 'exceljs'
import { parseDelimited } from '../readingText'
import { tableToImportRows, type ImportKind, type ParsedTable } from '../tableImport'

export const MAX_TABLE_BYTES = 4 * 1024 * 1024
type Result = { ok: true; value: ParsedTable } | { ok: false; message: string }
const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') { if ('result' in v && v.result !== undefined) return cellText(v.result as ExcelJS.CellValue); if ('text' in v) return String(v.text); if ('richText' in v) return v.richText.map((x) => x.text).join(''); return '' }
  return String(v)
}
/** Reads a .csv, .tsv or .xlsx file into import rows. Nothing is stored: the rows go to the staging function, which validates every row again and keeps them for review. */
export async function parseImportSheet(kind: ImportKind, name: string, bytes: Uint8Array): Promise<Result> {
  if (bytes.byteLength === 0) return { ok: false, message: 'The file is empty.' }
  if (bytes.byteLength > MAX_TABLE_BYTES) return { ok: false, message: 'The file is larger than 4 MB.' }
  const lower = name.toLowerCase()
  try {
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) return { ok: true, value: tableToImportRows(kind, parseDelimited(new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, ''))) }
    if (lower.endsWith('.xlsx')) {
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { ok: false, message: 'That file is not a valid .xlsx workbook.' }
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
      const ws = wb.worksheets[0]; if (!ws) return { ok: false, message: 'The workbook has no sheet.' }
      const table: string[][] = []; ws.eachRow({ includeEmpty: false }, (row) => { const cells: string[] = []; for (let c = 1; c <= Math.min(row.cellCount, 15); c++) cells.push(cellText(row.getCell(c).value)); table.push(cells) })
      return { ok: true, value: tableToImportRows(kind, table.filter((r) => r.some((x) => x.trim() !== ''))) }
    }
  } catch { return { ok: false, message: 'The file could not be read. Save it as .xlsx or .csv and try again.' } }
  return { ok: false, message: 'Upload a .xlsx or .csv file.' }
}

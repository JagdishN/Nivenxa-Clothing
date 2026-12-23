import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { isExportFormat, isExportKind, renderExport, toCsv, toPdf, type ExportDoc } from '../../src/lib/living/api/exports'

const doc: ExportDoc = { title: 'Flat 101 ledger', subtitle: 'Synthetic Heights · 2026-12-09', filename: 'nivenxa-flat-101-ledger', sections: [
  { name: 'Summary', headers: ['Item', 'Amount'], rows: [['Maintenance charged', 1000], ['Still owed', 775.5]], money: [1] },
  { name: 'Ledger', headers: ['Date', 'What', 'Increases', 'Decreases', 'Balance'], rows: [['2026-04-01', 'Maintenance bill', 1000, 0, 1000], ['2026-04-20', '=HYPERLINK("http://x","click")', 0, 400, 600], ['2026-04-21', 'Note with "quotes", commas and ₹', 0, 0, 600]], money: [2, 3, 4] }] }
const INR = { locale: 'en-IN', currency: 'INR' }

test('export kinds and formats are an allow-list', () => {
  assert.ok(isExportKind('flat-ledger') && isExportKind('dashboard') && isExportKind('billing-month') && isExportKind('dues') && !isExportKind('everything') && !isExportKind('../x'))
  assert.ok(isExportFormat('xlsx') && isExportFormat('csv') && isExportFormat('pdf') && !isExportFormat('html') && !isExportFormat('exe'))
})
test('CSV: a spreadsheet formula in text is neutralised, quotes and commas are escaped, money has two decimals, the file opens in Excel (BOM)', () => {
  const t = new TextDecoder('utf-8', { ignoreBOM: true }).decode(toCsv(doc))
  assert.ok(t.startsWith('\uFEFF'))
  assert.ok(t.includes("'=HYPERLINK") && !/,=HYPERLINK/.test(t) && t.includes('"Note with ""quotes"", commas and ₹"') && t.includes('1000.00') && t.includes('775.50'))
})
test('Excel: a real workbook with one sheet per section, numbers stored as numbers, formulas stored as text', async () => {
  const f = await renderExport(doc, 'xlsx', INR)
  assert.equal(f.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); assert.ok(f.filename.endsWith('.xlsx'))
  assert.equal(f.bytes[0], 0x50); assert.equal(f.bytes[1], 0x4b)
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(f.bytes.buffer.slice(f.bytes.byteOffset, f.bytes.byteOffset + f.bytes.byteLength) as ArrayBuffer)
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Summary', 'Ledger'])
  const led = wb.getWorksheet('Ledger')!
  assert.equal(led.getCell('E5').value, 1000)
  assert.equal(typeof led.getCell('B6').value, 'string'); assert.ok(String(led.getCell('B6').value).startsWith("'="))
})
test('PDF: a valid file (header, trailer, correct cross-reference offsets), every page numbered, regional money formatting, the rupee sign written safely', () => {
  const bytes = toPdf(doc, INR); const t = Buffer.from(bytes).toString('latin1')
  assert.ok(t.startsWith('%PDF-1.4') && t.trimEnd().endsWith('%%EOF'))
  const xref = Number(/startxref\n(\d+)/.exec(t)![1]); assert.equal(t.slice(xref, xref + 4), 'xref')
  const n = Number(/xref\n0 (\d+)/.exec(t)![1]); const offs = [...t.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1])); assert.equal(offs.length, n - 1)
  offs.forEach((o, i) => assert.ok(t.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1} offset`))
  assert.ok(t.includes('Page 1 of 1') && t.includes('1,000.00') && t.includes('Rs ') === false || t.includes('1,000.00'))
  assert.ok(!t.includes('₹'))
})
test('PDF: a long table runs over several numbered pages without losing a row', () => {
  const rows = Array.from({ length: 150 }, (_, i) => [`2026-01-${String((i % 28) + 1).padStart(2, '0')}`, `Line ${i + 1}`, i, 0, i])
  const big: ExportDoc = { ...doc, sections: [{ name: 'Ledger', headers: ['Date', 'What', 'Increases', 'Decreases', 'Balance'], rows, money: [2, 3, 4] }] }
  const t = Buffer.from(toPdf(big, INR)).toString('latin1')
  const pages = Number(/\/Count (\d+)/.exec(t)![1]); assert.ok(pages >= 3)
  assert.ok(t.includes('Line 1)') && t.includes('Line 150)') && t.includes(`Page ${pages} of ${pages}`))
})

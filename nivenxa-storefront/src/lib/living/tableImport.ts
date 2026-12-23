// Pure helpers that turn a spreadsheet or CSV table into the rows the import functions validate (flats, residents, bank statements). Nothing here decides anything financial: the database stages and validates every row again.
export type ImportKind = 'flats' | 'residents' | 'bank'
export const MAX_IMPORT_ROWS: Record<ImportKind, number> = { flats: 2000, residents: 2000, bank: 5000 }
const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
const HEADERS: Record<ImportKind, Record<string, string[]>> = {
  flats: { flat_no: ['flat', 'flat_no', 'flat_number', 'flat_num', 'unit', 'unit_no', 'apartment_no'], block: ['block', 'tower', 'wing', 'building'], chargeable_area: ['area', 'chargeable_area', 'sqft', 'sq_ft', 'super_built_up_area', 'built_up_area', 'area_sq_ft'], flat_type: ['type', 'flat_type', 'bhk', 'classification', 'category'], eligible: ['eligible', 'billable', 'billed', 'charged'] },
  residents: { flat_no: ['flat', 'flat_no', 'flat_number', 'unit'], email: ['email', 'e_mail', 'email_address'], name: ['name', 'full_name', 'resident', 'resident_name'], relationship: ['relationship', 'role', 'relation'], responsible: ['responsible', 'pays', 'financially_responsible', 'bill_to'] },
  bank: { date: ['date', 'txn_date', 'transaction_date', 'value_date', 'posting_date'], description: ['description', 'narration', 'particulars', 'remarks', 'details', 'transaction_remarks'], reference: ['reference', 'ref', 'ref_no', 'reference_no', 'utr', 'utr_no', 'chq_no', 'cheque_no', 'chq_ref_no', 'cheque_number'], debit: ['debit', 'withdrawal', 'withdrawals', 'withdrawal_amt', 'dr', 'debit_amount'], credit: ['credit', 'deposit', 'deposits', 'deposit_amt', 'cr', 'credit_amount'], amount: ['amount', 'transaction_amount'], balance: ['balance', 'closing_balance', 'running_balance'], direction: ['direction', 'dr_cr', 'cr_dr', 'type'] },
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy, dd-Mon-yyyy, dd Mon yyyy and yyyy-mm-dd (Indian bank statements are day first). Anything else is returned unchanged so the database reports it. */
export function normaliseDate(v: string): string {
  const t = v.trim(); let m
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t))) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  if ((m = /^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ ,-]*(\d{2}|\d{4})$/.exec(t)) && MONTHS.includes(m[2].toLowerCase())) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return t
}
/** "1,23,456.50", "₹ 1,200", "Rs. 1200 Cr" -> "123456.50" / "1200"; empty stays empty; anything else is returned unchanged so the database reports it. */
export function normaliseAmount(v: string): string {
  const t = v.trim(); if (t === '') return ''
  const s = t.replace(/(?:₹|rs\.?|inr)/gi, '').replace(/\b(?:cr|dr)\b\.?$/i, '').replace(/[,\s]/g, '')
  return /^-?\d+(\.\d+)?$/.test(s) ? s : t
}
export interface ParsedTable { rows: Record<string, string>[]; problems: string[]; unknownColumns: string[] }
export function tableToImportRows(kind: ImportKind, table: string[][]): ParsedTable {
  const problems: string[] = []; if (table.length === 0) return { rows: [], problems: ['The sheet is empty.'], unknownColumns: [] }
  const map = HEADERS[kind], idx: Record<string, number> = {}, unknown: string[] = []
  table[0].forEach((h, i) => { const n = norm(h); const key = Object.keys(map).find((k) => idx[k] === undefined && (k === n || map[k].includes(n))); if (key) idx[key] = i; else if (h.trim() !== '') unknown.push(h.trim()) })
  const need = kind === 'flats' ? ['flat_no'] : kind === 'residents' ? ['flat_no', 'email', 'relationship'] : ['date']
  const missing = need.filter((k) => idx[k] === undefined)
  if (missing.length) return { rows: [], problems: [`The first row must name these columns: ${missing.join(', ')}.`], unknownColumns: unknown }
  if (kind === 'bank' && idx.debit === undefined && idx.credit === undefined && (idx.amount === undefined || idx.direction === undefined)) return { rows: [], problems: ['A bank statement needs a debit and a credit column, or an amount and a direction column.'], unknownColumns: unknown }
  const limit = MAX_IMPORT_ROWS[kind], body = table.slice(1)
  if (body.length > limit) problems.push(`Only the first ${limit} rows were read.`)
  const rows = body.slice(0, limit).map((c) => {
    const o: Record<string, string> = {}
    for (const k of Object.keys(idx)) {
      let v = (c[idx[k]] ?? '').trim()
      if (k === 'date') v = normaliseDate(v)
      if (['debit', 'credit', 'amount', 'balance', 'chargeable_area'].includes(k)) v = normaliseAmount(v)
      if (k === 'direction') { const d = v.toLowerCase(); v = /^(cr|credit|c)$/.test(d) ? 'credit' : /^(dr|debit|d)$/.test(d) ? 'debit' : d }
      o[k] = v.slice(0, 300)
    }
    return o
  }).filter((o) => Object.values(o).some((x) => x !== ''))
  return { rows, problems, unknownColumns: unknown }
}

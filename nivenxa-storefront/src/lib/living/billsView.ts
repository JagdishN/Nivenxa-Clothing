// Pure helpers for the billing summary and bills list (finance module). They classify published bills by the database's own fields; they compute no amount.
export type BillRow = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
export const BUCKETS = ['b_not_due', 'b_0_30', 'b_31_60', 'b_61_90', 'b_90_plus'] as const
export type Bucket = (typeof BUCKETS)[number]
/** The age group of one bill, from the database's due status and days overdue. */
export function bucketOf(r: BillRow): Bucket {
  if (r.due_status !== 'overdue') return 'b_not_due'
  const d = num(r.days_overdue)
  return d <= 30 ? 'b_0_30' : d <= 60 ? 'b_31_60' : d <= 90 ? 'b_61_90' : 'b_90_plus'
}
export const FILTERS = ['all', 'owed', 'overdue', 'settled'] as const
export type Filter = (typeof FILTERS)[number]
/** Whether a bill passes the list's filter and flat search. */
export function keepBill(r: BillRow, f: Filter, q: string): boolean {
  if (q && !String(r.flat_no ?? '').toLowerCase().includes(q.toLowerCase())) return false
  return f === 'all' ? true : f === 'owed' ? num(r.outstanding) > 0 : f === 'overdue' ? r.due_status === 'overdue' && num(r.outstanding) > 0 : num(r.outstanding) <= 0
}

// Reading and writing the earlier system's records without guessing (RE-01 to RE-06, RE-17).
// A supabase-js request that fails returns no data AND an error. Code that looks only at the data cannot tell "there is nothing" from "it could not be read", and then publishes, calculates,
// deletes or overwrites on that basis. These helpers give an answer only when the database gave one; otherwise they throw, and the page or action stops before it writes anything.
// The message never carries the database's own text: it can reach a log or an error page.

type DbError = { code?: string; message?: string } | null
export type DbResult<T> = { data: T; error: DbError; count?: number | null }

/** The records could not be read (completely). Nothing may be decided from it. */
export class LivingReadError extends Error {
  readonly code: string | undefined
  constructor(what: string, code?: string) { super(`Could not read ${what}${code ? ` (${code})` : ''}`); this.name = 'LivingReadError'; this.code = code }
}
/** A change was not saved. */
export class LivingWriteError extends Error {
  readonly code: string | undefined
  constructor(what: string, code?: string) { super(`Could not save ${what}${code ? ` (${code})` : ''}`); this.name = 'LivingWriteError'; this.code = code }
}

/** One record or null: null only when the database answered that there is none (for `.maybeSingle()`). */
export function readOne<T>(res: DbResult<T>, what: string): T {
  if (res.error) throw new LivingReadError(what, res.error.code)
  return res.data
}

/** Ask for the total together with the rows: `.select(columns, WITH_TOTAL)`. */
export const WITH_TOTAL = { count: 'exact' } as const

/**
 * EVERY row of a list. The database service cuts a list at its own limit (1,000 rows by default) without an error, so the rows are compared with the total and the rest is fetched.
 * `query` builds the request anew each time and must ask for the total (WITH_TOTAL) and have a fixed order.
 */
export async function readAll<T>(what: string, query: () => PromiseLike<DbResult<unknown>> & { range: (from: number, to: number) => PromiseLike<DbResult<unknown>> }): Promise<T[]> {
  const rows: T[] = []
  for (let first = true; ; first = false) {
    const res = await (first ? query() : query().range(rows.length, rows.length + 999))
    if (res.error || !Array.isArray(res.data)) throw new LivingReadError(what, res.error?.code)
    rows.push(...(res.data as T[]))
    if (typeof res.count !== 'number') throw new LivingReadError(what, 'no total')
    if (rows.length >= res.count) return rows
    if (res.data.length === 0) throw new LivingReadError(what, 'incomplete')
  }
}

/** A number of rows (`{ count: 'exact', head: true }`): 0 only when the database counted 0. */
export function readCount(res: { count: number | null; error: DbError }, what: string): number {
  if (res.error || typeof res.count !== 'number') throw new LivingReadError(what, res.error?.code)
  return res.count
}

/**
 * What went wrong with a write, as a message for the person, or null when it was saved. The request must end in `.select('id')`: an update or delete that row-level security does not allow
 * changes nothing and reports no error, so "no row came back" counts as refused.
 */
export function writeProblem(res: { data: unknown; error: DbError }): string | null {
  if (res.error) return res.error.message || 'not allowed'
  return (Array.isArray(res.data) ? res.data.length > 0 : res.data) ? null : 'not allowed'
}
/** The same as writeProblem, in the form of a database error: null only when the change was really saved. */
export function writeError(res: { data: unknown; error: DbError }): { message: string } | null {
  const problem = writeProblem(res)
  return problem === null ? null : { message: problem }
}
/** Throws unless the write was saved (see writeProblem). */
export function mustWrite(res: { data: unknown; error: DbError }, what: string): void {
  if (writeProblem(res) !== null) throw new LivingWriteError(what, res.error?.code)
}

/**
 * Keeping a worked-out figure for next time (the carried water cost, the stored water charge). Residents and treasurers may not write it, and a closed month refuses it; the figure just shown is right
 * either way and is worked out again next time. Nothing is reported to the person, so a failure only goes to the log.
 */
export function keepForLater(res: { error: DbError }, what: string): void {
  if (res.error && res.error.code !== '42501' && res.error.code !== '55000') console.error(`living: ${what} was not stored (${res.error.code ?? 'no answer'})`)
}

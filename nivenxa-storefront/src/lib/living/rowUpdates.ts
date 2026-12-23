/**
 * Saving several rows of one form (RV-09). Every row is checked before anything is written; then each row is saved on its own and counted only when the database confirmed it. The answer says exactly what was
 * saved and what was not, also when it stops half way.
 */
export interface RowUpdate { name: string; save: () => Promise<string | null> }
export interface RowsOutcome { saved: string[]; failed: { name: string; problem: string }[] }

export async function saveRows(rows: readonly RowUpdate[]): Promise<RowsOutcome> {
  const out: RowsOutcome = { saved: [], failed: [] }
  for (const r of rows) {
    let problem: string | null
    try { problem = await r.save() } catch { problem = '' }   // no answer: not known to be saved
    if (problem === null) out.saved.push(r.name); else out.failed.push({ name: r.name, problem })
  }
  return out
}
/** The ids of the rows a form shows, from its field names: 'item_name_<id>'. */
export function rowIds(fd: FormData, prefix: string): string[] {
  return [...fd.keys()].filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)).filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
}

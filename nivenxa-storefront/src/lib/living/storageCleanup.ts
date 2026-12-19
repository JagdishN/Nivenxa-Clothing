import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * CR-07, for the two legacy screens only (bill documents in `living-documents`, expense receipts in `expense-receipts`): their record is written AFTER the file is
 * stored, so a refused or failed write would leave the file behind. These two buckets let the apartment's managers delete, so the file just stored is removed
 * again, but only once the database shows that no record refers to it: if the write in fact succeeded and only its answer was lost, the record keeps its file.
 * When that cannot be shown (the check itself fails) the file is kept and reported in the server log. The evidence buckets (expense-documents, reading-evidence)
 * never come here: they accept no delete, and their uploads adopt instead (documents.ts, readingPhotos.ts).
 * The caller's own client is used, so the storage policies (the apartment's folder only) still apply. Returns true when the file was removed.
 */
export async function removeIfUnreferenced(supabase: SupabaseClient, bucket: 'living-documents' | 'expense-receipts', path: string, table: 'living_bill_documents' | 'living_expenses', column: 'file_path' | 'receipt_path'): Promise<boolean> {
  const { data, error } = await supabase.from(table).select('id').eq(column, path).limit(1)
  if (error || (data ?? []).length > 0) {
    if (error) console.warn(`[living-documents] stored file kept (could not confirm it is unreferenced): bucket=${bucket} path=${path}`)
    return false
  }
  const { error: rm } = await supabase.storage.from(bucket).remove([path])
  if (rm) { console.warn(`[living-documents] stored file kept (removal refused): bucket=${bucket} path=${path}`); return false }
  return true
}

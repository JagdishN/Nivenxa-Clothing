import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@nivenxa/validation'
import { mapDbError, type HandlerResult } from './finance'

// Supporting documents for an expense. The file type is decided by the file's own first bytes (never by the name or the type the browser claims), the size is capped, the stored name is sanitised and prefixed
// with a random id, and the object is stored in the private bucket through the CALLER'S client, so the storage policies (managers and the expense's creator only) apply. The database then registers it (sha256, type, size) with
// its own checks. Nothing here uses a privileged client.
export const DOCUMENT_BUCKET = 'expense-documents'
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024
export type DocumentMime = 'application/pdf' | 'image/jpeg' | 'image/png'

export function detectMime(b: Uint8Array): DocumentMime | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  return null
}
const EXT: Record<DocumentMime, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
/** A storage-safe name: letters, digits, dot, dash, underscore; never a path; at most 60 characters plus the type's extension. */
export function safeFileName(original: string, mime: DocumentMime): string {
  const base = original.split(/[\\/]/).pop() ?? ''
  const stem = base.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${stem || 'document'}.${EXT[mime]}`
}
// explanationCode (APP_EXPLAIN in app/living/_ui/text/messages.ts) lets the screen show the refusal in Telugu and Hindi; message stays the English sentence
const bad = (field: string, message: string, explanationCode?: string): HandlerResult<never> => ({ ok: false, error: { code: 'validation_failed', reason: 'invalid_request', message, details: { field, ...(explanationCode ? { explanationCode } : {}) } } })

interface Owner { register: string; idParam: string; view: string; idColumn: string; field: string; noun: string }
const EXPENSE: Owner = { register: 'biz_add_expense_document', idParam: 'p_expense', view: 'biz_v_expense_documents', idColumn: 'expense_id', field: 'expenseId', noun: 'expense' }
const MONEY: Owner = { register: 'biz_add_money_document', idParam: 'p_entry', view: 'biz_v_money_documents', idColumn: 'entry_id', field: 'entryId', noun: 'entry' }
type Upload = { name: string; bytes: Uint8Array }
export const uploadExpenseDocument = (s: SupabaseClient, apartmentId: string, expenseId: string, file: Upload) => upload(EXPENSE, s, apartmentId, expenseId, file)
export const uploadMoneyDocument = (s: SupabaseClient, apartmentId: string, entryId: string, file: Upload) => upload(MONEY, s, apartmentId, entryId, file)
export const downloadExpenseDocument = (s: SupabaseClient, apartmentId: string, expenseId: string, documentId: string) => download(EXPENSE, s, apartmentId, expenseId, documentId)
export const downloadMoneyDocument = (s: SupabaseClient, apartmentId: string, entryId: string, documentId: string) => download(MONEY, s, apartmentId, entryId, documentId)

// CR-07: an upload is stored first and registered second (the register functions check the path, and the evidence buckets accept no delete, so a stored file can
// never be taken back by the caller). Orphans are therefore PREVENTED and ADOPTED rather than cleaned up:
//  - the path is derived from the content (sha256) and the sanitised name, so a retry of the same file lands on the same path;
//  - a file already attached to this expense or entry is answered with the existing document (a duplicate request or a retry after a lost answer posts nothing twice);
//  - a stored object found at that path (left by an interrupted attempt or a refused registration) is ADOPTED only when its bytes hash to the same sha256, never overwritten;
//  - a path held by a removed document (money documents keep paths unique) falls back once to a fresh random path;
//  - anything still stored but unregistered is reported in the server log with its bucket and path, and is listed by supabase/proposed/cr07-orphan-inventory.sql. Nothing is deleted.
// Cross-apartment isolation is unchanged: the path starts with the apartment and the owner id, the storage policy and the register function both check them.
export const contentPrefix = (sha256: string) => `${sha256.slice(0, 8)}-${sha256.slice(8, 12)}-${sha256.slice(12, 16)}-${sha256.slice(16, 20)}-${sha256.slice(20, 32)}`
export const isAlreadyStored = (e: { status?: number; statusCode?: string; message?: string } | null | undefined) => !!e && (e.statusCode === '409' || e.status === 409 || /already exists/i.test(e.message ?? ''))
type StoreOutcome = 'stored' | 'adopted' | 'conflict' | 'refused'
async function store(supabase: SupabaseClient, path: string, bytes: Uint8Array, mime: DocumentMime, sha256: string): Promise<StoreOutcome> {
  const up = await supabase.storage.from(DOCUMENT_BUCKET).upload(path, bytes, { contentType: mime, upsert: false })
  if (!up.error) return 'stored'
  if (!isAlreadyStored(up.error as { status?: number; statusCode?: string; message?: string })) return 'refused'
  const dl = await supabase.storage.from(DOCUMENT_BUCKET).download(path)
  if (dl.error || !dl.data) return 'conflict'
  const existing = createHash('sha256').update(new Uint8Array(await dl.data.arrayBuffer())).digest('hex')
  return existing === sha256 ? 'adopted' : 'conflict'
}
async function attached(o: Owner, supabase: SupabaseClient, apartmentId: string, ownerId: string, sha256: string): Promise<string | null> {
  const { data, error } = await supabase.from(o.view).select('document_id').eq(o.idColumn, ownerId).eq('apartment_id', apartmentId).eq('sha256', sha256).limit(1)
  if (error) return null
  return ((data ?? [])[0] as { document_id: string } | undefined)?.document_id ?? null
}
const notAllowed = (o: Owner): HandlerResult<never> => ({ ok: false, error: { code: 'forbidden', reason: 'not_allowed', message: `You are not allowed to attach documents to this ${o.noun}.` } })
const storedUnregistered = (path: string, why: string) => console.warn(`[living-documents] stored but not registered (kept; nothing is deleted): bucket=${DOCUMENT_BUCKET} path=${path} reason=${why}`)

async function upload(o: Owner, supabase: SupabaseClient, apartmentId: string, ownerId: string, file: Upload): Promise<HandlerResult<{ documentId: string; alreadyAttached?: boolean }>> {
  if (!isUuid(apartmentId) || !isUuid(ownerId)) return bad(o.field, `A valid ${o.noun} is required.`)
  if (file.bytes.length < 1) return bad('file', 'The file is empty.', 'file_empty')
  if (file.bytes.length > MAX_DOCUMENT_BYTES) return bad('file', 'The file is larger than 5 MB.', 'file_too_large')
  const mime = detectMime(file.bytes)
  if (!mime) return bad('file', 'Only PDF, JPEG or PNG files are accepted.', 'file_wrong_type')
  const sha256 = createHash('sha256').update(file.bytes).digest('hex')
  const before = await attached(o, supabase, apartmentId, ownerId, sha256)
  if (before) return { ok: true, value: { documentId: before, alreadyAttached: true } }
  const name = safeFileName(file.name, mime)
  let path = `${apartmentId}/${ownerId}/${contentPrefix(sha256)}-${name}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const st = await store(supabase, path, file.bytes, mime, sha256)
    if (st === 'refused') return notAllowed(o)
    if (st === 'conflict') { path = `${apartmentId}/${ownerId}/${randomUUID()}-${name}`; continue }   // a different file holds the path: never overwrite it
    const { data, error } = await supabase.rpc(o.register, { [o.idParam]: ownerId, p_path: path, p_sha256: sha256, p_mime: mime, p_bytes: file.bytes.length })
    if (!error) return { ok: true, value: { documentId: data as string } }
    const now = await attached(o, supabase, apartmentId, ownerId, sha256)   // a concurrent identical request registered it first
    if (now) return { ok: true, value: { documentId: now, alreadyAttached: true } }
    if (attempt === 0 && error.code === '23505' && /storage_path/i.test(`${error.message} ${error.details ?? ''}`)) { path = `${apartmentId}/${ownerId}/${randomUUID()}-${name}`; continue }   // the path belongs to a removed document
    storedUnregistered(path, error.code ?? 'error')
    return { ok: false, error: mapDbError(error) }
  }
  storedUnregistered(path, 'retry limit')
  return { ok: false, error: { code: 'conflict', reason: 'duplicate_or_idempotency_conflict', message: 'The document could not be stored. Please try again.' } }
}

async function download(o: Owner, supabase: SupabaseClient, apartmentId: string, ownerId: string, documentId: string): Promise<HandlerResult<{ bytes: Uint8Array; mime: string; name: string }>> {
  if (!isUuid(apartmentId) || !isUuid(ownerId) || !isUuid(documentId)) return bad('documentId', 'A valid document is required.')
  const { data, error } = await supabase.from(o.view).select('*').eq('document_id', documentId).eq(o.idColumn, ownerId).eq('apartment_id', apartmentId).limit(1)
  if (error) return { ok: false, error: mapDbError(error) }
  const row = (data ?? [])[0] as { storage_path: string; mime_type: string } | undefined
  if (!row) return { ok: false, error: { code: 'not_found', reason: 'not_found', message: 'That document was not found.' } }
  const dl = await supabase.storage.from(DOCUMENT_BUCKET).download(row.storage_path)
  if (dl.error || !dl.data) return { ok: false, error: { code: 'not_found', reason: 'not_found', message: 'That document was not found.' } }
  return { ok: true, value: { bytes: new Uint8Array(await dl.data.arrayBuffer()), mime: row.mime_type, name: row.storage_path.split('/').pop()!.slice(37) } }
}

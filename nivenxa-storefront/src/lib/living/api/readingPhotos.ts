import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isUuid } from '@nivenxa/validation'
import { mapDbError, type HandlerResult } from './finance'
import { ExtractionError, costMicro, type ExtractionProvider } from './readingExtraction'
import { isAlreadyStored } from './documents'

// Photographs of meters as READING EVIDENCE. The file type is decided by the file's own first bytes (never by its name or the type the browser claims), the size is capped, the stored name is sanitised and prefixed with a random id, the photograph is
// registered by the database first (so a duplicate is found before anything is stored) and then stored in the private bucket through the CALLER'S client (storage policies). Extraction never writes a reading: it records proposed items.
export const PHOTO_BUCKET = 'reading-evidence'
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024
export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp'
export function detectPhotoMime(b: Uint8Array): PhotoMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return null
}
const EXT: Record<PhotoMime, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export function safePhotoName(original: string, mime: PhotoMime): string {
  const base = original.split(/[\\/]/).pop() ?? ''
  const stem = base.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${stem || 'photo'}.${EXT[mime]}`
}
const bad = (field: string, message: string): HandlerResult<never> => ({ ok: false, error: { code: 'validation_failed', reason: 'invalid_request', message, details: { field } } })
// CR-07: the reading-evidence bucket accepts a file only at a path the database registered first (biz_reading_photo_access), so no unregistered file can appear here.
// What can go wrong is the other way round: a registered row whose file was never stored, or a retry refused because the file already is. `storeAt` stores the bytes at
// the registered path, or ADOPTS an object already there when its bytes hash to the registered sha256 (never overwrites a different one).
type StoreAt = 'stored' | 'adopted' | 'conflict' | 'refused'
async function storeAt(supabase: SupabaseClient, path: string, bytes: Uint8Array, mime: string, sha256: string): Promise<StoreAt> {
  const up = await supabase.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: mime, upsert: false })
  if (!up.error) return 'stored'
  if (!isAlreadyStored(up.error as { status?: number; statusCode?: string; message?: string })) return 'refused'
  const dl = await supabase.storage.from(PHOTO_BUCKET).download(path)
  if (dl.error || !dl.data) return 'conflict'
  return createHash('sha256').update(new Uint8Array(await dl.data.arrayBuffer())).digest('hex') === sha256 ? 'adopted' : 'conflict'
}
const notStored = (message: string): HandlerResult<never> => ({ ok: false, error: { code: 'forbidden', reason: 'not_allowed', message } })
const differentFile = (): HandlerResult<never> => ({ ok: false, error: { code: 'conflict', reason: 'duplicate_or_idempotency_conflict', message: 'A different file is already stored under this record; nothing was replaced.' } })
const notFound = (): HandlerResult<never> => ({ ok: false, error: { code: 'not_found', reason: 'not_found', message: 'That photograph was not found.' } })
interface PhotoRow { photo_id: string; apartment_id: string; month: string; storage_path: string; mime_type: PhotoMime; status: string; attempts: number; items: number }

async function findPhoto(supabase: SupabaseClient, apartmentId: string, photoId: string): Promise<PhotoRow | null> {
  const { data } = await supabase.from('biz_v_reading_photos').select('*').eq('photo_id', photoId).eq('apartment_id', apartmentId).limit(1)
  return ((data ?? [])[0] as PhotoRow | undefined) ?? null
}

export interface UploadedPhoto { photoId: string; duplicate: boolean; status: string; month: string }
export async function uploadReadingPhoto(supabase: SupabaseClient, apartmentId: string, month: string, file: { name: string; bytes: Uint8Array }): Promise<HandlerResult<UploadedPhoto>> {
  if (!isUuid(apartmentId)) return bad('apartmentId', 'A valid apartment is required.')
  if (!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(month)) return bad('month', 'The billing month (YYYY-MM-01) is required.')
  if (file.bytes.length < 1) return bad('file', 'The file is empty.')
  if (file.bytes.length > MAX_PHOTO_BYTES) return bad('file', 'The photograph is larger than 10 MB.')
  const mime = detectPhotoMime(file.bytes)
  if (!mime) return bad('file', 'Only JPEG, PNG or WebP photographs are accepted.')
  const path = `${apartmentId}/${month.slice(0, 4)}${month.slice(5, 7)}/${randomUUID()}-${safePhotoName(file.name, mime)}`
  const sha256 = createHash('sha256').update(file.bytes).digest('hex')
  const reg = await supabase.rpc('biz_reading_photo_register', { p_apartment: apartmentId, p_month: month, p_path: path, p_sha256: sha256, p_mime: mime, p_bytes: file.bytes.length, p_name: file.name.slice(0, 120) })
  if (reg.error) return { ok: false, error: mapDbError(reg.error) }
  const r = reg.data as { photo_id: string; duplicate: boolean; status: string; month: string }
  let target = path
  if (r.duplicate) {
    if (r.status !== 'registered') return { ok: true, value: { photoId: r.photo_id, duplicate: true, status: r.status, month: String(r.month).slice(0, 10) } }
    const existing = await findPhoto(supabase, apartmentId, r.photo_id)      // registered earlier but never stored (an interrupted upload): store it now under its own path
    if (!existing) return notFound()
    target = existing.storage_path
  }
  const st = await storeAt(supabase, target, file.bytes, mime, sha256)   // a retry after a lost answer finds the photograph already stored: adopt it and mark it
  if (st === 'refused') return notStored('You are not allowed to add photographs to this apartment, or the photograph could not be stored.')
  if (st === 'conflict') return differentFile()
  const mk = await supabase.rpc('biz_reading_photo_mark_uploaded', { p_photo: r.photo_id })
  if (mk.error) return { ok: false, error: mapDbError(mk.error) }
  return { ok: true, value: { photoId: r.photo_id, duplicate: r.duplicate, status: 'uploaded', month: String(r.month).slice(0, 10) } }
}

export interface ExtractionOutcome { photoId: string; status: 'extracted' | 'failed'; cached: boolean; items: number; error?: string }
/** Extracts one photograph (once). An already extracted photograph is NOT sent to the provider again (its items are on record); a failed one is retried only when asked. The provider's failure is recorded, never thrown to the batch. */
export async function extractReadingPhoto(supabase: SupabaseClient, apartmentId: string, photoId: string, provider: ExtractionProvider, retry: boolean): Promise<HandlerResult<ExtractionOutcome>> {
  if (!isUuid(apartmentId) || !isUuid(photoId)) return bad('photoId', 'A valid photograph is required.')
  let p = await findPhoto(supabase, apartmentId, photoId)
  if (!p) return notFound()
  if (p.status === 'extracted') return { ok: true, value: { photoId, status: 'extracted', cached: true, items: Number(p.items) } }
  if (p.status === 'registered') return bad('photoId', 'This photograph has not been stored yet: add it again.')
  if (p.status === 'failed') {
    if (!retry) return { ok: true, value: { photoId, status: 'failed', cached: true, items: 0, error: 'Extraction failed earlier; retry it to try again.' } }
    const rt = await supabase.rpc('biz_reading_photo_retry', { p_photo: photoId })
    if (rt.error) return { ok: false, error: mapDbError(rt.error) }
    p = await findPhoto(supabase, apartmentId, photoId)
    if (!p) return notFound()
  }
  const dl = await supabase.storage.from(PHOTO_BUCKET).download(p.storage_path)
  if (dl.error || !dl.data) return notFound()
  const bytes = new Uint8Array(await dl.data.arrayBuffer())
  try {
    const res = await provider.extract(bytes, p.mime_type)
    const { error } = await supabase.rpc('biz_reading_photo_record', { p_photo: photoId, p_items: res.items, p_extractor: provider.name, p_model: provider.model, p_tokens_in: res.tokensIn, p_tokens_out: res.tokensOut, p_cost_micro: costMicro(res.tokensIn, res.tokensOut) })
    if (error) return { ok: false, error: mapDbError(error) }
    return { ok: true, value: { photoId, status: 'extracted', cached: false, items: res.items.length } }
  } catch (e) {
    const message = (e instanceof ExtractionError ? e.message : 'The photograph could not be read.').slice(0, 300)
    const { error } = await supabase.rpc('biz_reading_photo_failed', { p_photo: photoId, p_error: message, p_extractor: provider.name, p_tokens_in: 0, p_tokens_out: 0, p_cost_micro: 0 })
    if (error) return { ok: false, error: mapDbError(error) }
    return { ok: true, value: { photoId, status: 'failed', cached: false, items: 0, error: message } }
  }
}

/** The original photograph for review, to a manager of the apartment only (the database view and the storage policy decide). */
export async function downloadReadingPhoto(supabase: SupabaseClient, apartmentId: string, photoId: string): Promise<HandlerResult<{ bytes: Uint8Array; mime: string; name: string }>> {
  if (!isUuid(apartmentId) || !isUuid(photoId)) return bad('photoId', 'A valid photograph is required.')
  const p = await findPhoto(supabase, apartmentId, photoId)
  if (!p) return notFound()
  const dl = await supabase.storage.from(PHOTO_BUCKET).download(p.storage_path)
  if (dl.error || !dl.data) return notFound()
  return { ok: true, value: { bytes: new Uint8Array(await dl.data.arrayBuffer()), mime: p.mime_type, name: p.storage_path.split('/').pop()!.slice(37) } }
}

// ── supporting evidence for a meter fault or a replacement (photographs, invoices): same private bucket, same checks, but PDF invoices are allowed ──
export type EvidenceMime = PhotoMime | 'application/pdf'
export function detectEvidenceMime(b: Uint8Array): EvidenceMime | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf'
  return detectPhotoMime(b)
}
export async function uploadMeterEvidence(supabase: SupabaseClient, apartmentId: string, kind: string, subjectId: string, file: { name: string; bytes: Uint8Array }): Promise<HandlerResult<{ fileId: string; alreadyAttached?: boolean }>> {
  if (!isUuid(apartmentId) || !isUuid(subjectId)) return bad('subjectId', 'A valid fault or replacement is required.')
  if (kind !== 'fault' && kind !== 'replacement') return bad('kind', 'Evidence belongs to a fault or a replacement.')
  if (file.bytes.length < 1) return bad('file', 'The file is empty.')
  if (file.bytes.length > MAX_PHOTO_BYTES) return bad('file', 'The file is larger than 10 MB.')
  const mime = detectEvidenceMime(file.bytes)
  if (!mime) return bad('file', 'Only JPEG, PNG, WebP or PDF files are accepted.')
  const stem = (file.name.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'evidence'
  const now = new Date(), ym = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  const path = `${apartmentId}/${ym}/${randomUUID()}-${stem}.${mime === 'application/pdf' ? 'pdf' : EXT[mime]}`
  const sha256 = createHash('sha256').update(file.bytes).digest('hex')
  const reg = await supabase.rpc('biz_meter_evidence_register', { p_kind: kind, p_subject: subjectId, p_path: path, p_sha256: sha256, p_mime: mime, p_bytes: file.bytes.length, p_name: file.name.slice(0, 120) })
  if (reg.error) {
    // CR-07: the register function records the file BEFORE it is stored. If an earlier attempt stopped in between, the record exists without its file and a retry is
    // refused as "already attached". Complete that record instead: store the same bytes under ITS path (or adopt them if they are there), and answer with its id.
    if (reg.error.code !== '23505') return { ok: false, error: mapDbError(reg.error) }
    const { data } = await supabase.from('biz_v_meter_evidence').select('file_id, storage_path').eq('apartment_id', apartmentId).eq('purpose', kind).eq('subject_id', subjectId).eq('sha256', sha256).limit(1)
    const row = ((data ?? [])[0]) as { file_id: string; storage_path: string } | undefined
    if (!row) return { ok: false, error: mapDbError(reg.error) }
    const st = await storeAt(supabase, row.storage_path, file.bytes, mime, sha256)
    if (st === 'refused') return notStored('The file could not be stored.')
    if (st === 'conflict') return differentFile()
    return { ok: true, value: { fileId: row.file_id, alreadyAttached: true } }
  }
  const st = await storeAt(supabase, path, file.bytes, mime, sha256)
  if (st === 'refused') { console.warn(`[living-documents] registered but not stored (kept for completion by a retry of the same file): bucket=${PHOTO_BUCKET} path=${path}`); return notStored('The file was recorded but could not be stored. Add the same file again to finish attaching it.') }
  if (st === 'conflict') return differentFile()
  return { ok: true, value: { fileId: reg.data as string } }
}
export async function downloadMeterEvidence(supabase: SupabaseClient, apartmentId: string, fileId: string): Promise<HandlerResult<{ bytes: Uint8Array; mime: string; name: string }>> {
  if (!isUuid(apartmentId) || !isUuid(fileId)) return bad('fileId', 'A valid file is required.')
  const { data } = await supabase.from('biz_v_meter_evidence').select('*').eq('file_id', fileId).eq('apartment_id', apartmentId).limit(1)
  const row = ((data ?? [])[0]) as { storage_path: string; mime_type: string } | undefined
  if (!row) return notFound()
  const dl = await supabase.storage.from(PHOTO_BUCKET).download(row.storage_path)
  if (dl.error || !dl.data) return notFound()
  return { ok: true, value: { bytes: new Uint8Array(await dl.data.arrayBuffer()), mime: row.mime_type, name: row.storage_path.split('/').pop()!.slice(37) } }
}

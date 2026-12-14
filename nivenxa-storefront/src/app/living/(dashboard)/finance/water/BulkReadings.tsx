'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, readFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { emptyRow, fromApiRows, isPending, parseDelimited, rowKey, rowsFromTable, toApiRows, type ReadingRow } from '@/lib/living/readingText'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'

export interface MeterLine { serial: string; flat_no: string; scope: string; closing: string }
/** One value a photograph extraction proposed (a PROPOSAL: nothing here is a reading until the batch is confirmed). */
export interface PhotoItem { item_id: string; photo_id: string; raw_label: string | null; raw_value: string | null; value: number | string | null; label_uncertain: boolean; value_uncertain: boolean; decimal_suspect: boolean; alt_value: number | string | null; note: string | null; suggested_meter: string | null; candidates: string[]; association: string; status: string; suggested_serial: string | null; suggested_flat: string | null; photo_name: string | null }
export interface PhotoLine { photo_id: string; original_name: string | null; status: string; attempts: number; last_error: string | null; items: number | string; items_confirmed: number | string }
export interface DraftInit { version: number; rows: Record<string, unknown>[]; updated_at: string }
interface Job { key: number; name: string; state: 'waiting' | 'uploading' | 'reading' | 'done' | 'duplicate' | 'failed'; detail: string; photoId?: string }
const numText = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? '' : String(Number(v)))
const needsReview = (i: PhotoItem) => i.label_uncertain || i.value_uncertain || i.decimal_suspect || ['ambiguous', 'uncertain_label'].includes(i.association)
const BATCH_OPS = 'ops/water'
interface Checked { row: number; status: 'ok' | 'warning' | 'error'; messages: string[]; serial?: string; flat_no?: string; opening: number | null; consumption: number | null; average: number | null }
interface Report { rows: Checked[]; ok: number; warnings: number; errors: number; committed: boolean; still_missing: { serial: string; flat_no: string | null; scope: string }[]; locked: boolean }
const PAGE = 25

/** Bulk meter-reading entry. Every meter in service is a row: type or paste the closing readings (Excel and CSV paste, or upload a sheet), check them (the database validates every row and flags the odd ones), review the exceptions, and enter the whole batch at once. Nothing is entered until the batch is confirmed. */
export default function BulkReadings({ apartmentId, month, meters, photos: photos0 = [], items: items0 = [], draft: draft0 = null }: { apartmentId: string; month: string; meters: MeterLine[]; photos?: PhotoLine[]; items?: PhotoItem[]; draft?: DraftInit | null }) {
  const router = useRouter(); const { notify } = useToast()
  const today = new Date().toISOString().slice(0, 10)
  const DRAFT = `nx-bulk-readings:${apartmentId}:${month.slice(0, 7)}`
  // what the database holds, then the SHARED DRAFT (server-side, resumable on any authorised device) on top of it: a draft row is applied only onto the SAME reading it was typed over, so a draft can never overwrite a newer confirmed reading
  const init = useMemo(() => {
    const base: ReadingRow[] = meters.map((m) => ({ ...emptyRow(), serial: m.serial, flat_no: m.flat_no, closing: m.closing, expected: m.closing }))
    let applied = 0, stale = 0
    if (draft0) for (const d of fromApiRows(draft0.rows)) {
      const j = base.findIndex((b) => rowKey(b) === rowKey(d) || (d.serial && b.serial.toLowerCase() === d.serial.toLowerCase()) || (!d.serial && d.flat_no && base.filter((x) => x.flat_no.toLowerCase() === d.flat_no.toLowerCase()).length === 1 && b.flat_no.toLowerCase() === d.flat_no.toLowerCase()))
      if (j < 0 || (d.expected ?? '') !== (base[j].expected ?? '')) { stale++; continue }
      base[j] = { ...base[j], closing: d.closing, date: d.date, estimated: d.estimated, note: d.note, ...(d.item ? { item: d.item } : {}), ...(d.reviewed ? { reviewed: true } : {}) }; applied++
    }
    return { base, applied, stale }
  }, [meters, draft0])
  const [rows, setRows] = useState<ReadingRow[]>(() => init.base)
  const [version, setVersion] = useState(draft0?.version ?? 0), [savedAt, setSavedAt] = useState<string | null>(draft0?.updated_at ?? null), [draftMsg, setDraftMsg] = useState<string | null>(init.applied || init.stale ? `A shared draft was resumed: ${init.applied} reading${init.applied === 1 ? '' : 's'} restored${init.stale ? `, ${init.stale} not restored because the reading changed since the draft was saved` : ''}. A draft is not a reading: nothing is entered until you check and confirm.` : null)
  const [photos, setPhotos] = useState<PhotoLine[]>(photos0), [pitems, setPitems] = useState<PhotoItem[]>(items0), [jobs, setJobs] = useState<Job[]>([]), [placed, setPlaced] = useState(false)
  const [pick, setPick] = useState<Record<string, { meter: string; value: string }>>({})
  const [restored, setRestored] = useState(0), [skipped, setSkipped] = useState(0), [hydrated, setHydrated] = useState(false)
  const [defaultDate, setDefaultDate] = useState(today), [q, setQ] = useState(''), [page, setPage] = useState(0), [filter, setFilter] = useState<'all' | 'problems'>('all')
  const [rep, setRep] = useState<Report | null>(null), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [confirmWarn, setConfirmWarn] = useState(false), [paste, setPaste] = useState(''), [msg, setMsg] = useState<string | null>(null)
  const dlg = useRef<HTMLDialogElement>(null)
  // unsaved entries survive a reload, a closed tab and a failed save: they are kept in this browser until the batch is entered, and restored on top of what the database holds
  useEffect(() => {
    const t = setTimeout(() => {      // after hydration, from the browser's own storage
      try {
        const raw = localStorage.getItem(DRAFT); if (!raw) { setHydrated(true); return }
        const parsed = JSON.parse(raw) as { v?: number; rows?: Record<string, { closing: string; estimated: boolean; note: string; date: string; expected?: string }> } & Record<string, { closing: string; estimated: boolean; note: string; date: string; expected?: string }>
        if (parsed.rows && (parsed.v ?? 0) !== (draft0?.version ?? 0)) { localStorage.removeItem(DRAFT); setHydrated(true); return }   // the shared draft moved on since these edits were typed: the shared draft wins
        const d = parsed.rows ?? parsed
        // a draft is restored only onto the SAME reading it was typed over: if the reading changed meanwhile (someone else entered it) the draft row is not applied, so an old draft can never silently overwrite a newer reading
        const fresh = (m: MeterLine) => { const x = d[rowKey({ serial: m.serial, flat_no: m.flat_no })]; return !!x && x.closing !== m.closing && (x.expected ?? '') === m.closing }
        const n = meters.filter(fresh).length, stale = meters.filter((m) => { const x = d[rowKey({ serial: m.serial, flat_no: m.flat_no })]; return !!x && x.closing !== m.closing && (x.expected ?? '') !== m.closing }).length
        setRows((cur) => cur.map((r) => { const x = d[rowKey(r)]; return !x || x.closing === r.closing || (x.expected ?? '') !== (r.expected ?? '') ? r : { ...r, closing: x.closing, estimated: x.estimated, note: x.note, date: x.date } }))
        if (n) { setRestored(n); setDirty(true) }
        if (stale) setSkipped(stale)
        setHydrated(true)
      } catch { setHydrated(true) /* storage unavailable: nothing to restore */ }
    }, 0)
    return () => clearTimeout(t)
  }, [DRAFT, meters, draft0])
  useEffect(() => {
    if (!hydrated) return      // never overwrite the stored draft before it has been restored
    try {
      const d: Record<string, unknown> = {}; for (const r of rows) if (r.closing !== (r.expected ?? '')) d[rowKey(r)] = { closing: r.closing, estimated: r.estimated, note: r.note, date: r.date, expected: r.expected ?? '' }
      if (Object.keys(d).length) localStorage.setItem(DRAFT, JSON.stringify({ v: version, rows: d })); else localStorage.removeItem(DRAFT)
    } catch { /* storage unavailable */ }
  }, [rows, DRAFT, hydrated, version])
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (rows.some((r) => r.closing !== (r.expected ?? ''))) e.preventDefault() }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h) }, [rows])
  const A = `apartments/${apartmentId}/ops/water/bulk-readings`, CONFIRM = `apartments/${apartmentId}/ops/water/bulk-confirm`, ROOT = `apartments/${apartmentId}`
  const checked = useMemo(() => { const m = new Map<string, Checked>(); (rep?.rows ?? []).forEach((c) => m.set(String(c.row), c)); return m }, [rep])
  // the api rows are the non-empty rows in grid order, so the report's row n belongs to the n-th non-empty grid row
  const apiIndex = useMemo(() => { const m = new Map<number, number>(); let n = 0; rows.forEach((r, i) => { if (isPending(r)) m.set(i, ++n) }); return m }, [rows])
  const view = useMemo(() => rows.map((r, i) => ({ r, i })).filter(({ r, i }) => {
    const t = q.trim().toLowerCase(); if (t && !(r.serial + ' ' + r.flat_no).toLowerCase().includes(t)) return false
    if (filter === 'problems') { const c = checked.get(String(apiIndex.get(i))); return !!c && c.status !== 'ok' }
    return true
  }), [rows, q, filter, checked, apiIndex])
  const pages = Math.max(1, Math.ceil(view.length / PAGE)), cur = Math.min(page, pages - 1), slice = view.slice(cur * PAGE, cur * PAGE + PAGE)
  const set = (i: number, p: Partial<ReadingRow>) => { setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r))); setDirty(true) }
  /** Fold pasted or uploaded rows into the grid. A row is matched to an existing one by serial number, or by flat number when that flat has exactly one row; a flat with several meters is never guessed (the row stays separate and the check names the ambiguity). Several incoming rows for the same meter are reported, the last one wins. */
  function merge(incoming: ReadingRow[]) {
    let dupes = 0; const seen0 = new Set<string>()
    for (const n of incoming) { const k = n.serial.trim() ? 's:' + n.serial.trim().toLowerCase() : 'f:' + n.flat_no.trim().toLowerCase(); if (seen0.has(k)) dupes++; seen0.add(k) }
    setRows((cur0) => {
      const next = [...cur0]; const bySerial = new Map<string, number>(), byFlat = new Map<string, number>()
      next.forEach((r, i) => { if (r.serial.trim()) bySerial.set(r.serial.trim().toLowerCase(), i); const f = r.flat_no.trim().toLowerCase(); if (f) byFlat.set(f, byFlat.has(f) ? -1 : i) })
      for (const n of incoming) {
        const sk = n.serial.trim().toLowerCase(), fk = n.flat_no.trim().toLowerCase()
        let j = sk ? bySerial.get(sk) : undefined
        if (j === undefined && fk) { const x = byFlat.get(fk); if (x !== undefined && x >= 0) j = x }
        if (j === undefined) { next.push(n); const k = next.length - 1; if (sk) bySerial.set(sk, k); if (fk) byFlat.set(fk, byFlat.has(fk) ? -1 : k) }
        else next[j] = { ...next[j], ...Object.fromEntries(Object.entries(n).filter(([, v]) => v !== '' && v !== false)) }
      }
      return next
    })
    setDirty(true); setRep(null)
    return dupes
  }
  function applyPaste() { const { rows: inc, problems } = rowsFromTable(parseDelimited(paste)); const d = merge(inc); setMsg(`${inc.length} row${inc.length === 1 ? '' : 's'} read from the pasted data.${d ? ` ${d} row${d === 1 ? ' repeats' : 's repeat'} a meter already in the data: the last value was used, please review.` : ''}${problems.length ? ' ' + problems.join(' ') : ''}`); setPaste('') }
  async function upload(file: File) { setBusy(true); const r = await uploadFinanceFile<{ rows: ReadingRow[]; problems: string[]; report: Report | null }>(`apartments/${apartmentId}/readings/parse`, file, { month }); setBusy(false); if (!r.ok) { notify('bad', r.message); return } const d = merge(r.data.rows); const p = r.data.report; setMsg(`${r.data.rows.length} row${r.data.rows.length === 1 ? '' : 's'} read from ${file.name}: nothing is entered yet, review them below.${d ? ` ${d} row${d === 1 ? ' repeats' : 's repeat'} a meter already in the data: the last value was used.` : ''}${p ? ` The check found ${p.ok} fine, ${p.warnings} to confirm and ${p.errors} to fix.` : ''}${r.data.problems.length ? ' ' + r.data.problems.join(' ') : ''}`) }
  async function call(commit: boolean) {
    setBusy(true); const payload = toApiRows(rows, defaultDate)
    if (payload.length === 0) { setBusy(false); notify('bad', 'Enter at least one closing reading.'); return }
    const r = await (commit ? callFinance<Report>(CONFIRM, { month, rows: payload, confirmWarnings: confirmWarn }) : callFinance<Report>(A, { month, rows: payload })); setBusy(false)
    if (!r.ok) { notify('bad', r.message); return }
    setRep(r.data); setDirty(false)
    if (commit) { if (r.data.committed) { notify('ok', `${payload.length} readings entered.`); setRows((x) => x.map((row) => (isPending(row) ? { ...row, expected: row.closing, item: undefined, reviewed: undefined } : row))); setRep(null); setConfirmWarn(false); void reloadEvidence(); void afterCommit(); router.refresh() } else notify('bad', 'Nothing was entered: fix the errors and confirm the warnings first.') }
  }
  // ── shared draft ──
  async function saveDraft() {
    setBusy(true); const payload = toApiRows(rows, defaultDate)
    const r = payload.length ? await callFinance<{ version: number }>(`${ROOT}/${BATCH_OPS}/reading-draft-save`, { month, rows: payload, expectedVersion: version }) : await callFinance<unknown>(`${ROOT}/${BATCH_OPS}/reading-draft-discard`, { month, expectedVersion: version })
    setBusy(false)
    if (!r.ok) { setDraftMsg(r.reason === 'state_not_allowed' || /someone else/i.test(r.explanation ?? r.message) ? 'The shared draft was changed by someone else. Reload the page to see their draft, then review before saving again.' : r.message); return }
    const v = payload.length ? (r.data as { version: number }).version : 0; setVersion(v); setSavedAt(new Date().toISOString()); setDirty(false)
    setDraftMsg(payload.length ? `Draft saved (version ${v}). Other managers of this apartment can resume it. A draft is not a reading and does not affect billing.` : 'The shared draft was removed: there is nothing pending.')
  }
  async function afterCommit() {      // the batch (every pending row) is now entered: the shared draft has nothing left to keep
    if (version === 0) return
    const r = await callFinance<unknown>(`${ROOT}/${BATCH_OPS}/reading-draft-discard`, { month, expectedVersion: version }); if (r.ok) { setVersion(0); setSavedAt(null) }
  }
  // ── photographs: upload, read, review ──
  async function reloadEvidence() {
    const [p, i] = await Promise.all([readFinance<PhotoLine[]>(`${ROOT}/readingPhotos?month=${month}`), readFinance<PhotoItem[]>(`${ROOT}/readingPhotoItems?month=${month}`)])
    if (p.ok) setPhotos(p.data); if (i.ok) setPitems(i.data.filter((x) => x.status === 'pending'))
  }
  const itemOf = useMemo(() => new Map(pitems.map((i) => [i.item_id, i])), [pitems])
  const setJob = (key: number, p: Partial<Job>) => setJobs((j) => j.map((x) => (x.key === key ? { ...x, ...p } : x)))
  async function extractOne(key: number, photoId: string, retry: boolean) {
    setJob(key, { state: 'reading', detail: 'Reading the photograph…', photoId })
    const r = await callFinance<{ status: string; items: number; error?: string; cached: boolean }>(`${ROOT}/readings/photos/${photoId}/extract`, { retry })
    if (!r.ok) { setJob(key, { state: 'failed', detail: r.message }); return }
    if (r.data.status === 'extracted') setJob(key, { state: 'done', detail: `${r.data.items} value${r.data.items === 1 ? '' : 's'} found${r.data.cached ? ' (already read earlier)' : ''}` })
    else setJob(key, { state: 'failed', detail: r.data.error ?? 'The photograph could not be read.' })
  }
  async function addPhotos(files: File[]) {
    const ok = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type) && f.size > 0 && f.size <= 10 * 1024 * 1024), refused = files.length - ok.length
    if (refused) setMsg(`${refused} file${refused === 1 ? ' was' : 's were'} not added: only JPEG, PNG or WebP photographs up to 10 MB are accepted.`)
    if (!ok.length) return
    const base = Date.now(); setJobs((j) => [...j, ...ok.map((f, k) => ({ key: base + k, name: f.name, state: 'waiting' as const, detail: 'Waiting' }))])
    let next = 0
    const worker = async () => { for (;;) { const k = next++; if (k >= ok.length) return; const key = base + k, file = ok[k]
      setJob(key, { state: 'uploading', detail: 'Uploading…' })
      const up = await uploadFinanceFile<{ photoId: string; duplicate: boolean; status: string }>(`${ROOT}/readings/photos`, file, { month })
      if (!up.ok) { setJob(key, { state: 'failed', detail: up.message }); continue }
      if (up.data.duplicate) { setJob(key, { state: 'duplicate', detail: up.data.status === 'extracted' ? 'This photograph was already added and read: its values are below.' : up.data.status === 'failed' ? 'This photograph was already added and could not be read: use Try again in the list below.' : 'This photograph was already added and is being read or waiting to be read: see the list below.', photoId: up.data.photoId }); continue }
      await extractOne(key, up.data.photoId, false) } }
    await Promise.all([worker(), worker()])      // two at a time: a progress list, one failure never stops the others
    await reloadEvidence(); setPlaced(false)
  }
  async function readWaiting() { for (const p of photos.filter((x) => x.status === 'uploaded')) { const k = Date.now() + Math.floor(Math.random() * 1000); setJobs((j) => [...j, { key: k, name: p.original_name ?? 'photograph', state: 'reading', detail: 'Reading…', photoId: p.photo_id }]); await extractOne(k, p.photo_id, false) } await reloadEvidence(); setPlaced(false) }
  async function retryPhoto(photoId: string, key?: number) {
    const k = key ?? Date.now(); if (key === undefined) setJobs((j) => [...j, { key: k, name: photos.find((p) => p.photo_id === photoId)?.original_name ?? 'photograph', state: 'reading', detail: 'Reading…', photoId }])
    await extractOne(k, photoId, true); await reloadEvidence(); setPlaced(false)
  }
  /** Put a photograph value into the grid row of a meter. The row then carries the evidence (item) and is checked and confirmed like any other. Never done for an uncertain meter: the user names it. */
  function place(it: PhotoItem, serial: string, value: string) {
    setRows((cur) => cur.map((r) => (r.serial.toLowerCase() === serial.toLowerCase() ? { ...r, closing: value, item: it.item_id, reviewed: false, date: r.date || '' } : r))); setDirty(true); setRep(null)
  }
  const unplaced = pitems.filter((i) => !rows.some((r) => r.item === i.item_id))
  useEffect(() => {      // values the photographs read with a certain, exact meter fill the grid for review (never uncertain ones)
    if (placed || pitems.length === 0) return
    const t = setTimeout(() => {
      setRows((cur) => { const used = new Set(cur.filter((r) => r.item).map((r) => r.item)); let next = cur; for (const it of pitems) { if (used.has(it.item_id) || !['exact_serial', 'exact_flat'].includes(it.association) || it.value === null || !it.suggested_serial) continue
        const j = next.findIndex((r) => r.serial.toLowerCase() === it.suggested_serial!.toLowerCase()); if (j < 0 || next[j].item || next[j].closing !== (next[j].expected ?? '')) continue
        next = next.map((r, k) => (k === j ? { ...r, closing: numText(it.value), item: it.item_id, reviewed: false } : r)); used.add(it.item_id) }
        return next })
      setPlaced(true)
    }, 0)
    return () => clearTimeout(t)
  }, [pitems, placed])
  async function discard(it: PhotoItem) {
    const r = await callFinance<unknown>(`${ROOT}/${BATCH_OPS}/reading-photo-reject`, { itemId: it.item_id, reason: 'discarded by the reviewer' }); if (!r.ok) { notify('bad', r.message); return }
    setRows((cur) => cur.map((x) => (x.item === it.item_id ? { ...x, item: undefined, reviewed: undefined, closing: x.expected ?? '' } : x))); await reloadEvidence()
  }
  // keyboard: Enter / ArrowDown move to the same column of the next visible row, ArrowUp to the previous one
  function nav(e: React.KeyboardEvent<HTMLInputElement>, col: string, pos: number) {
    const d = e.key === 'Enter' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!d) return
    e.preventDefault(); document.getElementById(`bulk-${col}-${pos + d}`)?.focus()
  }
  // pasting several lines into a closing cell fills the closing readings of the rows below it
  function pasteCells(e: React.ClipboardEvent<HTMLInputElement>, pos: number) {
    const t = e.clipboardData.getData('text'); if (!/[\n\t]/.test(t.trim())) return
    e.preventDefault(); const lines = t.replace(/\r/g, '').split('\n').filter((l) => l !== ''); const next = [...rows]
    lines.forEach((l, k) => { const target = slice[pos + k]; if (target) next[target.i] = { ...next[target.i], closing: l.split('\t').pop()!.replace(/,/g, '').trim() } })
    setRows(next); setDirty(true)
  }
  const nErr = rep?.errors ?? 0, nWarn = rep?.warnings ?? 0
  const unreviewed = rows.filter((r) => isPending(r) && r.item && itemOf.get(r.item) && needsReview(itemOf.get(r.item)!) && !r.reviewed).length
  const canCommit = !!rep && !dirty && nErr === 0 && (nWarn === 0 || confirmWarn) && !rep.locked && unreviewed === 0
  return (
    <div>
      <div className={s.panel}>
        <h3 style={{ marginTop: 0 }}>Enter readings for the whole apartment</h3>
        <p className={s.sub}>Every meter in service is listed. Readings typed, pasted, uploaded from a sheet or read from photographs all land in this one grid and are checked and confirmed the same way. Type or paste the closing readings, then check them. Opening readings carry forward from the previous month.</p>
        <div className={s.toolbar}>
          <label>Reading date <input className={s.input} type="date" value={defaultDate} max={today} onChange={(e) => { setDefaultDate(e.target.value); setDirty(true) }} /></label>
          <label>Find <input className={s.input} value={q} placeholder="Flat or serial" onChange={(e) => { setQ(e.target.value); setPage(0) }} /></label>
          <label>Show <select className={s.select} value={filter} onChange={(e) => { setFilter(e.target.value as 'all' | 'problems'); setPage(0) }}><option value="all">All rows</option><option value="problems" disabled={!rep}>Only rows to review</option></select></label>
          <label>Upload an Excel or CSV sheet <input type="file" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /></label>
        </div>
        <details><summary>Paste from Excel or a CSV</summary>
          <p className={s.sub}>Copy the cells (flat or serial, closing reading, optionally date) and paste here. A header row is recognised; without one the columns are flat, closing reading, date.</p>
          <textarea className={s.input} rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="Pasted readings" style={{ width: '100%' }} />
          <div className={s.actions}><button type="button" className={s.btnQuiet} disabled={!paste.trim()} onClick={applyPaste}>Use the pasted data</button></div>
        </details>
        <details open={jobs.length > 0 || photos.length > 0 || unplaced.length > 0}><summary>Photographs of meters or reading sheets ({photos.length})</summary>
          <p className={s.sub}>Add several photographs at once (JPEG, PNG or WebP, up to 10 MB each). Each is read separately; what was read appears in the grid below for you to check. Nothing is entered until you confirm the batch, and an uncertain value or meter is never accepted for you.</p>
          <label>Add photographs <input type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="Add photographs" onChange={(e) => { const fl = Array.from(e.target.files ?? []); e.target.value = ''; void addPhotos(fl) }} /></label>
          {jobs.length ? <div role="status" aria-label="Photograph progress"><p className={s.sub}>{jobs.filter((j) => ['done', 'duplicate', 'failed'].includes(j.state)).length} of {jobs.length} photographs processed{jobs.some((j) => j.state === 'failed') ? ` · ${jobs.filter((j) => j.state === 'failed').length} could not be read` : ''}</p>
            <ul>{jobs.map((j) => <li key={j.key}>{j.name}: <StatusBadge tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'bad' : j.state === 'duplicate' ? 'warn' : 'info'}>{j.state === 'done' ? 'Read' : j.state === 'failed' ? 'Failed' : j.state === 'duplicate' ? 'Duplicate' : j.state === 'waiting' ? 'Waiting' : j.state === 'uploading' ? 'Uploading' : 'Reading'}</StatusBadge> {j.detail}{j.state === 'failed' && j.photoId ? <> <button type="button" className={s.btnQuiet} onClick={() => void retryPhoto(j.photoId!, j.key)}>Try again</button></> : null}</li>)}</ul></div> : null}
          {photos.some((p) => p.status === 'uploaded') ? <p className={s.sub}>{photos.filter((p) => p.status === 'uploaded').length} photograph(s) are stored but not read yet. <button type="button" className={s.btnQuiet} onClick={() => void readWaiting()}>Read all waiting</button></p> : null}
          {photos.length ? <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Photographs added for this month</caption><thead><tr><th>Photograph</th><th>Status</th><th className={s.num}>Values</th><th /></tr></thead>
            <tbody>{photos.map((p) => <tr key={p.photo_id}><td><a href={`/api/v1/living/finance/${ROOT}/readings/photos/${p.photo_id}`} target="_blank" rel="noreferrer">{p.original_name ?? 'photograph'}</a></td><td><StatusBadge tone={p.status === 'extracted' ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status === 'extracted' ? 'Read' : p.status === 'failed' ? 'Could not be read' : p.status === 'uploaded' ? 'Waiting to be read' : 'Not stored'}</StatusBadge>{p.last_error && p.status === 'failed' ? <div className={s.sub}>{p.last_error}</div> : null}{p.status === 'uploaded' ? <div className={s.sub}>The photograph is stored but has not been read. Press Read now; nothing is entered until you confirm.</div> : null}</td><td className={s.num}>{Number(p.items_confirmed)} of {Number(p.items)} entered</td>
              <td>{p.status === 'failed' && p.attempts < 5 ? <button type="button" className={s.btnQuiet} onClick={() => void retryPhoto(p.photo_id)}>Try again</button> : p.status === 'uploaded' ? <button type="button" className={s.btnQuiet} onClick={() => void retryPhoto(p.photo_id)}>Read now</button> : null}</td></tr>)}</tbody></table></div> : null}
          {unplaced.length ? <div><h4>Values from photographs that need your decision ({unplaced.length})</h4>
            <p className={s.sub}>These could not be placed on a meter safely (the meter is uncertain, ambiguous or already has a value, or the value could not be read). Choose the meter yourself and use the value, or discard it.</p>
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Values from photographs to place</caption><thead><tr><th>Read as</th><th>Notes</th><th>Meter</th><th className={s.num}>Value</th><th /></tr></thead>
              <tbody>{unplaced.map((it) => { const c = pick[it.item_id] ?? { meter: it.suggested_serial && !it.label_uncertain ? it.suggested_serial : '', value: numText(it.value) }; return <tr key={it.item_id}>
                <td>“{it.raw_label ?? '—'}”: {it.raw_value ?? '—'} <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">photo</a></td>
                <td>{it.note ?? ''}{it.association === 'ambiguous' ? ' The flat has more than one meter.' : ''}{it.association === 'uncertain_label' ? ' The label was not certain.' : ''}{it.association === 'none' ? ' No meter matches this label.' : ''}</td>
                <td><select className={s.select} aria-label={`Meter for ${it.raw_label ?? 'value'}`} value={c.meter} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, meter: e.target.value } }))}><option value="">Choose the meter…</option>{meters.map((m) => <option key={m.serial} value={m.serial}>{m.flat_no ? `Flat ${m.flat_no} · ` : ''}{m.serial}</option>)}</select></td>
                <td className={s.num}><input className={s.input} inputMode="decimal" aria-label={`Value for ${it.raw_label ?? 'value'}`} value={c.value} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, value: e.target.value } }))} /></td>
                <td><button type="button" className={s.btnQuiet} disabled={!c.meter || !c.value.trim()} onClick={() => place(it, c.meter, c.value.trim())}>Use in the grid</button> <button type="button" className={s.btnQuiet} onClick={() => void discard(it)}>Discard</button></td></tr> })}</tbody></table></div></div> : null}
        </details>
        <p role="status" className={s.sub} suppressHydrationWarning>{dirty ? 'Unsaved edits (kept in this browser only).' : version ? `Shared draft saved${savedAt ? ' ' + new Date(savedAt).toLocaleString() : ''} (version ${version}).` : 'No draft: the grid shows the readings entered so far.'} <button type="button" className={s.btnQuiet} disabled={busy || (!dirty && !version)} onClick={() => void saveDraft()}>Save draft</button></p>
        {draftMsg ? <p role="status" className={s.sub}>{draftMsg}</p> : null}
        {restored ? <p role="status" className={s.sub}>{restored} unsaved reading{restored === 1 ? '' : 's'} from your earlier session {restored === 1 ? 'was' : 'were'} restored. Nothing is entered until you check and confirm.</p> : null}
        {skipped ? <p role="status" className={s.sub}>{skipped} unsaved reading{skipped === 1 ? ' was' : 's were'} not restored because the reading changed since you typed {skipped === 1 ? 'it' : 'them'} (someone else entered it). The current reading is shown.</p> : null}
        {msg ? <p role="status" className={s.sub}>{msg}</p> : null}
      </div>
      <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Meter readings to enter</caption>
        <thead><tr><th>Flat</th><th>Meter</th><th className={s.num}>Closing reading</th><th>Estimate</th><th>Source</th><th>Check</th></tr></thead>
        <tbody>{slice.map(({ r, i }, pos) => { const c = checked.get(String(apiIndex.get(i))); return (
          <tr key={i}>
            <td>{r.flat_no || '—'}</td><td>{r.serial}</td>
            <td className={s.num}><input id={`bulk-closing-${pos}`} className={s.input} inputMode="decimal" aria-label={`Closing reading, flat ${r.flat_no || r.serial}`} value={r.closing} onChange={(e) => set(i, { closing: e.target.value })} onKeyDown={(e) => nav(e, 'closing', pos)} onPaste={(e) => pasteCells(e, pos)} aria-invalid={c?.status === 'error' || undefined} /></td>
            <td><label className={s.check}><input type="checkbox" checked={r.estimated} onChange={(e) => set(i, { estimated: e.target.checked })} aria-label={`Estimated reading, flat ${r.flat_no || r.serial}`} /> Estimate</label>{r.estimated ? <input id={`bulk-note-${pos}`} className={s.input} aria-label="Reason for the estimate" placeholder="Reason" value={r.note} onChange={(e) => set(i, { note: e.target.value })} onKeyDown={(e) => nav(e, 'note', pos)} /> : null}</td>
            <td>{r.item && itemOf.get(r.item) ? (() => { const it = itemOf.get(r.item!)!; return <div><StatusBadge tone="info">Photograph</StatusBadge> <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">view original</a><div className={s.sub}>Read as “{it.raw_value ?? '—'}” for “{it.raw_label ?? '—'}”.{it.note ? ' ' + it.note : ''}</div>
              {it.decimal_suspect && it.alt_value !== null ? <button type="button" className={s.btnQuiet} onClick={() => set(i, { closing: numText(it.alt_value), reviewed: false })}>Use {numText(it.alt_value)} instead</button> : null}
              {needsReview(it) ? <label className={s.check}><input type="checkbox" checked={!!r.reviewed} onChange={(e) => set(i, { reviewed: e.target.checked })} aria-label={`Checked against the photograph, flat ${r.flat_no || r.serial}`} /> I checked this against the photograph</label> : null}</div> })() : null}</td>
            <td>{c ? <><StatusBadge tone={c.status === 'ok' ? 'ok' : c.status === 'warning' ? 'warn' : 'bad'}>{c.status === 'ok' ? `Used ${c.consumption}` : c.status === 'warning' ? 'Check' : 'Fix'}</StatusBadge>{c.messages.map((m, k) => <div key={k} className={s.sub}>{m}</div>)}</> : null}</td>
          </tr>) })}</tbody></table></div>
      <div className={s.toolbar}><button type="button" className={s.btnQuiet} disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</button><span>Page {cur + 1} of {pages} · {view.length} rows</span><button type="button" className={s.btnQuiet} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</button></div>
      <div className={s.actions}>
        <button type="button" className={s.btn} disabled={busy} onClick={() => void call(false)}>{busy ? 'Working…' : 'Check the readings'}</button>
        {rep ? <span role="status"><StatusBadge tone={nErr ? 'bad' : nWarn ? 'warn' : 'ok'}>{rep.ok} fine · {nWarn} to confirm · {nErr} to fix{dirty ? ' (changed since the check)' : ''}</StatusBadge></span> : null}
      </div>
      {rep && rep.still_missing.length > 0 ? <p className={s.sub}>No reading yet for: {rep.still_missing.map((m) => m.flat_no ? `${m.flat_no} (${m.serial})` : `${m.serial} (${m.scope})`).join(', ')}.</p> : null}
      {rep && nWarn > 0 && nErr === 0 ? <label className={s.check}><input type="checkbox" checked={confirmWarn} onChange={(e) => setConfirmWarn(e.target.checked)} /> I have reviewed the {nWarn} warning{nWarn === 1 ? '' : 's'} above and these readings are right.</label> : null}
      <div className={s.actions}><button type="button" className={s.btn} disabled={!canCommit || busy} onClick={() => dlg.current?.showModal()}>Enter all readings</button></div>
      <dialog ref={dlg} className={s.dialog} aria-label="Enter all readings"><p>Enter {toApiRows(rows, defaultDate).length} readings for {month.slice(0, 7)}? They are entered together; the month&apos;s water billing then has to be prepared again.</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={s.btn} onClick={() => { dlg.current?.close(); void call(true) }}>Enter all readings</button></div></dialog>
    </div>
  )
}

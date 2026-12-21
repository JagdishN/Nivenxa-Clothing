'use client'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, readFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { emptyRow, fromApiRows, isPending, parseDelimited, rowKey, rowsFromTable, toApiRows, type ReadingRow } from '@/lib/living/readingText'
import { afterEntered, compareKept, keptKey, putBack, readKept, unsavedRows, writeKept, type Conflict } from '@/lib/living/readingDraft'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { buttonClass } from '@/app/living/_ui/Button'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import s from '@/app/living/_ui/ui.module.scss'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { WATER, readingCheckText } from '@/app/living/_ui/text/water'
import { LOCALE } from '@/app/living/_ui/i18n'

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
export default function BulkReadings({ today: today0, userId, apartmentId, month, meters, photos: photos0 = [], items: items0 = [], draft: draft0 = null, draftUnread = false }: { today: string; userId: string; apartmentId: string; /** the shared draft could not be read: it is not "no draft" */ draftUnread?: boolean; month: string; meters: MeterLine[]; photos?: PhotoLine[]; items?: PhotoItem[]; draft?: DraftInit | null }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(WATER), lang = useLang(), errText = useErrorText()
  const rc = (m: string) => readingCheckText(m, t)
  const probText = (m: string) => { const x = m.match(/^Only the first (\d+) rows were read\.$/); return x ? t('onlyFirst', { n: x[1] }) : m }
  const [today] = useState(today0)   // the apartment's day when the page was opened; the database checks every date again
  const KEPT = keptKey(userId, apartmentId, month)
  // what the database holds, then the SHARED DRAFT (server-side, resumable on any authorised device) on top of it: a draft row is applied only onto the SAME reading it was typed over, so a draft can never overwrite a newer confirmed reading
  const init = useMemo(() => {
    const base: ReadingRow[] = meters.map((m) => ({ ...emptyRow(), serial: m.serial, flat_no: m.flat_no, closing: m.closing, expected: m.closing }))
    let applied = 0, stale = 0; const shared = new Map<string, string>()
    if (draft0) for (const d of fromApiRows(draft0.rows)) {
      const j = base.findIndex((b) => rowKey(b) === rowKey(d) || (d.serial && b.serial.toLowerCase() === d.serial.toLowerCase()) || (!d.serial && d.flat_no && base.filter((x) => x.flat_no.toLowerCase() === d.flat_no.toLowerCase()).length === 1 && b.flat_no.toLowerCase() === d.flat_no.toLowerCase()))
      if (j < 0 || (d.expected ?? '') !== (base[j].expected ?? '')) { stale++; continue }
      base[j] = { ...base[j], closing: d.closing, date: d.date, estimated: d.estimated, note: d.note, ...(d.item ? { item: d.item } : {}), ...(d.reviewed ? { reviewed: true } : {}) }; shared.set(rowKey(base[j]), d.closing); applied++
    }
    return { base, shared, applied, stale }
  }, [meters, draft0])
  const [rows, setRows] = useState<ReadingRow[]>(() => init.base)
  const [version, setVersion] = useState(draft0?.version ?? 0), [savedAt, setSavedAt] = useState<string | null>(draft0?.updated_at ?? null), [draftMsg, setDraftMsg] = useState<string | null>(init.applied || init.stale ? t('draftResumed', { a: init.applied }) + (init.stale ? ' ' + t('draftStale', { n: init.stale }) : '') : null)
  const [photos, setPhotos] = useState<PhotoLine[]>(photos0), [pitems, setPitems] = useState<PhotoItem[]>(items0), [jobs, setJobs] = useState<Job[]>([]), [placed, setPlaced] = useState(false)
  const [pick, setPick] = useState<Record<string, { meter: string; value: string }>>({})
  const [restored, setRestored] = useState(0), [conflicts, setConflicts] = useState<Conflict[]>([]), [hydrated, setHydrated] = useState(false) /* until then nothing can be typed: it would be lost when the page takes over */, [notKept, setNotKept] = useState(false)
  // what a reload would show: the saved readings with the shared draft on top (null = the shared draft could not be read). Everything in the grid that differs from it is unsaved
  const [base, setBase] = useState<ReadonlyMap<string, ReadingRow>>(() => new Map(init.base.map((r) => [rowKey(r), r]))), [shared, setShared] = useState<ReadonlyMap<string, string> | null>(() => (draftUnread ? null : init.shared))
  const [defaultDate, setDefaultDate] = useState(today), [q, setQ] = useState(''), [page, setPage] = useState(0), [filter, setFilter] = useState<'all' | 'problems'>('all')
  const [rep, setRep] = useState<Report | null>(null), [changed, setChanged] = useState(false), [busy, setBusy] = useState(false), [confirmWarn, setConfirmWarn] = useState(false), [paste, setPaste] = useState(''), [msg, setMsg] = useState<string | null>(null)
  const dlg = useRef<HTMLDialogElement>(null)
  // two different things: `dirty` = entries not saved in the shared draft or entered; `changed` = entries changed since the last check. Checking saves nothing, and saving a draft checks nothing.
  const rowsNow = useRef(rows); useEffect(() => { rowsNow.current = rows }, [rows])
  const edits = useRef(0), touch = () => { edits.current++; setChanged(true) }
  const unsaved = useMemo(() => unsavedRows(rows, base, shared, defaultDate), [rows, base, shared, defaultDate]), dirty = Object.keys(unsaved).length > 0
  // unsaved entries survive a reload, a closed tab, an ended session and a failed save: they are kept in this browser, per person, apartment and month, until they are saved or entered (see lib/living/readingDraft.ts).
  // They come back ONCE, when the page opens: by themselves over the same reading and the same shared draft, otherwise only when the person chooses (nothing is dropped without saying so)
  const ours = useRef(new Set<string>())
  useEffect(() => {
    if (hydrated) return
    const t = setTimeout(() => {      // after hydration, from the browser's own storage
      try {
        const kept = readKept(localStorage, KEPT)
        if (kept) {
          const c = compareKept(kept.rows, base, shared), back = (r: ReadingRow[]) => c.apply.reduce((x, [, m]) => putBack(x, m), r), date = c.apply.length && kept.date && kept.date <= today ? kept.date : defaultDate
          const open = unsavedRows(back(rowsNow.current), base, shared, date), n = c.apply.filter(([k]) => k in open).length
          ours.current = new Set([...c.done, ...c.apply.map(([k]) => k)]); setConflicts(c.conflicts)
          if (n) { setRows(back); setDefaultDate(date); setRestored(n) }
        }
      } catch { setNotKept(true) /* the browser refuses its storage: said on the page */ }
      setHydrated(true)
    }, 0)
    return () => clearTimeout(t)
  }, [hydrated, KEPT, base, shared, defaultDate, today])
  const keep = (mine: typeof unsaved, gone: Iterable<string>) => { try { writeKept(localStorage, KEPT, mine, gone, defaultDate); return true } catch { return false } }
  useEffect(() => {
    if (!hydrated) return      // never touch what is kept before it has been restored
    const gone = [...ours.current].filter((k) => !(k in unsaved)); if (!gone.length && !Object.keys(unsaved).length) return
    let ok = true; try { writeKept(localStorage, KEPT, unsaved, gone, defaultDate) } catch { ok = false }
    ours.current = new Set(Object.keys(unsaved))
    const t = setTimeout(() => setNotKept(!ok), 0); return () => clearTimeout(t)
  }, [unsaved, KEPT, hydrated, defaultDate])
  function decide(c: Conflict, useMine: boolean) {
    setConflicts((x) => x.filter((y) => y.key !== c.key))
    if (useMine) { setRows((x) => putBack(x, c.mine)); touch(); setRep(null) } else keep(unsaved, [c.key])
  }
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault() }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h) }, [dirty])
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
  const set = (i: number, p: Partial<ReadingRow>) => { setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r))); touch() }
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
    touch(); setRep(null)
    return dupes
  }
  function applyPaste() { const { rows: inc, problems } = rowsFromTable(parseDelimited(paste)); const d = merge(inc); setMsg(`${t('pastedN', { n: inc.length })}${d ? ' ' + t('dupes', { n: d }) : ''}${problems.length ? ' ' + problems.map(probText).join(' ') : ''}`); setPaste('') }
  async function upload(file: File) { setBusy(true); const r = await uploadFinanceFile<{ rows: ReadingRow[]; problems: string[]; report: Report | null }>(`apartments/${apartmentId}/readings/parse`, file, { month }); setBusy(false); if (!r.ok) { notify('bad', errText(r)); return } const d = merge(r.data.rows); const p = r.data.report; setMsg(`${t('sheetN', { n: r.data.rows.length, file: file.name })}${d ? ' ' + t('dupes', { n: d }) : ''}${p ? ' ' + t('sheetCheck', { ok: p.ok, w: p.warnings, e: p.errors }) : ''}${r.data.problems.length ? ' ' + r.data.problems.map(probText).join(' ') : ''}`) }
  async function call(commit: boolean) {
    setBusy(true); const sentRows = rows, payload = toApiRows(rows, defaultDate), at = edits.current
    if (payload.length === 0) { setBusy(false); notify('bad', t('needOne')); return }
    const r = await (commit ? callFinance<Report>(CONFIRM, { month, rows: payload, confirmWarnings: confirmWarn }) : callFinance<Report>(A, { month, rows: payload })); setBusy(false)
    if (!r.ok) { notify('bad', commit && r.reason === 'network' ? t('commitUnknown') : errText(r)); return }
    setRep(r.data); setChanged(edits.current !== at)      // an entry typed while the check was running was not part of it
    if (commit) { if (r.data.committed) { notify('ok', t('enteredN', { n: payload.length })); const sent = sentRows.filter(isPending); setRows((x) => afterEntered(x, sent, defaultDate)); setBase((b) => new Map([...b, ...afterEntered(sent, sent, defaultDate).map((x) => [rowKey(x), x] as const)])); setShared((m) => m && new Map([...m].filter(([k]) => !sent.some((x) => rowKey(x) === k)))); setRep(null); setConfirmWarn(false); void reloadEvidence(); void afterCommit(); router.refresh() } else notify('bad', t('notEntered')) }
  }
  // ── shared draft ──
  async function saveDraft() {
    setBusy(true); const sent = rows.filter(isPending), payload = toApiRows(rows, defaultDate)
    const r = payload.length ? await callFinance<{ version: number }>(`${ROOT}/${BATCH_OPS}/reading-draft-save`, { month, rows: payload, expectedVersion: version }) : await callFinance<unknown>(`${ROOT}/${BATCH_OPS}/reading-draft-discard`, { month, expectedVersion: version })
    setBusy(false)
    if (!r.ok) { setDraftMsg(r.reason === 'state_not_allowed' || /someone else/i.test(r.explanation ?? r.message) ? t('draftConflict') : errText(r)); return }
    const v = payload.length ? (r.data as { version: number }).version : 0; setVersion(v); setSavedAt(new Date().toISOString())
    setShared(new Map(sent.map((x) => [rowKey(x), x.closing]))); setBase((b) => new Map([...[...b].map(([k, x]) => [k, isPending(x) ? { ...emptyRow(), serial: x.serial, flat_no: x.flat_no, closing: x.expected ?? '', expected: x.expected } : x] as const), ...sent.map((x) => [rowKey(x), { ...x, date: x.date || defaultDate }] as const)]))
    setDraftMsg(payload.length ? t('draftSaved', { v }) : t('draftRemoved'))
  }
  async function afterCommit() {      // the batch (every pending row) is now entered: the shared draft has nothing left to keep
    if (version === 0 || draftUnread) return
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
    setJob(key, { state: 'reading', detail: t('readingPhoto'), photoId })
    const r = await callFinance<{ status: string; items: number; error?: string; cached: boolean }>(`${ROOT}/readings/photos/${photoId}/extract`, { retry })
    if (!r.ok) { setJob(key, { state: 'failed', detail: errText(r) }); return }
    if (r.data.status === 'extracted') setJob(key, { state: 'done', detail: t('valuesFound', { n: r.data.items }) + (r.data.cached ? ' ' + t('alreadyRead') : '') })
    else setJob(key, { state: 'failed', detail: r.data.error ?? t('cannotRead') })
  }
  async function addPhotos(files: File[]) {
    const ok = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type) && f.size > 0 && f.size <= 10 * 1024 * 1024), refused = files.length - ok.length
    if (refused) setMsg(t('refusedFiles', { n: refused }))
    if (!ok.length) return
    const base = Date.now(); setJobs((j) => [...j, ...ok.map((f, k) => ({ key: base + k, name: f.name, state: 'waiting' as const, detail: t('j_waiting') }))])
    let next = 0
    const worker = async () => { for (;;) { const k = next++; if (k >= ok.length) return; const key = base + k, file = ok[k]
      setJob(key, { state: 'uploading', detail: t('uploading') })
      const up = await uploadFinanceFile<{ photoId: string; duplicate: boolean; status: string }>(`${ROOT}/readings/photos`, file, { month })
      if (!up.ok) { setJob(key, { state: 'failed', detail: errText(up) }); continue }
      if (up.data.duplicate) { setJob(key, { state: 'duplicate', detail: up.data.status === 'extracted' ? t('dupRead') : up.data.status === 'failed' ? t('dupFailed') : t('dupWaiting'), photoId: up.data.photoId }); continue }
      await extractOne(key, up.data.photoId, false) } }
    await Promise.all([worker(), worker()])      // two at a time: a progress list, one failure never stops the others
    await reloadEvidence(); setPlaced(false)
  }
  async function readWaiting() { for (const p of photos.filter((x) => x.status === 'uploaded')) { const k = Date.now() + Math.floor(Math.random() * 1000); setJobs((j) => [...j, { key: k, name: p.original_name ?? t('photoWord'), state: 'reading', detail: t('readingPhoto'), photoId: p.photo_id }]); await extractOne(k, p.photo_id, false) } await reloadEvidence(); setPlaced(false) }
  async function retryPhoto(photoId: string, key?: number) {
    const k = key ?? Date.now(); if (key === undefined) setJobs((j) => [...j, { key: k, name: photos.find((p) => p.photo_id === photoId)?.original_name ?? t('photoWord'), state: 'reading', detail: t('readingPhoto'), photoId }])
    await extractOne(k, photoId, true); await reloadEvidence(); setPlaced(false)
  }
  /** Put a photograph value into the grid row of a meter. The row then carries the evidence (item) and is checked and confirmed like any other. Never done for an uncertain meter: the user names it. */
  function place(it: PhotoItem, serial: string, value: string) {
    setRows((cur) => cur.map((r) => (r.serial.toLowerCase() === serial.toLowerCase() ? { ...r, closing: value, item: it.item_id, reviewed: false, date: r.date || '' } : r))); touch(); setRep(null)
  }
  const unplaced = pitems.filter((i) => !rows.some((r) => r.item === i.item_id))
  useEffect(() => {      // values the photographs read with a certain, exact meter fill the grid for review (never uncertain ones)
    if (placed || pitems.length === 0) return
    const t = setTimeout(() => {
      const fill = (cur: ReadingRow[]) => { const used = new Set(cur.filter((r) => r.item).map((r) => r.item)); let next = cur; for (const it of pitems) { if (used.has(it.item_id) || !['exact_serial', 'exact_flat'].includes(it.association) || it.value === null || !it.suggested_serial) continue
        const j = next.findIndex((r) => r.serial.toLowerCase() === it.suggested_serial!.toLowerCase()); if (j < 0 || next[j].item || next[j].closing !== (next[j].expected ?? '')) continue
        next = next.map((r, k) => (k === j ? { ...r, closing: numText(it.value), item: it.item_id, reviewed: false } : r)); used.add(it.item_id) }
        return next }
      if (fill(rowsNow.current) !== rowsNow.current) { edits.current++; setChanged(true) }      // values placed from photographs are unsaved, unchecked entries like typed ones
      setRows(fill); setPlaced(true)
    }, 0)
    return () => clearTimeout(t)
  }, [pitems, placed])
  async function discard(it: PhotoItem) {
    const r = await callFinance<unknown>(`${ROOT}/${BATCH_OPS}/reading-photo-reject`, { itemId: it.item_id, reason: 'discarded by the reviewer' }); if (!r.ok) { notify('bad', errText(r)); return }
    if (rows.some((x) => x.item === it.item_id)) touch()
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
    setRows(next); touch()
  }
  const nErr = rep?.errors ?? 0, nWarn = rep?.warnings ?? 0
  const unreviewed = rows.filter((r) => isPending(r) && r.item && itemOf.get(r.item) && needsReview(itemOf.get(r.item)!) && !r.reviewed).length
  const canCommit = !!rep && !changed && nErr === 0 && (nWarn === 0 || confirmWarn) && !rep.locked && unreviewed === 0
  return (
    <div>
      <div className={s.panel}>
        <h2>{t('bulkTitle')}</h2>
        <p className={s.sub}>{t('bulkLead')}</p>
        <div className={s.toolbar}>
          <label>{t('readingDate')} <input className={s.input} type="date" readOnly={!hydrated} value={defaultDate} max={today} onChange={(e) => { setDefaultDate(e.target.value); touch() }} /></label>
          <label>{t('find')} <input className={s.input} value={q} placeholder={t('findPh')} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></label>
          <label>{t('show')} <select className={s.select} value={filter} onChange={(e) => { setFilter(e.target.value as 'all' | 'problems'); setPage(0) }}><option value="all">{t('allRows')}</option><option value="problems" disabled={!rep}>{t('problemRows')}</option></select></label>
          <label>{t('uploadSheet')} <input type="file" accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /></label>
        </div>
        <details><summary>{t('pasteTitle')}</summary>
          <p className={s.sub}>{t('pasteHint')}</p>
          <textarea className={s.input} readOnly={!hydrated} rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} aria-label={t('pasted')} style={{ width: '100%' }} />
          <div className={s.actions}><button type="button" className={buttonClass()} disabled={!paste.trim()} onClick={applyPaste}>{t('usePaste')}</button></div>
        </details>
        <details open={jobs.length > 0 || photos.length > 0 || unplaced.length > 0}><summary>{t('photosTitle', { n: photos.length })}</summary>
          <p className={s.sub}>{t('photosLead')}</p>
          <label>{t('addPhotos')} <input type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label={t('addPhotos')} onChange={(e) => { const fl = Array.from(e.target.files ?? []); e.target.value = ''; void addPhotos(fl) }} /></label>
          {jobs.length ? <div role="status" aria-label={t('photoProgress')}><p className={s.sub}>{t('processedN', { a: jobs.filter((j) => ['done', 'duplicate', 'failed'].includes(j.state)).length, b: jobs.length })}{jobs.some((j) => j.state === 'failed') ? ` · ${t('failedN', { n: jobs.filter((j) => j.state === 'failed').length })}` : ''}</p>
            <ul>{jobs.map((j) => <li key={j.key}>{j.name}: <StatusBadge tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'bad' : j.state === 'duplicate' ? 'warn' : 'info'}>{t(`j_${j.state}`)}</StatusBadge> {j.detail}{j.state === 'failed' && j.photoId ? <> <button type="button" className={buttonClass()} onClick={() => void retryPhoto(j.photoId!, j.key)}>{t('tryAgain')}</button></> : null}</li>)}</ul></div> : null}
          {photos.some((p) => p.status === 'uploaded') ? <p className={s.sub}>{t('storedNotRead', { n: photos.filter((p) => p.status === 'uploaded').length })} <button type="button" className={buttonClass()} onClick={() => void readWaiting()}>{t('readAll')}</button></p> : null}
          {photos.length ? <Table caption={t('photosAdded')} rows={photos} rowKey={(p) => p.photo_id} columns={[
            { key: 'p', label: t('photo'), render: (p) => <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${p.photo_id}`} target="_blank" rel="noreferrer">{p.original_name ?? t('photoWord')}</a> },
            { key: 's', label: t('status'), part: 'status', render: (p) => <><StatusBadge tone={p.status === 'extracted' ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status === 'extracted' ? t('p_extracted') : p.status === 'failed' ? t('p_failed') : p.status === 'uploaded' ? t('p_uploaded') : t('p_other')}</StatusBadge>{p.last_error && p.status === 'failed' ? <div className={s.sub}>{p.last_error}</div> : null}{p.status === 'uploaded' ? <div className={s.sub}>{t('storedHint')}</div> : null}</> },
            { key: 'v', label: t('values'), numeric: true, part: 'amount', render: (p) => t('entredOf', { a: Number(p.items_confirmed), b: Number(p.items) }) },
            { key: 'a', label: t('actions'), render: (p) => (p.status === 'failed' && p.attempts < 5 ? <button type="button" className={buttonClass()} onClick={() => void retryPhoto(p.photo_id)}>{t('tryAgain')}</button> : p.status === 'uploaded' ? <button type="button" className={buttonClass()} onClick={() => void retryPhoto(p.photo_id)}>{t('readNow')}</button> : null) },
          ]} /> : null}
          {unplaced.length ? <div><h3>{t('decideTitle', { n: unplaced.length })}</h3>
            <p className={s.sub}>{t('decideLead')}</p>
            <Table fields caption={t('decideTitle', { n: unplaced.length })} rows={unplaced.map((it) => ({ it, c: pick[it.item_id] ?? { meter: it.suggested_serial && !it.label_uncertain ? it.suggested_serial : '', value: numText(it.value) } }))} rowKey={({ it }) => it.item_id} columns={[
              { key: 'r', label: t('readAs'), render: ({ it }) => <>“{it.raw_label ?? '—'}”: {it.raw_value ?? '—'} <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">{t('photoLink')}</a></> },
              { key: 'n', label: t('notes'), render: ({ it }) => <>{it.note ?? ''}{it.association === 'ambiguous' ? ' ' + t('a_ambiguous') : ''}{it.association === 'uncertain_label' ? ' ' + t('a_uncertain') : ''}{it.association === 'none' ? ' ' + t('a_none') : ''}</> },
              { key: 'm', label: t('meter'), render: ({ it, c }) => <select className={s.select} aria-label={t('meterFor', { what: it.raw_label ?? t('value') })} value={c.meter} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, meter: e.target.value } }))}><option value="">{t('chooseMeter')}</option>{meters.map((m) => <option key={m.serial} value={m.serial}>{m.flat_no ? `${t('flatN', { n: m.flat_no })} · ` : ''}{m.serial}</option>)}</select> },
              { key: 'v', label: t('value'), numeric: true, render: ({ it, c }) => <input className={s.input} inputMode="decimal" aria-label={t('valueFor', { what: it.raw_label ?? t('value') })} value={c.value} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, value: e.target.value } }))} /> },
              { key: 'a', label: t('actions'), render: ({ it, c }) => <><button type="button" className={buttonClass()} disabled={!c.meter || !c.value.trim()} onClick={() => place(it, c.meter, c.value.trim())}>{t('useInGrid')}</button> <button type="button" className={buttonClass()} onClick={() => void discard(it)}>{t('discard')}</button></> },
            ]} /></div> : null}
        </details>
        <p role="status" className={s.sub} suppressHydrationWarning>{dirty ? t(notKept ? 'unsavedNotKept' : 'unsaved') : draftUnread ? t('draftUnread') : version ? t('draftSavedAt', { when: savedAt ? new Date(savedAt).toLocaleString(LOCALE[lang]) : '', v: version }) : t('noDraft')} <button type="button" className={buttonClass()} disabled={busy || draftUnread || (!dirty && !version)} onClick={() => void saveDraft()}>{t('saveDraft')}</button></p>
        {draftMsg ? <p role="status" className={s.sub}>{draftMsg}</p> : null}
        {restored ? <p role="status" className={s.sub}>{t('restored', { n: restored })}</p> : null}
        {draftUnread && dirty ? <p role="status" className={s.sub}>{t('draftUnread')}</p> : null}
        {conflicts.length ? <div role="group" aria-label={t('conflictsTitle')}><p role="status" className={s.sub}>{conflicts.some((c) => c.kind === 'saved') ? t('skipped', { n: conflicts.filter((c) => c.kind === 'saved').length }) + ' ' : ''}{conflicts.some((c) => c.kind === 'draft') ? t('skippedDraft', { n: conflicts.filter((c) => c.kind === 'draft').length }) + ' ' : ''}{t('conflictsLead')}</p>
          <ul>{conflicts.map((c) => { const f = c.mine.flat_no || c.mine.serial; return <li key={c.key}>{t(c.kind === 'saved' ? 'conflictSaved' : 'conflictDraft', { f, mine: c.mine.closing || '—', now: c.current || '—' })} <button type="button" className={buttonClass()} aria-label={t('useMineFor', { f })} onClick={() => decide(c, true)}>{t('useMine')}</button> <button type="button" className={buttonClass()} aria-label={t('keepCurrentFor', { f })} onClick={() => decide(c, false)}>{t('keepCurrent')}</button></li> })}</ul></div> : null}
        {msg ? <p role="status" className={s.sub}>{msg}</p> : null}
      </div>
      <Table fields caption={t('gridCaption')} rows={slice.map(({ r, i }, pos) => ({ r, i, pos, c: checked.get(String(apiIndex.get(i))) }))} rowKey={({ i }) => String(i)} columns={[
        { key: 'f', label: t('flat'), render: ({ r }) => r.flat_no || '—' },
        { key: 'm', label: t('meter'), render: ({ r }) => r.serial },
        { key: 'c', label: t('closingReading'), numeric: true, render: ({ r, i, pos, c }) => <input id={`bulk-closing-${pos}`} className={s.input} inputMode="decimal" aria-label={t('closingFor', { f: r.flat_no || r.serial })} readOnly={!hydrated} value={r.closing} onChange={(e) => set(i, { closing: e.target.value })} onKeyDown={(e) => nav(e, 'closing', pos)} onPaste={(e) => pasteCells(e, pos)} aria-invalid={c?.status === 'error' || undefined} /> },
        { key: 'e', label: t('estimate'), render: ({ r, i, pos }) => <><label className={s.check}><input type="checkbox" disabled={!hydrated} checked={r.estimated} onChange={(e) => set(i, { estimated: e.target.checked })} aria-label={t('estimateFor', { f: r.flat_no || r.serial })} /> {t('estimate')}</label>{r.estimated ? <input id={`bulk-note-${pos}`} className={s.input} aria-label={t('estimateWhy')} readOnly={!hydrated} placeholder={t('reason')} value={r.note} onChange={(e) => set(i, { note: e.target.value })} onKeyDown={(e) => nav(e, 'note', pos)} /> : null}</> },
        { key: 's', label: t('source'), render: ({ r, i }) => (r.item && itemOf.get(r.item) ? (() => { const it = itemOf.get(r.item!)!; return <div><StatusBadge tone="info">{t('photo')}</StatusBadge> <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">{t('viewOriginal')}</a><div className={s.sub}>{t('readAsFor', { v: it.raw_value ?? '—', l: it.raw_label ?? '—' })}{it.note ? ' ' + it.note : ''}</div>
              {it.decimal_suspect && it.alt_value !== null ? <button type="button" className={buttonClass()} onClick={() => set(i, { closing: numText(it.alt_value), reviewed: false })}>{t('useInstead', { v: numText(it.alt_value) })}</button> : null}
              {needsReview(it) ? <label className={s.check}><input type="checkbox" checked={!!r.reviewed} onChange={(e) => set(i, { reviewed: e.target.checked })} aria-label={t('checkedFor', { f: r.flat_no || r.serial })} /> {t('iChecked')}</label> : null}</div> })() : null) },
        { key: 'k', label: t('check'), part: 'status', render: ({ c }) => (c ? <><StatusBadge tone={c.status === 'ok' ? 'ok' : c.status === 'warning' ? 'warn' : 'bad'}>{c.status === 'ok' ? t('usedN', { n: String(c.consumption) }) : c.status === 'warning' ? t('toCheck') : t('toFix')}</StatusBadge>{c.messages.map((m, k) => <div key={k} className={s.sub}>{rc(m)}</div>)}</> : null) },
      ]} />
      <div className={s.toolbar}><button type="button" className={buttonClass()} disabled={cur === 0} onClick={() => setPage(cur - 1)}>{t('previous')}</button><span>{t('pageOfRows', { a: cur + 1, b: pages, n: view.length })}</span><button type="button" className={buttonClass()} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>{t('next')}</button></div>
      <div className={s.actions}>
        <button type="button" className={buttonClass(canCommit ? 'secondary' : 'primary')} disabled={busy} onClick={() => void call(false)}>{busy ? t('working') : t('checkBtn')}</button>
        {rep ? <span role="status"><StatusBadge tone={nErr ? 'bad' : nWarn ? 'warn' : 'ok'}>{t('summary', { ok: rep.ok, w: nWarn, e: nErr })}{changed ? ' ' + t('changedSince') : ''}</StatusBadge></span> : null}
      </div>
      {rep && rep.still_missing.length > 0 ? <p className={s.sub}>{t('stillMissing', { list: rep.still_missing.map((m) => m.flat_no ? `${m.flat_no} (${m.serial})` : `${m.serial} (${m.scope === 'common' ? t('sc_common') : t('sc_source')})`).join(', ') })}</p> : null}
      {rep && nWarn > 0 && nErr === 0 ? <label className={s.check}><input type="checkbox" checked={confirmWarn} onChange={(e) => setConfirmWarn(e.target.checked)} /> {t('confirmWarn', { n: nWarn })}</label> : null}
      <div className={s.actions}><button type="button" className={buttonClass(canCommit ? 'primary' : 'secondary')} disabled={!canCommit || busy} aria-haspopup="dialog" onClick={() => openModal(dlg.current)}>{t('enterAll')}</button></div>
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-label={t('enterAll')} aria-describedby="bulk-enter-effect"><p id="bulk-enter-effect">{t('enterAllEffect', { n: toApiRows(rows, defaultDate).length, month: monthText(month, lang) })}</p>
        <div className={s.actions}><button type="button" className={buttonClass()} data-initial-focus onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={buttonClass('primary')} onClick={(e) => { if (!isDeliberate(e)) return; dlg.current?.close(); void call(true) }}>{t('enterAll')}</button></div></dialog>
    </div>
  )
}

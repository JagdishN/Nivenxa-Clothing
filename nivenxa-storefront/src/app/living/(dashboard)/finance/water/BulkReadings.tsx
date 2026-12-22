'use client'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { callFinance, readFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { emptyRow, fromApiRows, isPending, parseDelimited, rowKey, rowsFromTable, toApiRows, type ReadingRow } from '@/lib/living/readingText'
import { afterEntered, compareKept, keptKey, putBack, readKept, unsavedRows, writeKept, type Conflict } from '@/lib/living/readingDraft'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import { buttonClass } from '@/app/living/_ui/Button'
import bs from '@/app/living/_ui/Button.module.scss'
import Dropdown from '@/app/living/_ui/Dropdown'
import Explain from '@/app/living/_ui/Explain'
import Icon, { type IconName } from '@/app/living/_ui/Icon'
import StepBar, { Locked, Why } from '@/app/living/_ui/StepBar'
import SubjectIcon from '@/app/living/_ui/SubjectIcon'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import s from '@/app/living/_ui/ui.module.scss'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { WATER, readingCheckShort, readingCheckText } from '@/app/living/_ui/text/water'
import { LOCALE } from '@/app/living/_ui/i18n'
import { BILLING } from '@/app/living/_ui/text/billing'
import { readinessText } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import ActionButton from '../ActionButton'
import { useStepMark } from '../billing/BillingClient'
import r from './BulkReadings.module.scss'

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
/** A point the step's readiness check reports (biz_billing_workspace). */
export interface StepItem { code: string; severity: 'blocker' | 'warning' | 'info'; message: string; flat_no?: string; serial?: string; fault_id?: string; count?: number; amount?: number; water_period_status?: string }
/** Step 2 of Prepare bills: where the reader is, how far the step is marked, and what its check reports. */
export interface StepInfo { where: string; name: string; marked: string | null; stale: boolean; blockers: number; items: StepItem[] }
type Mode = 'type' | 'paste' | 'upload' | 'photos'
type Source = 'typed' | 'pasted' | 'file'
const MODES: { id: Mode; icon: IconName }[] = [{ id: 'type', icon: 'keyboard' }, { id: 'paste', icon: 'clipboard' }, { id: 'upload', icon: 'upload' }, { id: 'photos', icon: 'camera' }]
/** One tile of "To fix": a meter or another point, and a short reason. `row`: the grid row it leads to; `mode`: the part of the card it opens instead. */
interface Tile { key: string; title: string; reason: string; row?: number; mode?: Mode; action?: ReactNode; tone: 'warn' | 'info' }

/** Bulk meter-reading entry. Every meter in service is a row: type or paste the closing readings (Excel and CSV paste, or upload a sheet), check them (the database validates every row and flags the odd ones), review the exceptions, and enter the whole batch at once. Nothing is entered until the batch is confirmed. */
export default function BulkReadings({ today: today0, userId, apartmentId, month, meters, photos: photos0 = [], items: items0 = [], draft: draft0 = null, draftUnread = false, step, lead, faultHref }: { today: string; userId: string; apartmentId: string; /** the shared draft could not be read: it is not "no draft" */ draftUnread?: boolean; month: string; meters: MeterLine[]; photos?: PhotoLine[]; items?: PhotoItem[]; draft?: DraftInit | null
  /** step 2 of Prepare bills: the row of the step under the tabs, and "To fix" from the step's check */ step?: StepInfo; /** what stands between the row of the step and the cards (the steps, notices) */ lead?: ReactNode; /** the page Meter faults opens */ faultHref?: string }) {
  const router = useRouter(); const { notify } = useToast(); const t = useT(WATER), tb = useT(BILLING), lang = useLang(), errText = useErrorText()
  const mark = useStepMark(apartmentId, month, 'meter_readings'), uid = useId()
  // which part of the card is open; the others are only hidden, so what was typed, pasted or chosen there is kept
  const [mode, setMode] = useState<Mode>('type'), [src, setSrc] = useState<Record<string, Source>>({}), [up, setUp] = useState<{ name: string; error: string | null } | null>(null)
  const msgBox = useRef<HTMLParagraphElement>(null), [toMsg, setToMsg] = useState(0), [toRow, setToRow] = useState<number | null>(null)
  const srcKey = (x: { serial: string; flat_no: string }) => (x.serial.trim() ? 's:' + x.serial.trim().toLowerCase() : 'f:' + x.flat_no.trim().toLowerCase())
  /** after a paste, a file or photographs were read: the list opens and the result message gets the focus */
  const showResult = () => { setMode('type'); setToMsg((n) => n + 1) }
  useEffect(() => { if (toMsg) msgBox.current?.focus() }, [toMsg])
  const rc = (m: string) => readingCheckText(m, t)
  const rcShort = (m: string) => readingCheckShort(m, t)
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
  const set = (i: number, p: Partial<ReadingRow>) => { if ('closing' in p && rows[i]) setSrc((m) => ({ ...m, [srcKey(rows[i])]: 'typed' })); setRows((x) => x.map((r, j) => (j === i ? { ...r, ...p } : r))); touch() }
  /** Fold pasted or uploaded rows into the grid. A row is matched to an existing one by serial number, or by flat number when that flat has exactly one row; a flat with several meters is never guessed (the row stays separate and the check names the ambiguity). Several incoming rows for the same meter are reported, the last one wins. */
  function merge(incoming: ReadingRow[], from: Source) {
    setSrc((m) => ({ ...m, ...Object.fromEntries(incoming.filter((n) => n.closing.trim()).map((n) => [srcKey(n), from])) }))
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
  function applyPaste() { const { rows: inc, problems } = rowsFromTable(parseDelimited(paste)); const d = merge(inc, 'pasted'); setMsg(`${t('pastedN', { n: inc.length })}${d ? ' ' + t('dupes', { n: d }) : ''}${problems.length ? ' ' + problems.map(probText).join(' ') : ''}${inc.some((x) => x.closing.trim()) ? ' ' + t('needCheckN', { n: inc.filter((x) => x.closing.trim()).length }) : ''}`); setPaste(''); showResult() }
  async function upload(file: File) {
    setBusy(true); setUp({ name: file.name, error: null }); const r = await uploadFinanceFile<{ rows: ReadingRow[]; problems: string[]; report: Report | null }>(`apartments/${apartmentId}/readings/parse`, file, { month }); setBusy(false)
    if (!r.ok) { const e = errText(r); setUp({ name: file.name, error: e }); notify('bad', e); return }
    const d = merge(r.data.rows, 'file'); const p = r.data.report
    setMsg(`${t('sheetN', { n: r.data.rows.length, file: file.name })}${d ? ' ' + t('dupes', { n: d }) : ''}${p ? ' ' + t('sheetCheck', { ok: p.ok, w: p.warnings, e: p.errors }) : r.data.rows.some((x) => String(x.closing ?? '').trim()) ? ' ' + t('needCheckN', { n: r.data.rows.filter((x) => String(x.closing ?? '').trim()).length }) : ''}${r.data.problems.length ? ' ' + r.data.problems.map(probText).join(' ') : ''}`); showResult()
  }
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
    if (p.ok) setPhotos(p.data); const pending = i.ok ? i.data.filter((x) => x.status === 'pending') : null; if (pending) setPitems(pending)
    return pending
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
    const found = await reloadEvidence(); setPlaced(false)
    if (found && found.length) { setMsg(t('photosReadN', { n: found.length, m: found.filter((i) => needsReview(i) || !['exact_serial', 'exact_flat'].includes(i.association) || i.value === null).length })); showResult() }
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
    setSrc((m) => ({ ...m, ...Object.fromEntries(lines.map((_, k) => slice[pos + k]).filter(Boolean).map((x) => [srcKey(x.r), 'pasted' as const])) }))
    setRows(next); touch()
  }
  const nErr = rep?.errors ?? 0, nWarn = rep?.warnings ?? 0
  const unreviewed = rows.filter((r) => isPending(r) && r.item && itemOf.get(r.item) && needsReview(itemOf.get(r.item)!) && !r.reviewed).length
  const canCommit = !!rep && !changed && nErr === 0 && (nWarn === 0 || confirmWarn) && !rep.locked && unreviewed === 0
  // ── how far the readings are: every figure from the grid, the check and the step's own readiness check ──
  const pendingN = toApiRows(rows, defaultDate).length
  const serials = new Set(meters.map((m) => m.serial.toLowerCase()))
  const meterRows = rows.map((x, i) => ({ x, i })).filter(({ x }) => serials.has(x.serial.toLowerCase()))
  const total = meters.length, entered = meterRows.filter(({ x }) => x.closing.trim() !== '').length
  const missing = meterRows.filter(({ x }) => x.closing.trim() === '')
  const nameOf = (x: { flat_no?: string | null; serial?: string | null }) => (x.flat_no ? t('flatN', { n: x.flat_no }) : x.serial ?? '')
  const rowFor = (it: StepItem) => { const k = it.serial ? rows.findIndex((x) => x.serial.toLowerCase() === it.serial!.toLowerCase()) : it.flat_no ? rows.findIndex((x) => x.flat_no.toLowerCase() === it.flat_no!.toLowerCase()) : -1; return k < 0 ? undefined : k }
  const estimateAt = new Map<number, StepItem>(); for (const it of step?.items ?? []) { const j = it.code === 'utility_estimate_available' && it.fault_id ? rowFor(it) : undefined; if (j !== undefined) estimateAt.set(j, it) }
  const applyEstimate = (it: StepItem) => <ActionButton link path={`apartments/${apartmentId}/ops/utility-fault/apply-estimate`} body={{ faultId: it.fault_id, month }} label={tb('applyEstimate')} />
  const tiles: Tile[] = []
  for (const { x, i } of missing) tiles.push({ key: `m${i}`, title: nameOf(x), reason: t('noReading'), row: i, tone: 'warn' })
  rows.forEach((x, i) => { const c = rep ? checked.get(String(apiIndex.get(i))) : undefined; if (c && c.status !== 'ok') tiles.push({ key: `c${i}`, title: nameOf(x), reason: c.messages.length ? rc(c.messages[0]) : t(c.status === 'error' ? 'toFix' : 'toCheck'), row: i, tone: 'warn' }) })
  rows.forEach((x, i) => { if (isPending(x) && x.item && itemOf.get(x.item) && needsReview(itemOf.get(x.item)!) && !x.reviewed) tiles.push({ key: `p${i}`, title: nameOf(x), reason: t('photoToReview'), row: i, tone: 'warn' }) })
  if (unplaced.length) tiles.push({ key: 'u', title: t('m_photos'), reason: t('toPlaceN', { n: unplaced.length }), mode: 'photos', tone: 'warn' })
  // the step's own check: a missing reading the list already shows is not repeated; every other point stays, in its own words
  ;(step?.items ?? []).forEach((it, n) => {
    const j = rowFor(it)
    if (['reading_missing', 'meter_reading_missing'].includes(it.code) && j !== undefined) return
    tiles.push({ key: `s${n}`, title: nameOf(it), reason: readinessText(it, lang, formatCurrency), row: j, action: it.code === 'utility_estimate_available' && it.fault_id && j === undefined ? applyEstimate(it) : undefined, tone: it.severity === 'info' ? 'info' : 'warn' })
  })
  const nFix = tiles.filter((x) => x.tone === 'warn').length
  const countText = nFix ? t('enteredFix', { a: entered, b: total, n: nFix }) : pendingN === 0 && entered === total ? t('allConfirmedN', { b: total }) : entered === total ? t('filledNotConfirmed', { a: entered, b: total }) : t('enteredOf', { a: entered, b: total })
  const draftText = dirty ? t(notKept ? 'unsavedNotKept' : 'unsaved') : draftUnread ? t('draftUnread') : version ? t('draftSavedAt', { when: savedAt ? new Date(savedAt).toLocaleString(LOCALE[lang]) : '', v: version }) : null
  // choosing a tile: the list opens, a filter that hides the row is cleared, and the cursor goes into the row's box
  function go(tile: Tile) {
    if (tile.mode) { setMode(tile.mode); return }
    if (tile.row === undefined) return
    setMode('type'); setQ(''); setFilter('all'); setPage(Math.floor(tile.row / PAGE)); setToRow(tile.row)
  }
  useEffect(() => {
    if (toRow === null) return
    const box = document.querySelector<HTMLInputElement>(`[data-row="${toRow}"] input[inputmode]`)
    if (box) { box.scrollIntoView({ block: 'center' }); box.focus() }
    const t = setTimeout(() => setToRow(null), 0); return () => clearTimeout(t)
  }, [toRow])

  // ── the buttons of the step: one primary, one secondary ──
  const complete = step?.marked === 'complete', whyId = `${uid}why`
  let why: string | null = null, primary: ReactNode = null, secondary: ReactNode
  // readings still missing and nothing typed to check: Check readings stays the main button, as before the redesign (with nothing typed it says to enter a reading and sends nothing);
  // Mark step complete cannot be used yet and waits in the list beside Save draft
  const checkFirst = !!step && !complete && pendingN === 0 && step.blockers > 0 && missing.length > 0
  if (!step || pendingN > 0 || checkFirst) {
    if (!rep || changed || pendingN === 0) primary = <button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void call(false)}>{busy ? t('working') : t('checkBtn')}</button>
    else {
      if (!canCommit && !busy) why = nErr ? (nErr === 1 ? t('whyErrorOne') : t('whyErrors', { n: nErr })) : rep.locked ? t('whyLocked') : unreviewed ? t('whyReview', { n: unreviewed }) : nWarn && !confirmWarn ? t('whyWarn', { n: nWarn }) : null
      primary = <button type="button" className={buttonClass('primary')} disabled={!canCommit || busy} aria-haspopup="dialog" aria-describedby={why ? whyId : undefined} onClick={() => openModal(dlg.current)}>{!canCommit ? <Locked /> : null}{t('enterAll')}</button>
    }
  } else if (!complete || step.stale) {
    if (complete) why = tb('staleAfterMark')
    else if (step.blockers > 0) why = missing.length ? (missing.length === 1 ? t('whyNoReadingOne') : t('whyNoReading', { n: missing.length })) : step.blockers === 1 ? tb('resolveFirstOne') : tb('resolveFirst', { n: step.blockers })
    primary = <button type="button" className={buttonClass('primary')} disabled={mark.busy || step.blockers > 0} aria-describedby={why ? whyId : undefined} onClick={() => void mark.set('complete')}>{step.blockers > 0 ? <Locked /> : null}{complete ? tb('confirmComplete') : tb('markComplete')}</button>
  }
  if (step && complete && pendingN === 0) secondary = <button type="button" className={buttonClass()} disabled={mark.busy} onClick={() => void mark.set('reset')}>{tb('reopen')}</button>
  else {
    const draftOff = busy || draftUnread || (!dirty && !version)
    const save = <button type="button" className={buttonClass()} disabled={draftOff} onClick={() => void saveDraft()}>{t('saveDraft')}</button>
    secondary = !step ? save : (
      <span className={bs.split} data-split>{save}
        <Dropdown options={[{ id: 'draft', label: t('saveDraft'), hint: t('saveDraftHint'), disabled: draftOff },
          complete ? { id: 'reopen', label: tb('reopen'), hint: t('reopenHint'), disabled: mark.busy } : { id: 'progress', label: tb('saveProgress'), hint: t('saveProgressHint'), disabled: mark.busy || step.marked === 'in_progress' },
          ...(checkFirst ? [{ id: 'complete', label: tb('markComplete'), hint: missing.length === 1 ? t('whyNoReadingOne') : t('whyNoReading', { n: missing.length }), disabled: true }] : [])]}
          active={null} align="end" onPick={(id) => { if (id === 'draft') void saveDraft(); else void mark.set(id === 'reopen' ? 'reset' : 'in_progress') }}
          className={`${buttonClass()} ${bs.arrow}`} name={t('saveDraft')} aria-label={t('moreSave')} />
      </span>)
  }
  const actions = <>{why ? <Why id={whyId}>{why}</Why> : null}{secondary}{primary}</>

  // ── the parts of the card ──
  const example = (
    <div className={r.example}><p className={r.colsTitle}>{t('columns')}</p>
      <table><thead><tr><th scope="col">{t('flat')}</th><th scope="col">{t('closingReading')}</th><th scope="col">{t('dateOptional')}</th></tr></thead>
        <tbody><tr><td>101</td><td>249</td><td>{today}</td></tr><tr><td>102</td><td>262</td><td>{today}</td></tr></tbody></table></div>
  )
  const stepsList = (a: string, b: string, c: string) => <ol className={r.steps}><li>{a}</li><li>{b}</li><li>{c}</li></ol>
  const check = (x: ReadingRow, i: number, c: Checked | undefined) => (
    <>
      {c ? <><StatusBadge tone={c.status === 'ok' ? 'ok' : c.status === 'warning' ? 'warn' : 'bad'}>{c.status === 'ok' ? <><Icon name="check" size={14} /> {t('usedN', { n: String(c.consumption) })}</> : c.status === 'warning' ? t('toCheck') : t('toFix')}</StatusBadge>{c.messages.map((m, k) => <div key={k} className={r.reason} title={rc(m)}>{rcShort(m)}</div>)}</>
        : x.closing.trim() === '' && serials.has(x.serial.toLowerCase()) ? <span className={r.noReading}>{t('noReading')}</span> : null}
      {x.item && itemOf.get(x.item) && needsReview(itemOf.get(x.item)!) ? <label className={s.check}><input type="checkbox" checked={!!x.reviewed} onChange={(e) => set(i, { reviewed: e.target.checked })} aria-label={t('checkedFor', { f: x.flat_no || x.serial })} /> {t('reviewed')}</label> : null}
      {estimateAt.has(i) ? <div>{applyEstimate(estimateAt.get(i)!)}</div> : null}
    </>
  )
  const source = (x: ReadingRow, i: number) => {
    const it = x.item ? itemOf.get(x.item) : undefined
    if (it) return <div><StatusBadge tone="info">{t('photo')}</StatusBadge> <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">{t('viewOriginal')}</a><div className={r.reason}>{t('readAsFor', { v: it.raw_value ?? '—', l: it.raw_label ?? '—' })}{it.note ? ' ' + it.note : ''}</div>
      {it.decimal_suspect && it.alt_value !== null ? <button type="button" className={buttonClass('text')} onClick={() => set(i, { closing: numText(it.alt_value), reviewed: false })}>{t('useInstead', { v: numText(it.alt_value) })}</button> : null}</div>
    const k = src[srcKey(x)], drafted = shared?.get(rowKey(x))
    const word = k && isPending(x) ? t(`src_${k}`) : drafted !== undefined && drafted === x.closing && isPending(x) ? t('src_draft') : x.closing.trim() !== '' && x.closing === (x.expected ?? '') ? t('src_saved') : ''
    return word ? <span className={r.source}>{word}</span> : null
  }
  const notices = (
    <>
      {draftMsg ? <p role="status" className={draftMsg === t('draftConflict') ? r.warn : r.note}>{draftMsg}</p> : null}
      {conflicts.length ? <div role="group" aria-label={t('conflictsTitle')} className={r.warn}><p role="status">{conflicts.some((c) => c.kind === 'saved') ? t('skipped', { n: conflicts.filter((c) => c.kind === 'saved').length }) + ' ' : ''}{conflicts.some((c) => c.kind === 'draft') ? t('skippedDraft', { n: conflicts.filter((c) => c.kind === 'draft').length }) + ' ' : ''}{t('conflictsLead')}</p>
        <ul>{conflicts.map((c) => { const f = c.mine.flat_no || c.mine.serial; return <li key={c.key}>{t(c.kind === 'saved' ? 'conflictSaved' : 'conflictDraft', { f, mine: c.mine.closing || '—', now: c.current || '—' })} <button type="button" className={buttonClass('text')} aria-label={t('useMineFor', { f })} onClick={() => decide(c, true)}>{t('useMine')}</button> <button type="button" className={buttonClass('text')} aria-label={t('keepCurrentFor', { f })} onClick={() => decide(c, false)}>{t('keepCurrent')}</button></li> })}</ul></div> : null}
      {restored ? <p role="status" className={r.note}>{t('restored', { n: restored })}</p> : null}
      {draftUnread && dirty ? <p role="status" className={r.note}>{t('draftUnread')}</p> : null}
      {msg ? <p role="status" className={r.note} ref={msgBox} tabIndex={-1}>{msg}</p> : null}
      {rep ? <div className={r.resultRow}><p role="status" className={r.result}><StatusBadge tone={nErr ? 'bad' : nWarn ? 'warn' : 'ok'}>{t('summary', { ok: rep.ok, w: nWarn, e: nErr })}{changed ? ' ' + t('changedSince') : ''}</StatusBadge>
        {rep.still_missing.length > 0 ? <span className={r.reason}> {t('stillMissing', { list: rep.still_missing.map((m) => m.flat_no ? `${m.flat_no} (${m.serial})` : `${m.serial} (${m.scope === 'common' ? t('sc_common') : t('sc_source')})`).join(', ') })}</span> : null}</p>
        {!changed && pendingN > 0 ? <button type="button" className={buttonClass('text')} disabled={busy} onClick={() => void call(false)}>{t('checkBtn')}</button> : null}</div> : null}
    </>
  )
  const modeName = (m: Mode, short?: boolean) => t(short && (m === 'paste' || m === 'upload') ? `m_${m}Short` : `m_${m}`)
  const pickMode = (e: React.KeyboardEvent) => {
    const n = MODES.findIndex((m) => m.id === mode), to = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: MODES.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault(); const at = (to + MODES.length) % MODES.length; setMode(MODES[at].id); document.getElementById(`${uid}tab-${MODES[at].id}`)?.focus()
  }
  const panel = (m: Mode) => ({ id: `${uid}panel-${m}`, role: 'tabpanel', 'aria-labelledby': `${uid}tab-${m}`, hidden: mode !== m })

  const readings = (
    <section className={r.card} aria-labelledby={`${uid}h`}>
      <div className={r.head}>
        <SubjectIcon head subject="water" name="drop" />
        <div className={r.names}>
          <div className={r.titled}><h2 id={`${uid}h`} className={r.title}>{t('cardTitle')}</h2><Explain title={t('cardTitle')}><p>{t('cardHelp')}</p><p>{tb('faultNote')}</p></Explain></div>
          <p className={r.line} suppressHydrationWarning>{countText}{draftText ? ` · ${draftText}` : ''}</p>
        </div>
        <label className={r.date}><span>{t('readingDate')}</span><input className={s.input} type="date" readOnly={!hydrated} value={defaultDate} max={today} onChange={(e) => { setDefaultDate(e.target.value); touch() }} /></label>
      </div>
      {step ? null : <div className={r.ownActions} role="group" aria-label={t('cardTitle')}>{actions}</div>}
      {notices}
      <div className={r.tools}>
        <div className={r.switch} role="tablist" aria-label={t('modesLabel')} onKeyDown={pickMode}>
          {MODES.map((m) => <button key={m.id} id={`${uid}tab-${m.id}`} type="button" role="tab" aria-selected={mode === m.id} aria-controls={`${uid}panel-${m.id}`} tabIndex={mode === m.id ? 0 : -1} className={r.part} onClick={() => setMode(m.id)}>
            <Icon name={m.icon} size={18} /><span className={r.long}>{modeName(m.id)}</span><span className={r.short} aria-hidden="true">{modeName(m.id, true)}</span></button>)}
        </div>
        {mode === 'type' ? <div className={r.find}>
          <label className={r.search}><span className={s.sr}>{t('find')}</span><input className={s.input} value={q} placeholder={t('findFlat')} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></label>
          <label><span className={s.sr}>{t('show')}</span><select className={s.select} value={filter} onChange={(e) => { setFilter(e.target.value as 'all' | 'problems'); setPage(0) }}><option value="all">{t('allRows')}</option><option value="problems" disabled={!rep}>{t('problemRows')}</option></select></label>
        </div> : null}
      </div>

      <div className={r.body}>
        <div {...panel('type')} className={r.typePanel}>
          <div className={r.scroller}>
            <table className={r.grid}>
              <caption className={s.sr}>{t('gridCaption')}</caption>
              <thead><tr><th scope="col">{t('flat')}</th><th scope="col">{t('meter')}</th><th scope="col">{t('closingReading')}</th><th scope="col">{t('estimate')}</th><th scope="col">{t('source')}</th><th scope="col">{t('check')}</th></tr></thead>
              <tbody>{slice.map(({ r: x, i }, pos) => { const c = checked.get(String(apiIndex.get(i))), empty = x.closing.trim() === '' && serials.has(x.serial.toLowerCase())
                return <Fragment key={i}>
                  <tr data-row={i} data-missing={empty || undefined} data-bad={c && c.status !== 'ok' ? '' : undefined}>
                    <th scope="row" className={r.flat}>{x.flat_no || '—'}<span className={r.phoneMeter}>{x.serial}</span></th>
                    <td className={r.meter}>{x.serial}</td>
                    <td className={r.value}><input id={`bulk-closing-${pos}`} className={s.input} inputMode="decimal" aria-label={t('closingFor', { f: x.flat_no || x.serial })} readOnly={!hydrated} value={x.closing} onChange={(e) => set(i, { closing: e.target.value })} onKeyDown={(e) => nav(e, 'closing', pos)} onPaste={(e) => pasteCells(e, pos)} aria-invalid={c?.status === 'error' || undefined} /></td>
                    <td className={r.est}><label className={r.estLabel}><input type="checkbox" disabled={!hydrated} checked={x.estimated} onChange={(e) => set(i, { estimated: e.target.checked })} aria-label={t('estimateFor', { f: x.flat_no || x.serial })} /><span className={r.phoneOnly} aria-hidden="true">{t('estimate')}</span></label></td>
                    <td className={r.src}>{source(x, i)}</td>
                    <td className={r.chk}>{check(x, i, c)}</td>
                  </tr>
                  {x.estimated ? <tr className={r.sub}><td colSpan={6}><label><span>{t('estimateWhy')}</span><input id={`bulk-note-${pos}`} className={s.input} readOnly={!hydrated} placeholder={t('reason')} value={x.note} onChange={(e) => set(i, { note: e.target.value })} onKeyDown={(e) => nav(e, 'note', pos)} /></label></td></tr> : null}
                </Fragment> })}</tbody>
            </table>
          </div>
          {pages > 1 ? <div className={r.pager}><button type="button" className={buttonClass()} disabled={cur === 0} onClick={() => setPage(cur - 1)}>{t('previous')}</button><span>{t('pageOfRows', { a: cur + 1, b: pages, n: view.length })}</span><button type="button" className={buttonClass()} disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>{t('next')}</button></div> : null}
        </div>

        <div {...panel('paste')} className={r.two}>
          <div>{stepsList(t('pasteStep1'), t('pasteStep2'), t('pasteStep3'))}{example}</div>
          <div className={r.pasteSide}>
            <label htmlFor={`${uid}paste`} className={r.label}>{t('pasteHere')}</label>
            <textarea id={`${uid}paste`} className={`${s.input} ${r.pasteBox}`} readOnly={!hydrated} rows={5} value={paste} placeholder={`101\t249\t${today}`} onChange={(e) => setPaste(e.target.value)} />
            <button type="button" className={r.choose} disabled={!paste.trim()} onClick={applyPaste}><Icon name="check" size={18} />{t('usePaste')}</button>
          </div>
        </div>

        <div {...panel('upload')} className={r.two}>
          <div>{stepsList(t('upStep1'), t('upStep2'), t('upStep3'))}{example}</div>
          <div className={r.drop}>
            <span className={r.dropIcon}><Icon name="file" size={22} /></span>
            <p className={r.dropTitle}>{t('addFile')}</p>
            <p className={r.dropText} role="status">{t('fileTypes')} {busy && up && !up.error ? t('readingFile') : up ? t('chosenFile', { name: up.name }) : t('noFile')}</p>
            {up?.error ? <p className={r.dropError} role="alert">{up.error}</p> : null}
            <label className={r.choose}><input type="file" className={r.fileInput} accept=".xlsx,.csv,.tsv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} /><Icon name="upload" size={18} />{t('chooseFile')}</label>
          </div>
        </div>

        <div {...panel('photos')}>
          <div className={r.two}>
            <div>{stepsList(t('phStep1'), t('phStep2'), t('phStep3'))}<p className={r.keep}>{t('phNote')}</p></div>
            <div className={r.drop}>
              <span className={r.dropIcon}><Icon name="camera" size={22} /></span>
              <p className={r.dropTitle}>{t('addPhotosTitle')}</p>
              <p className={r.dropText}>{t('photoTypes')} {photos.length ? t('photosN', { n: photos.length }) : t('noPhotos')}</p>
              <label className={r.choose}><input type="file" multiple className={r.fileInput} accept="image/jpeg,image/png,image/webp" onChange={(e) => { const fl = Array.from(e.target.files ?? []); e.target.value = ''; void addPhotos(fl) }} /><Icon name="camera" size={18} />{t('choosePhotos')}</label>
              {jobs.length ? <div role="status" aria-label={t('photoProgress')} className={r.jobs}><p>{t('processedN', { a: jobs.filter((j) => ['done', 'duplicate', 'failed'].includes(j.state)).length, b: jobs.length })}{jobs.some((j) => j.state === 'failed') ? ` · ${t('failedN', { n: jobs.filter((j) => j.state === 'failed').length })}` : ''}</p>
                <ul>{jobs.map((j) => <li key={j.key}><span className={r.jobName}>{j.name}</span> <StatusBadge tone={j.state === 'done' ? 'ok' : j.state === 'failed' ? 'bad' : j.state === 'duplicate' ? 'warn' : 'info'}>{t(`j_${j.state}`)}</StatusBadge> {j.detail}{j.state === 'failed' && j.photoId ? <> <button type="button" className={buttonClass('text')} onClick={() => void retryPhoto(j.photoId!, j.key)}>{t('tryAgain')}</button></> : null}</li>)}</ul></div> : null}
            </div>
          </div>
          {photos.some((p) => p.status === 'uploaded') ? <p className={r.note}>{t('storedNotRead', { n: photos.filter((p) => p.status === 'uploaded').length })} <button type="button" className={buttonClass('text')} onClick={() => void readWaiting()}>{t('readAll')}</button></p> : null}
          {unplaced.length ? <div className={r.values}><h3>{t('decideTitle', { n: unplaced.length })}</h3><p className={r.reason}>{t('decideLead')}</p>
            <ul aria-label={t('decideTitle', { n: unplaced.length })}>{unplaced.map((it) => { const c = pick[it.item_id] ?? { meter: it.suggested_serial && !it.label_uncertain ? it.suggested_serial : '', value: numText(it.value) }
              return <li key={it.item_id}>
                <span className={r.readAs}>“{it.raw_label ?? '—'}”: {it.raw_value ?? '—'} <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${it.photo_id}`} target="_blank" rel="noreferrer">{t('photoLink')}</a>
                  <span className={r.reason}>{it.note ?? ''}{it.association === 'ambiguous' ? ' ' + t('a_ambiguous') : ''}{it.association === 'uncertain_label' ? ' ' + t('a_uncertain') : ''}{it.association === 'none' ? ' ' + t('a_none') : ''}</span></span>
                <select className={s.select} aria-label={t('meterFor', { what: it.raw_label ?? t('value') })} value={c.meter} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, meter: e.target.value } }))}><option value="">{t('chooseMeter')}</option>{meters.map((m) => <option key={m.serial} value={m.serial}>{m.flat_no ? `${t('flatN', { n: m.flat_no })} · ` : ''}{m.serial}</option>)}</select>
                <input className={`${s.input} ${r.valueBox}`} inputMode="decimal" aria-label={t('valueFor', { what: it.raw_label ?? t('value') })} value={c.value} onChange={(e) => setPick((p) => ({ ...p, [it.item_id]: { ...c, value: e.target.value } }))} />
                <span className={r.textActions}><button type="button" className={buttonClass('text')} disabled={!c.meter || !c.value.trim()} onClick={() => place(it, c.meter, c.value.trim())}>{t('useValue')}</button><button type="button" className={buttonClass('text')} onClick={() => void discard(it)}>{t('discard')}</button><button type="button" className={buttonClass('text')} onClick={() => void retryPhoto(it.photo_id)}>{t('readAgain')}</button></span>
              </li> })}</ul></div> : null}
          {photos.length ? <Table caption={t('photosAdded')} rows={photos} rowKey={(p) => p.photo_id} columns={[
            { key: 'p', label: t('photo'), render: (p) => <a href={`/api/v1/living/finance/${ROOT}/readings/photos/${p.photo_id}`} target="_blank" rel="noreferrer">{p.original_name ?? t('photoWord')}</a> },
            { key: 's', label: t('status'), part: 'status', render: (p) => <><StatusBadge tone={p.status === 'extracted' ? 'ok' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status === 'extracted' ? t('p_extracted') : p.status === 'failed' ? t('p_failed') : p.status === 'uploaded' ? t('p_uploaded') : t('p_other')}</StatusBadge>{p.last_error && p.status === 'failed' ? <div className={s.sub}>{p.last_error}</div> : null}{p.status === 'uploaded' ? <div className={s.sub}>{t('storedHint')}</div> : null}</> },
            { key: 'v', label: t('values'), numeric: true, part: 'amount', render: (p) => t('entredOf', { a: Number(p.items_confirmed), b: Number(p.items) }) },
            { key: 'a', label: t('actions'), render: (p) => (p.status === 'failed' && p.attempts < 5 ? <button type="button" className={buttonClass('text')} onClick={() => void retryPhoto(p.photo_id)}>{t('tryAgain')}</button> : p.status === 'uploaded' ? <button type="button" className={buttonClass('text')} onClick={() => void retryPhoto(p.photo_id)}>{t('readNow')}</button> : null) },
          ]} /> : null}
        </div>
      </div>
    </section>
  )

  const allDone = pendingN === 0 && entered === total
  const fix = (
    <aside className={r.fix} aria-labelledby={`${uid}fx`}>
      <div className={r.fixHead}>
        {tiles.length ? <SubjectIcon head subject="attention" name="bell" /> : <span className={r.okIcon} aria-hidden="true"><Icon name="check" size={22} /></span>}
        <h2 id={`${uid}fx`} className={r.title}>{tiles.length ? t('fxTitle') : allDone ? t('doneTitle') : t('readyTitle')}</h2>
        {tiles.length ? <span className={r.count}>{tiles.every((x) => x.row !== undefined) ? (tiles.length === 1 ? t('fxMeterOne') : t('fxMeters', { n: tiles.length })) : tiles.length === 1 ? t('fxItemOne') : t('fxItems', { n: tiles.length })}</span> : null}
      </div>
      <div className={r.fixBody}>
        {tiles.length ? <>
          <p className={r.fixLead}>{t('fxLead')}</p>
          <ul className={r.tiles}>{tiles.map((x) => {
            const inner = <>{x.title ? <strong>{x.title}</strong> : null}<span>{x.reason}</span></>, wide = !x.title || x.reason.length > 22 || x.title.length > 14 || !!x.action
            return <li key={x.key} data-wide={wide || undefined} data-tone={x.tone}>{x.row !== undefined || x.mode ? <button type="button" className={r.tile} onClick={() => go(x)}>{inner}</button> : <div className={r.tile}>{inner}{x.action}</div>}</li>
          })}</ul></>
          : <p className={r.fixLead}>{allDone ? (complete ? t('doneComplete') : step ? t('doneText', { month: monthText(month, lang) }) : t('doneTextPlain')) : canCommit ? t('readyText', { n: pendingN, month: monthText(month, lang) }) : t('readyCheckFirst', { n: pendingN })}</p>}
        {rep && nWarn > 0 && nErr === 0 ? <label className={`${s.check} ${r.warnTick}`}><input type="checkbox" checked={confirmWarn} onChange={(e) => setConfirmWarn(e.target.checked)} /> {t('confirmWarn', { n: nWarn })}</label> : null}
      </div>
      {faultHref ? <div className={r.fault}><p>{t('faultQ')}</p><Link href={faultHref}>{t('reportFault')}<Icon name="chevronRight" size={16} /></Link></div> : null}
    </aside>
  )

  return (
    <>
      {step ? <StepBar where={step.where} name={step.name} status={countText} label={tb('stepProgress')}>{actions}</StepBar> : null}
      {lead}
      <div className={r.work} data-fill={step ? '' : undefined}>{fix}{readings}</div>
      <dialog ref={dlg} className={s.dialog} role="alertdialog" aria-label={t('enterAll')} aria-describedby="bulk-enter-effect"><p id="bulk-enter-effect">{t('enterAllEffect', { n: toApiRows(rows, defaultDate).length, month: monthText(month, lang) })}</p>
        <div className={s.actions}><button type="button" className={buttonClass()} data-initial-focus onClick={() => dlg.current?.close()}>{t('cancel')}</button><button type="button" className={buttonClass('primary')} onClick={(e) => { if (!isDeliberate(e)) return; dlg.current?.close(); void call(true) }}>{t('enterAll')}</button></div></dialog>
    </>
  )
}

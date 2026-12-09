'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { emptyRow, isPending, parseDelimited, rowKey, rowsFromTable, toApiRows, type ReadingRow } from '@/lib/living/readingText'
import { StatusBadge } from '../ui'
import { useToast } from '../Toast'
import s from '../ui.module.scss'

export interface MeterLine { serial: string; flat_no: string; scope: string; closing: string }
interface Checked { row: number; status: 'ok' | 'warning' | 'error'; messages: string[]; serial?: string; flat_no?: string; opening: number | null; consumption: number | null; average: number | null }
interface Report { rows: Checked[]; ok: number; warnings: number; errors: number; committed: boolean; still_missing: { serial: string; flat_no: string | null; scope: string }[]; locked: boolean }
const PAGE = 25

/** Bulk meter-reading entry. Every meter in service is a row: type or paste the closing readings (Excel and CSV paste, or upload a sheet), check them (the database validates every row and flags the odd ones), review the exceptions, and enter the whole batch at once. Nothing is entered until the batch is confirmed. */
export default function BulkReadings({ apartmentId, month, meters }: { apartmentId: string; month: string; meters: MeterLine[] }) {
  const router = useRouter(); const { notify } = useToast()
  const today = new Date().toISOString().slice(0, 10)
  const DRAFT = `nx-bulk-readings:${apartmentId}:${month.slice(0, 7)}`
  const [rows, setRows] = useState<ReadingRow[]>(() => meters.map((m) => ({ ...emptyRow(), serial: m.serial, flat_no: m.flat_no, closing: m.closing, expected: m.closing })))
  const [restored, setRestored] = useState(0), [skipped, setSkipped] = useState(0), [hydrated, setHydrated] = useState(false)
  const [defaultDate, setDefaultDate] = useState(today), [q, setQ] = useState(''), [page, setPage] = useState(0), [filter, setFilter] = useState<'all' | 'problems'>('all')
  const [rep, setRep] = useState<Report | null>(null), [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [confirmWarn, setConfirmWarn] = useState(false), [paste, setPaste] = useState(''), [msg, setMsg] = useState<string | null>(null)
  const dlg = useRef<HTMLDialogElement>(null)
  // unsaved entries survive a reload, a closed tab and a failed save: they are kept in this browser until the batch is entered, and restored on top of what the database holds
  useEffect(() => {
    const t = setTimeout(() => {      // after hydration, from the browser's own storage
      try {
        const raw = localStorage.getItem(DRAFT); if (!raw) { setHydrated(true); return }
        const d = JSON.parse(raw) as Record<string, { closing: string; estimated: boolean; note: string; date: string; expected?: string }>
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
  }, [DRAFT, meters])
  useEffect(() => {
    if (!hydrated) return      // never overwrite the stored draft before it has been restored
    try {
      const d: Record<string, unknown> = {}; for (const r of rows) if (r.closing !== (r.expected ?? '')) d[rowKey(r)] = { closing: r.closing, estimated: r.estimated, note: r.note, date: r.date, expected: r.expected ?? '' }
      if (Object.keys(d).length) localStorage.setItem(DRAFT, JSON.stringify(d)); else localStorage.removeItem(DRAFT)
    } catch { /* storage unavailable */ }
  }, [rows, DRAFT, hydrated])
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (rows.some((r) => r.closing !== (r.expected ?? ''))) e.preventDefault() }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h) }, [rows])
  const A = `apartments/${apartmentId}/ops/water/bulk-readings`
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
    const r = await callFinance<Report>(A, { month, rows: payload, commit, confirmWarnings: confirmWarn }); setBusy(false)
    if (!r.ok) { notify('bad', r.message); return }
    setRep(r.data); setDirty(false)
    if (commit) { if (r.data.committed) { notify('ok', `${payload.length} readings entered.`); setRows((x) => x.map((row) => (row.closing.trim() !== '' ? { ...row, expected: row.closing, estimated: row.estimated } : row))); setRep(null); setConfirmWarn(false); router.refresh() } else notify('bad', 'Nothing was entered: fix the errors and confirm the warnings first.') }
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
  const canCommit = !!rep && !dirty && nErr === 0 && (nWarn === 0 || confirmWarn) && !rep.locked
  return (
    <div>
      <div className={s.panel}>
        <h3 style={{ marginTop: 0 }}>Enter readings for the whole apartment</h3>
        <p className={s.sub}>Every meter in service is listed. Type or paste the closing readings, then check them. Opening readings carry forward from the previous month.</p>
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
        {restored ? <p role="status" className={s.sub}>{restored} unsaved reading{restored === 1 ? '' : 's'} from your earlier session {restored === 1 ? 'was' : 'were'} restored. Nothing is entered until you check and confirm.</p> : null}
        {skipped ? <p role="status" className={s.sub}>{skipped} unsaved reading{skipped === 1 ? ' was' : 's were'} not restored because the reading changed since you typed {skipped === 1 ? 'it' : 'them'} (someone else entered it). The current reading is shown.</p> : null}
        {msg ? <p role="status" className={s.sub}>{msg}</p> : null}
      </div>
      <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Meter readings to enter</caption>
        <thead><tr><th>Flat</th><th>Meter</th><th className={s.num}>Closing reading</th><th>Estimate</th><th>Check</th></tr></thead>
        <tbody>{slice.map(({ r, i }, pos) => { const c = checked.get(String(apiIndex.get(i))); return (
          <tr key={i}>
            <td>{r.flat_no || '—'}</td><td>{r.serial}</td>
            <td className={s.num}><input id={`bulk-closing-${pos}`} className={s.input} inputMode="decimal" aria-label={`Closing reading, flat ${r.flat_no || r.serial}`} value={r.closing} onChange={(e) => set(i, { closing: e.target.value })} onKeyDown={(e) => nav(e, 'closing', pos)} onPaste={(e) => pasteCells(e, pos)} aria-invalid={c?.status === 'error' || undefined} /></td>
            <td><label className={s.check}><input type="checkbox" checked={r.estimated} onChange={(e) => set(i, { estimated: e.target.checked })} aria-label={`Estimated reading, flat ${r.flat_no || r.serial}`} /> Estimate</label>{r.estimated ? <input id={`bulk-note-${pos}`} className={s.input} aria-label="Reason for the estimate" placeholder="Reason" value={r.note} onChange={(e) => set(i, { note: e.target.value })} onKeyDown={(e) => nav(e, 'note', pos)} /> : null}</td>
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

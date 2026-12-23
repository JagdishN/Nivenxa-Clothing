'use client'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { callFinance, newIdempotencyKey, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import s from '@/app/living/_ui/ui.module.scss'
import { useT } from '@/app/living/_ui/LangContext'
import { BANK } from '@/app/living/_ui/text/bank'

type Kind = 'flats' | 'residents' | 'bank'
interface Parsed { rows: Record<string, unknown>[]; problems: { row?: number; message: string }[]; unknownColumns: string[] }
interface Staged { batch_id?: string; statement_id?: string; rows: number; valid?: number; warnings?: number; errors: number; new?: number; duplicates?: number; already_imported?: boolean }

/** Upload a spreadsheet, check it, STAGE it (nothing is posted), then show the review and let the person confirm or discard. Confirmation is a separate, explicit step. */
export default function ImportPanel({ apartmentId, kind, accountId, label }: { apartmentId: string; kind: Kind; accountId?: string; label: string }) {
  const router = useRouter(); const { notify } = useToast(); const errText = useErrorText(); const t = useT(BANK)
  const [parsed, setParsed] = useState<Parsed | null>(null), [staged, setStaged] = useState<Staged | null>(null), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const [month, setMonth] = useState(''), [opening, setOpening] = useState(''), [closing, setClosing] = useState(''), [name, setName] = useState('upload')
  const [key] = useState(newIdempotencyKey)
  const op = (o: string) => `apartments/${apartmentId}/ops/${o}`
  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true); setMsg(null); setStaged(null); setName(file.name)
    const r = await uploadFinanceFile<Parsed>(`apartments/${apartmentId}/imports/parse`, file, { kind })
    setBusy(false)
    if (!r.ok) { setParsed(null); setMsg(errText(r)); return }
    setParsed(r.data)
  }
  async function stage() {
    if (!parsed) return
    setBusy(true); setMsg(null)
    const body: Record<string, unknown> = { rows: parsed.rows, source: name.slice(0, 200) }
    let path = op('import/stage')
    if (kind === 'bank') { path = op('bank/stage'); body.accountId = accountId; if (opening) body.opening = Number(opening); if (closing) body.closing = Number(closing) } else { body.kind = kind; if (kind === 'flats') body.effectiveFrom = month.length === 7 ? `${month}-01` : month }
    const r = await callFinance<Staged>(path, body)
    setBusy(false)
    if (!r.ok) { setMsg(errText(r)); return }
    setStaged(r.data); router.refresh()
  }
  async function confirm() {
    if (!staged) return
    setBusy(true)
    const r = kind === 'bank' ? await callFinance(op('bank/import-confirm'), { statementId: staged.statement_id }, key) : await callFinance(op('import/confirm'), { batchId: staged.batch_id }, key)
    setBusy(false)
    if (!r.ok) { setMsg(errText(r)); return }
    notify('ok', t('importOk')); setParsed(null); setStaged(null); router.refresh()
  }
  async function discard() {
    if (!staged) return
    setBusy(true)
    const r = kind === 'bank' ? await callFinance(op('bank/import-discard'), { statementId: staged.statement_id }) : await callFinance(op('import/discard'), { batchId: staged.batch_id })
    setBusy(false)
    if (!r.ok) { setMsg(errText(r)); return }
    notify('ok', t('importDiscarded')); setParsed(null); setStaged(null); router.refresh()
  }
  return (
    <section className={s.panel} aria-label={label}>
      <h3 style={{ marginTop: 0 }}>{label}</h3>
      <div className={s.field}><label htmlFor={`f-${kind}`}>{t('sheet')}</label><input id={`f-${kind}`} type="file" accept=".xlsx,.csv,.tsv,.txt" disabled={busy} onChange={(e) => void pick(e.target.files?.[0])} /></div>
      {parsed ? (
        <div>
          <p>{t('rowsRead', { n: parsed.rows.length })}{parsed.unknownColumns.length ? ' ' + t('ignoredCols', { c: parsed.unknownColumns.join(', ') }) : ''}</p>
          {parsed.problems.length ? <ul>{parsed.problems.slice(0, 20).map((p, i) => <li key={i}>{p.row ? t('rowN', { n: p.row }) : ''}{p.message}</li>)}</ul> : null}
          {!staged ? (<>
            {kind === 'flats' ? <div className={s.field}><label htmlFor="imp-month">{t('effMonth')}</label><input id="imp-month" className={s.input} placeholder="YYYY-MM" value={month} onChange={(e) => setMonth(e.target.value)} /></div> : null}
            {kind === 'bank' ? <div className={s.actions}><div className={s.field}><label htmlFor="imp-open">{t('openingBal')}</label><input id="imp-open" className={s.input} inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} /></div><div className={s.field}><label htmlFor="imp-close">{t('closingBal')}</label><input id="imp-close" className={s.input} inputMode="decimal" value={closing} onChange={(e) => setClosing(e.target.value)} /></div></div> : null}
            <button type="button" className={s.btn} disabled={busy || parsed.rows.length === 0 || (kind === 'bank' && !accountId)} onClick={() => void stage()}>{busy ? t('working') : t('checkReview')}</button>
          </>) : (
            <div role="status">
              <p><StatusBadge tone={staged.errors ? 'bad' : 'ok'}>{t('nErrors', { n: staged.errors })}</StatusBadge> {staged.valid !== undefined ? <StatusBadge tone="ok">{t('nValid', { n: staged.valid })}</StatusBadge> : null} {staged.warnings ? <StatusBadge tone="warn">{t('nWarnings', { n: staged.warnings })}</StatusBadge> : null} {staged.new !== undefined ? <StatusBadge tone="ok">{t('nNew', { n: staged.new })}</StatusBadge> : null} {staged.duplicates ? <StatusBadge tone="warn">{t('nDupes', { n: staged.duplicates })}</StatusBadge> : null} {staged.already_imported ? <StatusBadge tone="warn">{t('importedBefore')}</StatusBadge> : null}</p>
              <p className={s.sub}>{t('nothingPosted')}</p>
              <div className={s.actions}><button type="button" className={s.btn} disabled={busy || staged.errors > 0} onClick={() => void confirm()}>{t('confirmImport')}</button><button type="button" className={s.btnQuiet} disabled={busy} onClick={() => void discard()}>{t('discard')}</button></div>
              {staged.errors > 0 ? <p className={s.sub}>{t('fixErrors')}</p> : null}
            </div>)}
        </div>) : null}
      {msg ? <p role="alert"><StatusBadge tone="bad">{msg}</StatusBadge></p> : null}
    </section>
  )
}

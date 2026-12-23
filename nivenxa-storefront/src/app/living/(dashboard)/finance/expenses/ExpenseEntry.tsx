'use client'
import { isDeliberate, openModal } from '@/app/living/_ui/modal'
import { useEffect, useRef, useState } from 'react'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import RecoveryChoice, { DEFAULT_RECOVERY, loadCycle, monthLabel, resolvePlan, type CycleInfo, type RecoveryValue } from './RecoveryChoice'
import s from '@/app/living/_ui/ui.module.scss'
import { useT, useLang } from '@/app/living/_ui/LangContext'
import { useErrorText } from '@/app/living/_ui/useErrorText'
import { EXPENSE } from '@/app/living/_ui/text/expenses'
import { COMMON } from '@/app/living/_ui/text/common'
import { expenseCategoryName } from '@/lib/living/messages'
import { formatCurrency } from '@/lib/living/format'
import { buttonClass } from '@/app/living/_ui/Button'
import DayField from '@/app/living/_ui/DayField'
import { panelStyles } from '@/app/living/_ui/SidePanel'
import e from './Expenses.module.scss'

// The expense entry form (Prompt E, owner design "Expenses · New expense panel": Amount and Expense date side by side, How it is paid and Paid to side by side, who bears the cost as three
// radio cards, the date picked as "23 Dec 2026", Cancel and Save at the bottom of the panel; Add a vendor and Add a category moved to the arrow beside New expense). Saves are explicit: Save creates the draft, records who bears the cost, saves the recovery plan and attaches the documents, in that order. Nothing is reported as saved until the server
// says so; if a later step fails the entered values stay, the draft that already exists is kept and Retry continues from the failed step (it never creates a second draft).
export interface EntryLookups { categories: { code: string; name: string; default_treatment: string }[]; vendors: { id: string; name: string }[]; flats: { id: string; flat_no: string }[] }
type Who = 'later' | 'recover' | 'none'
const MAX_BYTES = 5 * 1024 * 1024
const OK_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const ZERO = { decided: false, planned: false, uploaded: [] as string[] }
type Err = { field?: string; message: string } | null

function Field({ id, label, err, children, hint }: { id: string; label: string; err: Err; children: React.ReactNode; hint?: string }) {
  return <div className={s.field}><label htmlFor={id}>{label}</label>{children}{hint ? <span className={e.sub}>{hint}</span> : null}{err?.field === id ? <span className={s.fieldError} role="alert">{err.message}</span> : null}</div>
}

export default function ExpenseEntry({ today, apartmentId, lookups, onDone, onCancel }: { today: string; apartmentId: string; lookups: EntryLookups; onDone: () => void; onCancel: () => void }) {
  const { notify } = useToast(); const t = useT(EXPENSE), c = useT(COMMON), lang = useLang(), errText = useErrorText()
  const ml = (m: string) => monthLabel(m, lang)
  const init = { category: '', description: '', amount: '', expenseDate: today, funding: 'bank', treatment: '', vendorId: '', vendorName: '', paidByFlatId: '' }
  const [f, setF] = useState(init)
  const [who, setWho] = useState<Who>('later'), [rc, setRc] = useState<RecoveryValue>(DEFAULT_RECOVERY), [files, setFiles] = useState<File[]>([])
  const [err, setErr] = useState<Err>(null), [busy, setBusy] = useState(false), [partial, setPartial] = useState<string[] | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null), [attached, setAttached] = useState<string[]>([])   // state mirrors of the refs below, used for rendering
  const created = useRef<string | null>(null), done = useRef({ ...ZERO, uploaded: [] as string[] })
  const discard = useRef<HTMLDialogElement>(null), shift = useRef<HTMLDialogElement>(null), shiftResolve = useRef<((ok: boolean) => void) | null>(null)
  const [shiftMonth, setShiftMonth] = useState('')
  const [loaded, setLoaded] = useState<{ key: string; cycle: CycleInfo | null; err: string | null } | null>(null)
  // the billing-cycle options follow the expense DATE (package 6c): the database decides from the date, the billing context and publication status
  useEffect(() => {
    if (who !== 'recover') return
    let live = true
    void loadCycle(apartmentId, f.expenseDate).then((r) => { if (live) setLoaded({ key: f.expenseDate, cycle: r.ok ? r.data : null, err: r.ok ? null : r.message }) })
    return () => { live = false }
  }, [apartmentId, f.expenseDate, who])
  const cycle = loaded && loaded.key === f.expenseDate ? loaded.cycle : null, cycleErr = loaded && loaded.key === f.expenseDate ? loaded.err : null
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const cat = lookups.categories.find((c) => c.code === f.category)
  const treatText = (k: string) => (k === 'capital' || k === 'prepaid' || k === 'operating' || k === 'reserve' ? t(`t_${k}`) : k)
  const dirty = createdId === null && (JSON.stringify(f) !== JSON.stringify(init) || who !== 'later' || files.length > 0)

  function pick(list: FileList | null) {
    const next = [...files]; const problems: string[] = []
    for (const file of Array.from(list ?? [])) {
      if (!OK_TYPES.includes(file.type)) problems.push(t('onlyTypes', { name: file.name }))
      else if (file.size > MAX_BYTES) problems.push(t('tooBig', { name: file.name }))
      else if (next.length >= 10) problems.push(t('tooMany', { name: file.name }))
      else if (!next.some((x) => x.name === file.name && x.size === file.size)) next.push(file)
    }
    setFiles(next); setErr(problems.length ? { field: 'documents', message: problems.join('; ') } : null)
  }
  function askShift(month: string): Promise<boolean> { setShiftMonth(month); openModal(shift.current); return new Promise((res) => { shiftResolve.current = res }) }
  function answerShift(ok: boolean) { shift.current?.close(); shiftResolve.current?.(ok); shiftResolve.current = null }

  async function save() {
    setErr(null); setPartial(null)
    const problems: string[] = []
    const amount = Number(f.amount)
    if (!f.category) { setErr({ field: 'category', message: t('e_category') }); return }
    if (!f.description.trim()) { setErr({ field: 'description', message: t('e_description') }); return }
    if (!(amount > 0)) { setErr({ field: 'amount', message: t('e_amount') }); return }
    if (f.funding === 'payable' && !f.vendorId) { setErr({ field: 'vendorId', message: t('e_vendor') }); return }
    if (f.funding === 'resident' && !f.paidByFlatId) { setErr({ field: 'paidByFlatId', message: t('e_flat') }); return }
    let plan: { firstCycle: string; months: number } | null = null
    if (who === 'recover') {
      if (!cycle) { setErr({ message: t('e_cycles') }); return }
      const p = resolvePlan(cycle, rc, lang)
      if (!p.ok) { setErr({ field: 'months', message: p.message }); return }
      plan = p
    }
    setBusy(true)
    try {
      if (!created.current) {
        const body: Record<string, unknown> = { category: f.category, description: f.description.trim(), amount, expenseDate: f.expenseDate, recognitionDate: f.expenseDate, funding: f.funding }
        if (f.treatment) body.treatment = f.treatment
        if (f.funding === 'payable') body.vendorId = f.vendorId
        else if (f.funding === 'resident') body.paidByFlatId = f.paidByFlatId
        else if (f.vendorName.trim()) body.vendorName = f.vendorName.trim()
        const r = await callFinance<{ id: string }>(`apartments/${apartmentId}/expenses`, body)
        if (!r.ok) { const m = errText(r); setErr({ field: r.field, message: m }); notify('bad', m); return }
        created.current = r.data.id; setCreatedId(r.data.id)
      }
      const id = created.current
      if (who !== 'later' && !done.current.decided) {
        const r = await callFinance(`expenses/${id}/decide-recovery`, { decision: who === 'recover' ? 'recover' : 'none' })
        if (r.ok) done.current.decided = true; else problems.push(t('pr_decide', { msg: errText(r) }))
      }
      if (who === 'recover' && plan && done.current.decided && !done.current.planned) {
        let shiftRefused = false
        let r = await callFinance(`apartments/${apartmentId}/ops/expense/plan-recovery`, { expenseId: id, firstCycle: plan.firstCycle, months: plan.months })
        if (!r.ok && r.reason === 'cycle_published') {
          // another administrator published the cycle while this form was open: published bills are never changed; recovery moves to the next open cycle only if the user agrees
          const nextOpen = await readNextOpen(apartmentId, f.expenseDate, plan.firstCycle)
          if (await askShift(nextOpen)) r = await callFinance(`apartments/${apartmentId}/ops/expense/plan-recovery`, { expenseId: id, firstCycle: plan.firstCycle, months: plan.months, confirmShift: true })
          else { shiftRefused = true; problems.push(t('pr_planShift')) }
        }
        if (r.ok) done.current.planned = true; else if (!shiftRefused) problems.push(t('pr_plan', { msg: errText(r) }))
      } else if (who === 'recover' && !done.current.decided) problems.push(t('pr_planNoDecision'))
      for (const file of files) {
        const key = `${file.name}:${file.size}`
        if (done.current.uploaded.includes(key)) continue
        const r = await uploadFinanceFile(`apartments/${apartmentId}/expenses/${id}/documents`, file)
        if (r.ok) { done.current.uploaded.push(key); setAttached((a) => [...a, key]) } else problems.push(`${file.name}: ${errText(r)}`)
      }
      if (problems.length === 0) { notify('ok', files.length === 1 ? t('savedDraftDocs1') : files.length ? t('savedDraftDocs', { n: files.length }) : t('savedDraft')); onDone(); return }
      setPartial(problems); notify('bad', t('partialToast'))
    } finally { setBusy(false) }
  }

  function cancel() {
    if (created.current) { notify('info', t('draftKept')); onCancel(); return }
    if (dirty) openModal(discard.current); else { notify('info', t('nothingSaved')); onCancel() }
  }

  const amountShown = Number(f.amount) > 0 ? formatCurrency(Number(f.amount)) : formatCurrency(0)
  const who3: [Who, string][] = [['later', t('later')], ['recover', t('recoverMaint')], ['none', t('bearIt')]]
  return (
    <div className={panelStyles.form} aria-label={t('newExpense')}>
      <Field err={err} id="category" label={t('category')}><select id="category" className={s.select} value={f.category} onChange={set('category')}><option value="">{t('chooseCategory')}</option>{lookups.categories.map((c) => <option key={c.code} value={c.code}>{expenseCategoryName(c.code, c.name, lang)}</option>)}</select></Field>
      <Field err={err} id="description" label={t('description')} hint={t('descHint')}><input id="description" className={s.input} value={f.description} onChange={set('description')} /></Field>
      <div className={e.pair}>
        <Field err={err} id="amount" label={t('amount')} hint={amountShown}><span className={panelStyles.prefixed}><span aria-hidden="true">₹</span><input id="amount" className={s.input} inputMode="decimal" value={f.amount} onChange={set('amount')} /></span></Field>
        <Field err={err} id="expenseDate" label={t('expenseDate')}><DayField id="expenseDate" value={f.expenseDate} start={today} onChange={(v) => setF({ ...f, expenseDate: v })} invalid={err?.field === 'expenseDate'} /></Field>
      </div>
      <div className={e.pair}>
        <Field err={err} id="funding" label={t('howPaid')}><select id="funding" className={s.select} value={f.funding} onChange={set('funding')}>{(['bank', 'cash', 'reserve', 'payable', 'resident'] as const).map((k) => <option key={k} value={k}>{t(`f_${k}`)}</option>)}</select></Field>
        {f.funding === 'payable' ? <Field err={err} id="vendorId" label={t('vendor')}><select id="vendorId" className={s.select} value={f.vendorId} onChange={set('vendorId')}><option value="">{t('chooseVendor')}</option>{lookups.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
          : f.funding === 'resident' ? <Field err={err} id="paidByFlatId" label={t('paidByFlat')}><select id="paidByFlatId" className={s.select} value={f.paidByFlatId} onChange={set('paidByFlatId')}><option value="">{t('chooseFlat')}</option>{lookups.flats.map((x) => <option key={x.id} value={x.id}>{x.flat_no}</option>)}</select></Field>
          : <Field err={err} id="vendorName" label={t('paidTo')} hint={t('paidToHint')}><input id="vendorName" className={s.input} value={f.vendorName} onChange={set('vendorName')} /></Field>}
      </div>

      <fieldset className={e.who}>
        <legend>{t('whoBears')}</legend>
        <div className={e.cards}>{who3.map(([k, label]) => (
          <label key={k} className={e.card} data-on={who === k || undefined}><input type="radio" name="who" checked={who === k} onChange={() => setWho(k)} /><span>{label}</span></label>))}</div>
        <span className={e.sub}>{t('onlyRecovered')}</span>
      </fieldset>
      {who === 'recover' ? (cycle ? <RecoveryChoice today={today} cycle={cycle} value={rc} onChange={setRc} error={err?.field === 'months' ? err.message : null} /> : <p className={e.sub} role="status">{cycleErr ?? t('checkingCycles')}</p>) : null}

      <details className={e.more}>
        <summary>{t('accounting')}</summary>
        <Field err={err} id="treatment" label={t('accountingLabel')}><select id="treatment" className={s.select} value={f.treatment} onChange={set('treatment')}><option value="">{t('catDefault', { t: treatText(cat?.default_treatment ?? 'operating') })}</option>{(['operating', 'capital', 'prepaid'] as const).map((k) => <option key={k} value={k}>{t(`t_${k}`)}</option>)}</select></Field>
      </details>

      <div className={s.field}>
        <label htmlFor="exp-docs">{t('docs')}</label>
        <input id="exp-docs" className={s.input} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(ev) => { pick(ev.target.files); ev.target.value = '' }} aria-describedby="exp-docs-h" />
        <span id="exp-docs-h" className={e.sub}>{t('docsHint')}</span>
        {files.length > 0 ? <ul className={e.lines}>{files.map((x) => <li key={x.name + x.size} className={s.fileRow}>{x.name} <span className={e.sub}>{Math.ceil(x.size / 1024)} KB</span> {attached.includes(`${x.name}:${x.size}`) ? <StatusBadge tone="ok">{t('attached')}</StatusBadge> : <button type="button" className={buttonClass('text')} onClick={() => setFiles(files.filter((y) => y !== x))} aria-label={t('removeName', { name: x.name })}>{t('remove')}</button>}</li>)}</ul> : null}
        {err?.field === 'documents' ? <span className={s.fieldError} role="alert">{err.message}</span> : null}
      </div>

      {err && !err.field ? <p className={s.fieldError} role="alert">{err.message}</p> : null}
      {partial ? <div className={s.stateError} role="alert"><strong>{t('partialTitle')}</strong><ul>{partial.map((p) => <li key={p}>{p}</li>)}</ul><p>{t('partialHint')}</p></div> : null}
      <div className={panelStyles.foot}><button type="button" className={buttonClass('secondary')} onClick={cancel}>{c('cancel')}</button><button type="button" className={buttonClass('primary')} disabled={busy} onClick={() => void save()}>{busy ? t('saving') : partial ? t('retry') : t('saveDraft')}</button></div>

      <dialog ref={discard} className={s.dialog} role="alertdialog" aria-labelledby="discard-title">
        <h2 id="discard-title">{t('discardTitle')}</h2><p>{t('discardLead')}</p>
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} data-initial-focus onClick={() => discard.current?.close()}>{t('keepEditing')}</button><button type="button" className={buttonClass('danger')} onClick={(e) => { if (!isDeliberate(e)) return; discard.current?.close(); notify('info', t('discarded')); onCancel() }}>{t('discard')}</button></div>
      </dialog>
      <dialog ref={shift} className={s.dialog} role="alertdialog" aria-labelledby="shift-title" onCancel={() => answerShift(false)}>
        <h2 id="shift-title">{t('shiftTitle')}</h2>
        <p>{t('shiftLead', { month: shiftMonth ? ml(shiftMonth) : t('nextCycle') })}</p>
        <div className={s.actions}><button type="button" className={buttonClass('secondary')} data-initial-focus onClick={() => answerShift(false)}>{t('dontContinue')}</button><button type="button" className={buttonClass('primary')} onClick={(e) => { if (isDeliberate(e)) answerShift(true) }}>{t('startIn', { month: shiftMonth ? ml(shiftMonth) : t('nextCycle') })}</button></div>
      </dialog>
    </div>
  )
}

/** The first open cycle for the expense on or after a month (the database decides; this is only for the confirmation wording). */
async function readNextOpen(apartmentId: string, expenseDate: string, from: string): Promise<string> {
  const r = await loadCycle(apartmentId, expenseDate)
  if (!r.ok) return from
  return r.data.default_month >= from ? r.data.default_month : r.data.next_month
}

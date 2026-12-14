'use client'
import { useEffect, useRef, useState } from 'react'
import { callFinance, uploadFinanceFile } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import { useToast } from '@/app/living/_ui/Toast'
import OpForm from '../OpForm'
import RecoveryChoice, { DEFAULT_RECOVERY, loadCycle, monthLabel, resolvePlan, type CycleInfo, type RecoveryValue } from './RecoveryChoice'
import s from '@/app/living/_ui/ui.module.scss'

// The expense entry form. Saves are explicit: Save creates the draft, records who bears the cost, saves the recovery plan and attaches the documents, in that order. Nothing is reported as saved until the server
// says so; if a later step fails the entered values stay, the draft that already exists is kept and Retry continues from the failed step (it never creates a second draft).
export interface EntryLookups { categories: { code: string; name: string; default_treatment: string }[]; vendors: { id: string; name: string }[]; flats: { id: string; flat_no: string }[] }
type Who = 'later' | 'recover' | 'none'
const MAX_BYTES = 5 * 1024 * 1024
const OK_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const ZERO = { decided: false, planned: false, uploaded: [] as string[] }
type Err = { field?: string; message: string } | null

function Field({ id, label, err, children, hint }: { id: string; label: string; err: Err; children: React.ReactNode; hint?: string }) {
  return <div className={s.field}><label htmlFor={id}>{label}</label>{children}{hint ? <span className={s.sub}>{hint}</span> : null}{err?.field === id ? <span className={s.fieldError} role="alert">{err.message}</span> : null}</div>
}

export default function ExpenseEntry({ apartmentId, lookups, onDone, onCancel }: { apartmentId: string; lookups: EntryLookups; onDone: () => void; onCancel: () => void }) {
  const { notify } = useToast()
  const today = new Date().toISOString().slice(0, 10)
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
  const dirty = createdId === null && (JSON.stringify(f) !== JSON.stringify(init) || who !== 'later' || files.length > 0)

  function pick(list: FileList | null) {
    const next = [...files]; const problems: string[] = []
    for (const file of Array.from(list ?? [])) {
      if (!OK_TYPES.includes(file.type)) problems.push(`${file.name}: only PDF, JPEG or PNG`)
      else if (file.size > MAX_BYTES) problems.push(`${file.name}: larger than 5 MB`)
      else if (next.length >= 10) problems.push(`${file.name}: at most 10 documents`)
      else if (!next.some((x) => x.name === file.name && x.size === file.size)) next.push(file)
    }
    setFiles(next); setErr(problems.length ? { field: 'documents', message: problems.join('; ') } : null)
  }
  function askShift(month: string): Promise<boolean> { setShiftMonth(month); shift.current?.showModal(); return new Promise((res) => { shiftResolve.current = res }) }
  function answerShift(ok: boolean) { shift.current?.close(); shiftResolve.current?.(ok); shiftResolve.current = null }

  async function save() {
    setErr(null); setPartial(null)
    const problems: string[] = []
    const amount = Number(f.amount)
    if (!f.category) { setErr({ field: 'category', message: 'Choose a category.' }); return }
    if (!f.description.trim()) { setErr({ field: 'description', message: 'Describe the expense.' }); return }
    if (!(amount > 0)) { setErr({ field: 'amount', message: 'Enter an amount greater than zero.' }); return }
    if (f.funding === 'payable' && !f.vendorId) { setErr({ field: 'vendorId', message: 'Choose the vendor, or add one below.' }); return }
    if (f.funding === 'resident' && !f.paidByFlatId) { setErr({ field: 'paidByFlatId', message: 'Choose the flat of the resident who paid.' }); return }
    let plan: { firstCycle: string; months: number } | null = null
    if (who === 'recover') {
      if (!cycle) { setErr({ message: 'The billing cycles could not be loaded. Reload the page and try again.' }); return }
      const p = resolvePlan(cycle, rc)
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
        if (!r.ok) { setErr({ field: r.field, message: r.message }); notify('bad', r.message); return }
        created.current = r.data.id; setCreatedId(r.data.id)
      }
      const id = created.current
      if (who !== 'later' && !done.current.decided) {
        const r = await callFinance(`expenses/${id}/decide-recovery`, { decision: who === 'recover' ? 'recover' : 'none' })
        if (r.ok) done.current.decided = true; else problems.push(`Recording who bears the cost: ${r.message}`)
      }
      if (who === 'recover' && plan && done.current.decided && !done.current.planned) {
        let r = await callFinance(`apartments/${apartmentId}/ops/expense/plan-recovery`, { expenseId: id, firstCycle: plan.firstCycle, months: plan.months })
        if (!r.ok && r.reason === 'cycle_published') {
          // another administrator published the cycle while this form was open: published bills are never changed; recovery moves to the next open cycle only if the user agrees
          const nextOpen = await readNextOpen(apartmentId, f.expenseDate, plan.firstCycle)
          if (await askShift(nextOpen)) r = await callFinance(`apartments/${apartmentId}/ops/expense/plan-recovery`, { expenseId: id, firstCycle: plan.firstCycle, months: plan.months, confirmShift: true })
          else problems.push('Recovery plan not saved: the chosen billing cycle was published meanwhile. Set the plan again from the expense details.')
        }
        if (r.ok) done.current.planned = true; else if (!problems.some((p) => p.startsWith('Recovery plan'))) problems.push(`Recovery plan: ${r.message}`)
      } else if (who === 'recover' && !done.current.decided) problems.push('Recovery plan not saved because the recovery decision was not recorded.')
      for (const file of files) {
        const key = `${file.name}:${file.size}`
        if (done.current.uploaded.includes(key)) continue
        const r = await uploadFinanceFile(`apartments/${apartmentId}/expenses/${id}/documents`, file)
        if (r.ok) { done.current.uploaded.push(key); setAttached((a) => [...a, key]) } else problems.push(`${file.name}: ${r.message}`)
      }
      if (problems.length === 0) { notify('ok', files.length ? `Expense saved as a draft with ${files.length} document${files.length === 1 ? '' : 's'}.` : 'Expense saved as a draft.'); onDone(); return }
      setPartial(problems); notify('bad', 'The expense was saved as a draft, but some steps did not finish.')
    } finally { setBusy(false) }
  }

  function cancel() {
    if (created.current) { notify('info', 'The draft was kept. Open it from the list to continue.'); onCancel(); return }
    if (dirty) discard.current?.showModal(); else { notify('info', 'Nothing was saved.'); onCancel() }
  }

  return (
    <aside className={s.panel} aria-label="New expense">
      <h2 className={s.title} style={{ fontSize: '1.1rem' }}>New expense</h2>
      <Field err={err} id="category" label="Category"><select id="category" className={s.select} value={f.category} onChange={set('category')}><option value="">Choose a category…</option>{lookups.categories.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
      <Field err={err} id="description" label="Description"><input id="description" className={s.input} value={f.description} onChange={set('description')} /></Field>
      <Field err={err} id="amount" label="Amount"><input id="amount" className={s.input} inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
      <Field err={err} id="expenseDate" label="Expense date"><input id="expenseDate" className={s.input} type="date" value={f.expenseDate} onChange={set('expenseDate')} /></Field>
      <Field err={err} id="funding" label="How it is paid"><select id="funding" className={s.select} value={f.funding} onChange={set('funding')}><option value="bank">Paid from bank</option><option value="cash">Paid in cash</option><option value="reserve">Paid from reserve</option><option value="payable">Unpaid vendor invoice</option><option value="resident">Paid by a resident (to be reimbursed)</option></select></Field>
      {f.funding === 'payable' ? <Field err={err} id="vendorId" label="Vendor"><select id="vendorId" className={s.select} value={f.vendorId} onChange={set('vendorId')}><option value="">Choose a vendor…</option>{lookups.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field> : null}
      {f.funding === 'resident' ? <Field err={err} id="paidByFlatId" label="Flat of the resident who paid"><select id="paidByFlatId" className={s.select} value={f.paidByFlatId} onChange={set('paidByFlatId')}><option value="">Choose a flat…</option>{lookups.flats.map((x) => <option key={x.id} value={x.id}>{x.flat_no}</option>)}</select></Field> : null}
      {f.funding !== 'payable' && f.funding !== 'resident' ? <Field err={err} id="vendorName" label="Paid to (optional)"><input id="vendorName" className={s.input} value={f.vendorName} onChange={set('vendorName')} /></Field> : null}

      <fieldset className={s.radioGroup}>
        <legend>Who bears the cost?</legend>
        <div className={s.radioRow}>
          <label className={s.check}><input type="radio" name="who" checked={who === 'later'} onChange={() => setWho('later')} /> Decide later</label>
          <label className={s.check}><input type="radio" name="who" checked={who === 'recover'} onChange={() => setWho('recover')} /> Recover from flats in maintenance</label>
          <label className={s.check}><input type="radio" name="who" checked={who === 'none'} onChange={() => setWho('none')} /> The apartment bears it</label>
        </div>
        <span className={s.sub}>Only expenses marked for recovery, and then approved, enter common maintenance.</span>
      </fieldset>
      {who === 'recover' ? (cycle ? <RecoveryChoice cycle={cycle} value={rc} onChange={setRc} error={err?.field === 'months' ? err.message : null} /> : <p className={s.sub} role="status">{cycleErr ?? 'Checking the billing cycles…'}</p>) : null}

      <details style={{ marginBottom: '0.75rem' }}>
        <summary>Accounting treatment (usually automatic)</summary>
        <Field err={err} id="treatment" label="Accounting treatment"><select id="treatment" className={s.select} value={f.treatment} onChange={set('treatment')}><option value="">Category default ({cat?.default_treatment ?? 'operating'})</option><option value="operating">Operating expense</option><option value="capital">Capital expenditure (asset)</option><option value="prepaid">Prepaid expense</option></select></Field>
      </details>

      <div className={s.field}>
        <label htmlFor="exp-docs">Supporting documents (optional)</label>
        <input id="exp-docs" className={s.input} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => { pick(e.target.files); e.target.value = '' }} aria-describedby="exp-docs-h" />
        <span id="exp-docs-h" className={s.sub}>PDF, JPEG or PNG, up to 5 MB each, at most 10.</span>
        {files.length > 0 ? <ul style={{ paddingLeft: '1.1rem', margin: '0.25rem 0' }}>{files.map((x) => <li key={x.name + x.size} className={s.fileRow}>{x.name} <span className={s.sub}>{Math.ceil(x.size / 1024)} KB</span> {attached.includes(`${x.name}:${x.size}`) ? <StatusBadge tone="ok">Attached</StatusBadge> : <button type="button" className={s.btnQuiet} onClick={() => setFiles(files.filter((y) => y !== x))} aria-label={`Remove ${x.name}`}>Remove</button>}</li>)}</ul> : null}
        {err?.field === 'documents' ? <span className={s.fieldError} role="alert">{err.message}</span> : null}
      </div>

      {err && !err.field ? <p className={s.fieldError} role="alert">{err.message}</p> : null}
      {partial ? <div className={s.stateError} role="alert"><strong>The draft was saved, but not everything finished:</strong><ul>{partial.map((p) => <li key={p}>{p}</li>)}</ul><p>Your entries are kept. Choose Retry to continue from where it stopped; the draft will not be created twice.</p></div> : null}
      <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={cancel}>Cancel</button><button type="button" className={s.btn} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : partial ? 'Retry' : 'Save draft'}</button></div>
      <hr />
      <OpForm compact title="Add a vendor" path={`apartments/${apartmentId}/ops/vendor/add`} submit="Add vendor" fields={[{ name: 'name', label: 'Vendor name', required: true }]} />
      <OpForm compact title="Add a custom category" path={`apartments/${apartmentId}/ops/expense/add-category`} submit="Add category" fields={[{ name: 'code', label: 'Code (capital letters, digits, _)', required: true }, { name: 'name', label: 'Name', required: true }, { name: 'defaultTreatment', label: 'Default treatment', type: 'select', required: true, initial: 'operating', options: [{ value: 'operating', label: 'Operating' }, { value: 'capital', label: 'Capital' }, { value: 'prepaid', label: 'Prepaid' }] }]} />

      <dialog ref={discard} className={s.dialog} aria-labelledby="discard-title">
        <h2 id="discard-title">Discard this expense?</h2><p>What you entered has not been saved.</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => discard.current?.close()}>Keep editing</button><button type="button" className={s.btnDanger} onClick={() => { discard.current?.close(); notify('info', 'The entry was discarded.'); onCancel() }}>Discard</button></div>
      </dialog>
      <dialog ref={shift} className={s.dialog} aria-labelledby="shift-title" onCancel={() => answerShift(false)}>
        <h2 id="shift-title">That billing cycle was just published</h2>
        <p>Published bills are never changed. Recovery of this expense can begin in {shiftMonth ? monthLabel(shiftMonth) : 'the next open cycle'} instead.</p>
        <div className={s.actions}><button type="button" className={s.btnQuiet} onClick={() => answerShift(false)}>Do not continue</button><button type="button" className={s.btn} onClick={() => answerShift(true)}>Start in {shiftMonth ? monthLabel(shiftMonth) : 'the next cycle'}</button></div>
      </dialog>
    </aside>
  )
}

/** The first open cycle for the expense on or after a month (the database decides; this is only for the confirmation wording). */
async function readNextOpen(apartmentId: string, expenseDate: string, from: string): Promise<string> {
  const r = await loadCycle(apartmentId, expenseDate)
  if (!r.ok) return from
  return r.data.default_month >= from ? r.data.default_month : r.data.next_month
}

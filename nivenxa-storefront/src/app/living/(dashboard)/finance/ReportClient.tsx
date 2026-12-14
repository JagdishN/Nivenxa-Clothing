'use client'
import { useState } from 'react'
import { callFinance } from '@/lib/living/api/clientFinance'
import { StatusBadge } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'

type J = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- the report is an opaque database result rendered as a table
const GRAN = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['annual', 'Calendar year'], ['financial_year', 'Financial year'], ['custom', 'Custom range']]
const METRICS: [string, string][] = [['billed', 'Billed'], ['collections', 'Collections'], ['expenditure', 'Expenditure'], ['cash_receipts', 'Cash receipts'], ['cash_payments', 'Cash payments'], ['advances_received', 'Advances received']]
const fmt = (n: unknown) => Number(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const ROWS: [string, (st: J) => unknown][] = [
  ['Billed (maintenance + water + recovery)', (x) => Number(x.billing?.maintenance ?? 0) + Number(x.billing?.water ?? 0) + Number(x.billing?.recovery ?? 0)],
  ['Collections received', (x) => x.collections?.received], ['Collections net of reversals', (x) => x.collections?.net],
  ['Outstanding at start', (x) => x.outstanding?.opening], ['Outstanding at end', (x) => x.outstanding?.closing],
  ['Operating expenditure', (x) => x.expenditure?.operating], ['Capital expenditure', (x) => x.expenditure?.capital],
  ['Bank at start', (x) => x.cash?.bank?.opening], ['Bank receipts', (x) => x.cash?.bank?.receipts], ['Bank payments', (x) => x.cash?.bank?.payments], ['Bank at end', (x) => x.cash?.bank?.closing],
  ['Cash in hand at end', (x) => x.cash?.cash_in_hand?.closing],
  ['Advances held at end', (x) => x.advances?.closing], ['Owed to vendors at end', (x) => x.liabilities?.vendors?.closing], ['Reimbursements payable at end', (x) => x.liabilities?.reimbursements_payable?.closing],
]
/** Historical financial report from the ledger; each figure is kept separate (billed, collected, outstanding, spent, cash, liabilities, advances). A drill-down lists the transactions behind a figure. */
export default function ReportClient({ apartmentId }: { apartmentId: string }) {
  const y = new Date().getFullYear()
  const [g, setG] = useState('financial_year'), [from, setFrom] = useState(`${y}-04-01`), [to, setTo] = useState(new Date().toISOString().slice(0, 10)), [cmp, setCmp] = useState(true)
  const [rep, setRep] = useState<J | null>(null), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false), [lines, setLines] = useState<J | null>(null)
  async function run() {
    setBusy(true); setMsg(null); setLines(null)
    const r = await callFinance<J>(`apartments/${apartmentId}/ops/report/financial`, { granularity: g, from, to, compare: cmp }); setBusy(false)
    if (!r.ok) { setRep(null); setMsg(r.explanation ? `${r.message} ${r.explanation}` : r.message); return }
    setRep(r.data)
  }
  async function drill(metric: string) {
    setBusy(true); const r = await callFinance<J>(`apartments/${apartmentId}/ops/report/lines`, { metric, from, to, limit: 100 }); setBusy(false)
    if (!r.ok) { setMsg(r.message); return }
    setLines(r.data)
  }
  const periods: J[] = rep?.periods ?? []
  return (
    <div>
      <form className={s.panel} aria-label="Report range" onSubmit={(e) => { e.preventDefault(); void run() }}>
        <div className={s.field}><label htmlFor="rp-g">Period type</label><select id="rp-g" className={s.select} value={g} onChange={(e) => setG(e.target.value)}>{GRAN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className={s.field}><label htmlFor="rp-f">From</label><input id="rp-f" type="date" className={s.input} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className={s.field}><label htmlFor="rp-t">To</label><input id="rp-t" type="date" className={s.input} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <label className={s.check}><input type="checkbox" checked={cmp} onChange={(e) => setCmp(e.target.checked)} /> Compare with the previous period</label>
        <div className={s.actions}><button type="submit" className={s.btn} disabled={busy}>{busy ? 'Working…' : 'Show report'}</button></div>
      </form>
      {msg ? <p role="alert"><StatusBadge tone="bad">{msg}</StatusBadge></p> : null}
      {rep ? (
        <section aria-label="Report">
          <div className={s.tableWrap}><table className={s.table}><caption>Financial report ({String(rep.granularity).replace('_', ' ')})</caption>
            <thead><tr><th scope="col">Figure</th>{periods.map((p, i) => <th key={i} className={s.num} scope="col">{String(p.label)}{p.partial ? ' (to date)' : ''}</th>)}{cmp && periods.length === 1 && periods[0].previous ? <th className={s.num} scope="col">Previous: {String(periods[0].previous.label)}</th> : null}</tr></thead>
            <tbody>{ROWS.map(([label, get]) => <tr key={label}><td>{label}</td>{periods.map((p, i) => <td key={i} className={s.num}>{fmt(get(p.statement ?? {}))}</td>)}{cmp && periods.length === 1 && periods[0].previous ? <td className={s.num}>{fmt(get(periods[0].previous.statement ?? {}))}</td> : null}</tr>)}</tbody></table></div>
          <p className={s.actions}>{['xlsx', 'csv', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartmentId}/export/financial-report?format=${f}&granularity=${g}&from=${from}&to=${to}`}>Download {f.toUpperCase()}</a>)}</p>
          <h3>See the transactions behind a figure</h3>
          <div className={s.actions}>{METRICS.map(([m, l]) => <button key={m} type="button" className={s.btnQuiet} disabled={busy} onClick={() => void drill(m)}>{l}</button>)}</div>
        </section>) : null}
      {lines ? (
        <section aria-label="Drill-down"><h3>{String(lines.metric).replace('_', ' ')}: {lines.total_lines} line(s), total {fmt(lines.total_amount)}</h3>
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Transactions behind the figure</caption><thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col">Flat</th><th scope="col">Account</th><th className={s.num} scope="col">Amount</th></tr></thead>
            <tbody>{(lines.lines as J[]).map((l, i) => <tr key={i}><td>{String(l.date).slice(0, 10)}</td><td>{String(l.description ?? l.kind)}</td><td>{String(l.flat_no ?? '')}</td><td>{String(l.account ?? '')}</td><td className={s.num}>{fmt(l.amount)} {l.side === 'credit' ? 'Cr' : 'Dr'}</td></tr>)}</tbody></table></div></section>) : null}
    </div>
  )
}

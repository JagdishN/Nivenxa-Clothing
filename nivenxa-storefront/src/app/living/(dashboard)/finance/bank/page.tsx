import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ImportPanel from '../ImportPanel'
import BankLineActions from '../BankLineActions'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Bank reconciliation: import a statement (reviewed before it is kept), match lines to ledger transactions, record payments from a line, see recorded payments no statement supports, and sign off.
// A payment screenshot or UPI reference is never proof of settlement: only a matched statement line is.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const rd = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); return { value: r.ok ? (r.value as Row[]) : [] } }
const num = (x: unknown) => Number(x ?? 0)

export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership } = await requireMembership()
  const admin = membership.role === 'admin'
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Bank reconciliation" /><ErrorState title="Bank reconciliation is for the apartment's managers." /></div>
  const av = await readView(supabase, 'moneyAccounts', apartment.id, {}, { all: true, order: 'name' })
  if (!av.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Bank reconciliation" /><ErrorState title="Bank reconciliation is for the apartment's managers." /></div>
  const accounts = (av.value as Row[]).filter((a) => a.kind === 'bank')
  if (accounts.length === 0) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Bank reconciliation" /><EmptyState title="No bank account is set up" hint="Add a bank account in Apartment setup first." /></div>
  const want = typeof sp.account === 'string' && /^[0-9a-f-]{36}$/i.test(sp.account) ? sp.account : null
  const acct = accounts.find((a) => String(a.money_account_id) === want) ?? accounts[0]
  const aid = String(acct.money_account_id)
  const lines = ((await rd(supabase, 'bankLines', apartment.id, { money_account_id: aid }, { all: true, order: 'txn_date' })).value ?? []) as Row[]
  const open = lines.filter((l) => l.match_status !== 'matched')
  const book = (((await rd(supabase, 'bankBookItems', apartment.id, { money_account_id: aid }, { all: true, order: 'txn_date' })).value ?? []) as Row[]).filter((b) => b.statement_status !== 'seen')
  const statements = (((await rd(supabase, 'bankStatements', apartment.id, { money_account_id: aid }, { all: true, order: 'created_at' })).value ?? []) as Row[])
  const stagedSt = statements.filter((x) => x.status === 'staged')
  const staged = await Promise.all(stagedSt.map(async (x) => ({ x, rows: (((await rd(supabase, 'bankStageRows', apartment.id, { statement_id: String(x.statement_id) }, { all: true, order: 'row_no' })).value ?? []) as Row[]) })))
  const recs = (((await rd(supabase, 'bankReconciliations', apartment.id, { money_account_id: aid }, { all: true, order: 'signed_at' })).value ?? []) as Row[])
  const flats = (((await rd(supabase, 'flatDirectory', apartment.id, {}, { all: true, order: 'flat_no' })).value ?? []) as Row[]).map((f) => ({ value: String(f.flat_id), label: `Flat ${f.flat_no}` }))
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Bank reconciliation" sub="Match the bank statement to the books. A recorded payment is proven only when a statement line supports it." />
      {accounts.length > 1 ? <nav aria-label="Bank accounts" className={s.toolbar}>{accounts.map((a) => <a key={String(a.money_account_id)} href={`/living/finance/bank?account=${a.money_account_id}`} aria-current={a.money_account_id === acct.money_account_id ? 'page' : undefined}>{String(a.name)}</a>)}</nav> : null}
      <div className={s.cards}><StatCard label="Account" value={String(acct.name)} /><StatCard label="Statement lines not fully matched" value={open.length} /><StatCard label="Recorded but not seen on a statement" value={book.length} /></div>
      <p className={s.actions}>{['xlsx', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/bank-reconciliation?format=${f}&account=${aid}`}>Download {f.toUpperCase()}</a>)}</p>
      <ImportPanel apartmentId={apartment.id} kind="bank" accountId={aid} label="Import a bank statement" />
      {staged.map(({ x, rows }) => (
        <div key={String(x.statement_id)} className={s.panel}><h3 style={{ marginTop: 0 }}>Awaiting confirmation: {String(x.source_name)}</h3>
          <p>{num(x.new_count)} new, {num(x.duplicate_count)} already imported (skipped), {num(x.error_count)} error(s).</p>
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Staged statement rows</caption><thead><tr><th scope="col">Row</th><th scope="col">Status</th><th scope="col">Line</th><th scope="col">Messages</th></tr></thead>
            <tbody>{rows.slice(0, 300).map((r) => <tr key={String(r.row_no)}><td>{String(r.row_no)}</td><td><StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'duplicate' ? 'warn' : 'ok'}>{String(r.status)}</StatusBadge></td><td>{Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ')}</td><td>{Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : String(r.messages ?? '')}</td></tr>)}</tbody></table></div>
          <div className={s.actions}>{num(x.error_count) === 0 ? <ActionButton path={`apartments/${apartment.id}/ops/bank/import-confirm`} label="Confirm import" body={{ statementId: x.statement_id }} needsKey /> : null}<ActionButton path={`apartments/${apartment.id}/ops/bank/import-discard`} label="Discard" quiet body={{ statementId: x.statement_id }} /></div>
        </div>))}
      <section aria-label="Statement lines"><h2>Statement lines to match</h2>
        {open.length === 0 ? <EmptyState title="Every statement line is matched" /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Unmatched statement lines</caption><thead><tr><th scope="col">Date</th><th scope="col">Reference</th><th scope="col">Description</th><th scope="col">In / out</th><th className={s.num} scope="col">Amount</th><th className={s.num} scope="col">Still to match</th><th scope="col">Action</th></tr></thead>
            <tbody>{open.map((l) => <tr key={String(l.line_id)}><td>{String(l.txn_date).slice(0, 10)}</td><td>{String(l.reference ?? '')}</td><td>{String(l.description ?? '')}</td><td>{l.direction === 'credit' ? 'In' : 'Out'}</td><td className={s.num}><Money value={l.amount} /></td><td className={s.num}><Money value={l.unmatched} /></td>
              <td><BankLineActions apartmentId={apartment.id} lineId={String(l.line_id)} remaining={num(l.unmatched)} direction={String(l.direction)} flats={flats} /></td></tr>)}</tbody></table></div>)}
      </section>
      <section aria-label="Not on statement"><h2>Recorded in the books, not seen on a statement</h2>
        <p className={s.sub}>A payment screenshot or UPI reference does not settle a payment. These stay unproven until a statement line is matched to them.</p>
        {book.length === 0 ? <EmptyState title="Nothing is waiting" /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Book items without statement support</caption><thead><tr><th scope="col">Date</th><th scope="col">What</th><th scope="col">Flat</th><th scope="col">In / out</th><th className={s.num} scope="col">Not seen</th></tr></thead>
            <tbody>{book.map((b) => <tr key={String(b.txn_id)}><td>{String(b.txn_date).slice(0, 10)}</td><td>{String(b.description ?? b.kind)}</td><td>{String(b.flat_no ?? '')}</td><td>{b.direction === 'in' ? 'In' : 'Out'}</td><td className={s.num}><Money value={b.not_seen_on_statement} /></td></tr>)}</tbody></table></div>)}
      </section>
      <section aria-label="Reconcile"><h2>Reconcile and sign off</h2>
        <p className={s.sub}>Enter the statement date and closing balance. Sign-off is refused while an amount is unexplained, unless an administrator accepts the difference and says why.</p>
        <OpForm title="Reconciliation statement" path={`apartments/${apartment.id}/ops/bank/signoff`} needsKey submit="Sign off" fixed={{ accountId: aid }} fields={[
          { name: 'asOf', label: 'Statement date', type: 'date', required: true, initial: today }, { name: 'closing', label: 'Bank closing balance', type: 'number', required: true }, { name: 'note', label: 'Note (at least 10 characters if accepting a difference)' },
          ...(admin ? [{ name: 'acceptVariance', label: 'Accept the unexplained difference (administrator)', type: 'checkbox' as const }] : [])]} />
        {recs.length ? <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Signed reconciliations</caption><thead><tr><th scope="col">As of</th><th className={s.num} scope="col">Bank closing</th><th className={s.num} scope="col">Books</th><th className={s.num} scope="col">Unexplained</th><th scope="col">Note</th></tr></thead>
          <tbody>{recs.map((r) => <tr key={String(r.reconciliation_id)}><td>{String(r.as_of).slice(0, 10)}</td><td className={s.num}><Money value={r.bank_closing} /></td><td className={s.num}><Money value={r.book_balance} /></td><td className={s.num}><Money value={r.unexplained} /> {r.variance_accepted ? <StatusBadge tone="warn">accepted</StatusBadge> : null}</td><td>{String(r.note ?? '')}</td></tr>)}</tbody></table></div> : null}
      </section>
    </div>
  )
}

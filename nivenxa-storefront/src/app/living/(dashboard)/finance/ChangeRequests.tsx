import { EmptyState, Money, StatusBadge, type Tone } from './ui'
import OpForm from './OpForm'
import ActionButton from './ActionButton'
import s from './ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const KIND: Record<string, string> = { billing_config: 'Billing settings', water_supply_mode: 'Water supply mode', category_policy: 'Expense category policy', maintenance_policy: 'Maintenance policy', water_tariff: 'Water tariff', supplementary_period: 'Supplementary period', service_gap_decision: 'Service gap decision', approval_rule: 'Approval rule', maintenance_budget: 'Maintenance budget', budget_outcome: 'Budget outcome' }
const STATUS_TONE: Record<string, Tone> = { proposed: 'warn', approved: 'info', applied: 'ok', rejected: 'bad', withdrawn: 'neutral', stale: 'bad', applying: 'info' }
const BASIS: Record<string, { tone: Tone; label: string }> = { exact: { tone: 'ok', label: 'Exact' }, estimated: { tone: 'warn', label: 'Estimated' }, partial: { tone: 'warn', label: 'Partial estimate' }, undetermined: { tone: 'bad', label: 'Undetermined' } }

/** Every configuration change waiting for, or past, a decision, with how its financial impact is known (exact, estimated, partial or undetermined). All decisions go through the database's approval rules; this list only shows them. */
export default function ChangeRequests({ apartmentId, changes, impacts, kinds }: { apartmentId: string; changes: Row[] | null; impacts: Row[] | null; kinds?: string[] }) {
  if (changes === null) return <EmptyState title="Change requests are not available for this apartment yet" hint="The approval lifecycle has not been installed." />
  const rows = changes.filter((c) => !kinds || kinds.includes(String(c.kind))).sort((a, b) => String(b.proposed_at).localeCompare(String(a.proposed_at)))
  const imp = new Map((impacts ?? []).map((i) => [String(i.request_id), i]))
  const A = `apartments/${apartmentId}/ops/change`
  if (rows.length === 0) return <EmptyState title="No change requests yet" hint="A change to the tariff or supply mode is proposed first, decided by the people your approval rules name, and only then applied." />
  return (
    <div>
      {rows.map((c) => { const i = imp.get(String(c.request_id)); const b = BASIS[String(i?.basis ?? (c.impact_known ? 'exact' : 'undetermined'))]; const id = String(c.request_id); const st = String(c.status); return (
        <section key={id} className={s.panel} aria-label={`${KIND[String(c.kind)] ?? c.kind} from ${String(c.effective_from).slice(0, 7)}`}>
          <h3 style={{ marginTop: 0 }}>{KIND[String(c.kind)] ?? String(c.kind)} · from {String(c.effective_from).slice(0, 7)} <StatusBadge tone={STATUS_TONE[st] ?? 'neutral'}>{st}</StatusBadge> <StatusBadge tone="neutral">{String(c.class)}</StatusBadge></h3>
          <p>{String(c.reason ?? '')}</p>
          <p><StatusBadge tone={b.tone}>{b.label} impact</StatusBadge> {i?.impact_amount !== null && i?.impact_amount !== undefined ? <><Money value={i.impact_amount} />{i.impact_percent !== null && i.impact_percent !== undefined ? ` (${i.impact_percent}%)` : ''} </> : null}<span className={s.sub}>{String(i?.note ?? (c.impact_known ? 'computed exactly from the proposed configuration' : 'the financial impact cannot be determined in advance; the conservative extra approval applies under a threshold rule'))}</span></p>
          {c.extra_approval ? <p><StatusBadge tone="warn">Extra approval required</StatusBadge> <span className={s.sub}>Under the approval rule ({String(c.rule_mode ?? 'default')}) a second person must also approve.</span></p> : null}
          {c.status_note ? <p className={s.sub}>{String(c.status_note)}</p> : null}
          {st === 'proposed' ? <div className={s.actions}>
            <OpForm compact title="Approve" path={`${A}/decide`} submit="Approve" fixed={{ requestId: id, approve: true, confirm: true }} fields={[{ name: 'note', label: 'Decision note', required: true }]} />
            <OpForm compact title="Reject" path={`${A}/decide`} submit="Reject" fixed={{ requestId: id, approve: false, confirm: true }} fields={[{ name: 'note', label: 'Reason for rejecting', required: true }]} />
          </div> : null}
          {st === 'approved' ? <div className={s.actions}><ActionButton path={`${A}/apply`} body={{ requestId: id, confirm: true }} label="Apply the change" confirm="Applying revalidates the change against today's data and then installs it. If anything has changed it is refused and the request becomes stale. Apply now?" /></div> : null}
          {st === 'proposed' || st === 'approved' ? <OpForm compact title="Withdraw" path={`${A}/withdraw`} submit="Withdraw" fixed={{ requestId: id }} fields={[{ name: 'reason', label: 'Reason for withdrawing', required: true }]} /> : null}
        </section>) })}
    </div>
  )
}

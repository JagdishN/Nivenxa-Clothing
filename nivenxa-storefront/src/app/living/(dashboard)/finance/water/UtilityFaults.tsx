import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—')
const STATUS: Record<string, { tone: 'ok' | 'warn' | 'bad' | 'info'; label: string }> = { reported: { tone: 'warn', label: 'Reported' }, confirmed: { tone: 'bad', label: 'Confirmed: using an authorised estimate' }, replaced: { tone: 'ok', label: 'Replaced' }, closed: { tone: 'info', label: 'Closed' } }

/** Broken common-area and source meters. No flat is charged for these, so there is no escalation: what is tracked is the fault, an AUTHORISED estimate of the units (the meter's own last valid consumption, or a manager's figure with a reason),
 *  its entry as an ESTIMATED reading for each affected month, and the replacement. Flat meters use the flat meter process above. */
export default function UtilityFaults({ apartmentId, today, month, meters, faults }: { apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[] }) {
  const A = `apartments/${apartmentId}/ops/utility-fault`
  const meterOpts = meters.filter((m) => !m.removed_on && (m.scope === 'common' || m.scope === 'source')).map((m) => ({ value: String(m.id), label: `${m.serial} · ${m.scope}` }))
  const reported = faults.filter((f) => f.status === 'reported').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · reported ${d(f.reported_on)}` }))
  const open = faults.filter((f) => f.status === 'reported' || f.status === 'confirmed').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · ${f.status}` }))
  return (
    <section aria-label="Common-area and source meter faults" style={{ marginTop: '1.5rem' }}>
      <h2>Common-area and source meters</h2>
      <p className={s.sub}>A broken common or source meter is estimated by an authorised manager and entered as an estimated reading; it is never recorded as an exact one. No flat is charged an escalation for it.</p>
      {faults.length === 0 ? <EmptyState title="No common-area or source meter has been reported" /> : (
        <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Common-area and source meter faults</caption><thead><tr><th>Meter</th><th>Status</th><th>Reported</th><th className={s.num}>Estimate (units)</th><th>Basis</th><th className={s.num}>Months estimated</th><th /></tr></thead>
          <tbody>{faults.map((f) => { const st = STATUS[String(f.status)] ?? { tone: 'info' as const, label: String(f.status) }; return (
            <tr key={String(f.fault_id)}><td>{f.serial}<div className={s.sub}>{String(f.scope)}</div></td>
              <td><StatusBadge tone={st.tone}>{st.label}</StatusBadge>{f.overdue ? <> <StatusBadge tone="bad">Overdue</StatusBadge></> : null}</td>
              <td>{d(f.reported_on)}<div className={s.sub}>{String(f.reason ?? '')}</div></td>
              <td className={s.num}>{f.est_units ?? '—'}</td>
              <td>{f.est_kind === 'authorised_estimate' ? <>Authorised estimate<div className={s.sub}>{String(f.est_note ?? '')}</div></> : f.est_kind ? `Last valid consumption (${String(f.est_basis_month ?? '').slice(0, 7)})` : '—'}</td>
              <td className={s.num}>{String(f.estimates_applied)}</td>
              <td>{f.status === 'confirmed' ? <ActionButton quiet path={`${A}/apply-estimate`} body={{ faultId: f.fault_id, month }} label="Enter this month's estimate" /> : null}
                {f.status === 'reported' || f.status === 'confirmed' ? <ActionButton quiet path={`${A}/close`} body={{ faultId: f.fault_id, reason: 'Repaired, the meter reads correctly again' }} label="Mark repaired" confirm="Close this fault because the meter has been repaired? Estimates stop." /> : null}</td></tr>) })}</tbody></table></div>)}
      <div className={s.layout}>
        <OpForm title="Report a broken common-area or source meter" path={`${A}/report`} submit="Report" fields={[{ name: 'meterId', label: 'Meter', type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: 'Date noticed', type: 'date', required: true, initial: today }, { name: 'reason', label: 'What is wrong', required: true }, { name: 'deadline', label: 'Replace by (optional)', type: 'date' }]} />
        <OpForm title="Confirm a fault and authorise the estimate" path={`${A}/confirm`} submit="Confirm" fields={[{ name: 'faultId', label: 'Reported fault', type: 'select', required: true, options: reported }, { name: 'units', label: 'Authorised estimate in units (leave empty to use the meter\'s last valid consumption)', type: 'number' }, { name: 'note', label: 'Reason for the figure (needed when you enter one)' }]} />
        <OpForm title="Record the replacement" path={`${A}/replace`} submit="Record replacement" fields={[{ name: 'faultId', label: 'Fault', type: 'select', required: true, options: open }, { name: 'newSerial', label: 'New meter serial number', required: true }, { name: 'on', label: 'Replaced on', type: 'date', required: true, initial: today }, { name: 'oldFinal', label: 'Final reading of the old meter', type: 'number', required: true }, { name: 'newOpening', label: 'Opening reading of the new meter', type: 'number', required: true }, { name: 'reason', label: 'Reason', required: true }]} />
      </div>
    </section>
  )
}

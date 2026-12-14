import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import { EvidenceUpload, FaultCharges, PolicyForm } from './FaultClient'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—')
const STATUS: Record<string, { tone: 'ok' | 'warn' | 'bad' | 'info'; label: string }> = { reported: { tone: 'warn', label: 'Reported' }, confirmed: { tone: 'bad', label: 'Confirmed: estimating' }, replaced: { tone: 'ok', label: 'Replaced and verified' }, closed: { tone: 'info', label: 'Closed' } }

/** The broken-meter lifecycle, in context: report, confirm (with the estimation baseline), notices and deadlines, estimated and escalation charges, replacement (owner- or association-funded, with costs and evidence), verification, and recovery from the flat. Every rule is decided by the database; this screen only shows state and offers the next step for each fault. */
export default function MeterFaults({ apartmentId, today, month, meters, faults, notices, charges, replacements, evidence, policy, health, expenses, periodId, periodStatus }: {
  apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[]; notices: Row[]; charges: Row[]; replacements: Row[]; evidence: Row[]; policy: Row[]; health: Row | null; expenses: Row[]; periodId: string | null; periodStatus: string | null }) {
  const A = `apartments/${apartmentId}/ops/meter-fault`
  const meterOpts = meters.filter((m) => !m.removed_on && m.scope === 'flat').map((m) => ({ value: String(m.id), label: `${m.serial}` }))
  const cur = policy[0]
  const repOf = (fid: string) => replacements.find((r) => String(r.fault_id) === fid)
  const expOpts = expenses.map((e) => ({ value: String(e.expense_id ?? e.id), label: `${String(e.description ?? 'Expense')} · ${Number(e.amount ?? 0)}` }))
  return (
    <div>
      <div className={s.panel}>
        <h2 style={{ marginTop: 0 }}>Meter health</h2>
        <p className={s.sub}>{health ? `${Number(health.meters_in_service)} flat meters in service · ${Number(health.faults_reported)} reported · ${Number(health.faults_confirmed)} confirmed (${Number(health.faults_overdue)} overdue) · ${Number(health.replacements_awaiting_verification)} replacement${Number(health.replacements_awaiting_verification) === 1 ? '' : 's'} awaiting verification` : 'No summary available.'}</p>
        <div className={s.actions}><ActionButton path={`${A}/run`} label="Create due reminders and notices" quiet /></div>
        <p className={s.sub}>Notices are recorded for the flat&apos;s residents and managers in the system; no e-mail or text message is sent.</p>
      </div>
      <div className={s.layout}>
        <div>
          <OpForm title="Report a faulty meter" path={`${A}/report`} submit="Report fault" fixed={{ reportedOn: today }} fields={[
            { name: 'meterId', label: 'Meter', type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: 'Date noticed', type: 'date', required: true, initial: today }, { name: 'reason', label: 'What is wrong', required: true }]} />
          <PolicyForm apartmentId={apartmentId} today={today} />
        </div>
        <div>
          <div className={s.panel}>
            <h3 style={{ marginTop: 0 }}>Policy in force</h3>
            {cur ? <p>From {d(cur.effective_from)}: grace {Number(cur.grace_days)} days, replacement deadline {Number(cur.deadline_days)} days, reminders every {Number(cur.reminder_days)} days; escalation {cur.escalation_enabled ? `on, up to ${Number(cur.max_multiplier)}× the original baseline (${JSON.stringify(cur.escalation)})` : 'off'}; association replacement {cur.association_may_replace ? `allowed after ${Number(cur.association_notice_days)} days of notice` : 'not allowed'}.</p> : <p className={s.sub}>No policy is recorded. A confirmed fault is estimated only: no deadline, no escalation and no association replacement.</p>}
          </div>
          {periodId ? <FaultCharges periodId={periodId} status={String(periodStatus)} month={month} /> : <div className={s.panel}><p className={s.sub}>Open the water billing for {month.slice(0, 7)} to see its estimated charges.</p></div>}
        </div>
      </div>
      <h2>Faults</h2>
      {faults.length === 0 ? <EmptyState title="No meter fault has been reported." hint="Report a meter when it stops, jams or reads erratically; its flat is estimated only after a manager confirms it." /> : faults.map((f) => {
        const id = String(f.fault_id), st = STATUS[String(f.status)] ?? STATUS.reported, rep = repOf(id)
        const files = evidence.filter((e) => String(e.subject_id) === id || (rep && String(e.subject_id) === String(rep.replacement_id)))
        const fn = notices.filter((n) => String(n.fault_id) === id), fc = charges.filter((c) => String(c.fault_id) === id)
        return (
          <section key={id} className={s.panel} aria-label={`Fault, meter ${f.serial}`}>
            <h3 style={{ marginTop: 0 }}>Meter {String(f.serial)} · flat {String(f.flat_no)} <StatusBadge tone={f.overdue ? 'bad' : st.tone}>{f.overdue ? 'Overdue' : st.label}</StatusBadge></h3>
            <p>{String(f.reason)} (reported {d(f.reported_on)}).{f.status === 'confirmed' ? ` Estimated at ${Number(f.baseline_amount)} per cycle (${String(f.baseline_note ?? '')}).${f.deadline_on ? ` Replace by ${d(f.deadline_on)}${f.days_to_deadline !== null ? ` (${Number(f.days_to_deadline) >= 0 ? `${Number(f.days_to_deadline)} days left` : `${-Number(f.days_to_deadline)} days overdue`})` : ''}.` : ' No deadline: no policy was recorded when it was confirmed.'}` : ''}</p>
            {Number(f.estimated_charged) > 0 ? <p className={s.sub}>Charged so far: estimated {Number(f.estimated_charged)}, escalation {Number(f.escalation_charged)} ({fc.length} charge{fc.length === 1 ? '' : 's'}).</p> : null}
            {rep ? <p>Replacement: {String(rep.old_serial)} → {String(rep.new_serial)} on {d(rep.replaced_on)}, {String(rep.funding)}-funded{Number(rep.purchase_cost) + Number(rep.installation_cost) > 0 ? `, cost ${Number(rep.purchase_cost) + Number(rep.installation_cost)}` : ''}; initial reading {Number(rep.new_initial)}{rep.old_final !== null ? `, final reading of the old meter ${Number(rep.old_final)}` : ', no final reading of the old meter'}. <StatusBadge tone={rep.status === 'verified' ? 'ok' : 'warn'}>{rep.status === 'verified' ? 'Verified' : 'Awaiting verification'}</StatusBadge></p> : null}
            {f.status === 'reported' ? <details><summary>Confirm the fault</summary>
              <OpForm compact path={`${A}/confirm`} submit="Confirm fault" fixed={{ faultId: id }} fields={[{ name: 'authorisedEstimate', label: 'Authorised estimate per cycle (only when no earlier valid charge exists)', type: 'number' }, { name: 'estimateReason', label: 'Reason for the estimate' }]} />
              <p className={s.sub}>Leave both empty to use the last valid water charge of this meter as the baseline. The flat is notified of the deadline and the policy.</p></details> : null}
            {f.status === 'confirmed' && !rep ? <details><summary>Record the replacement</summary>
              <OpForm compact path={`${A}/replace`} submit="Record replacement" fixed={{ faultId: id }} fields={[
                { name: 'newSerial', label: 'New meter serial number', required: true }, { name: 'replacedOn', label: 'Date of replacement', type: 'date', required: true, initial: today }, { name: 'newInitial', label: 'Initial reading of the new meter', type: 'number', required: true },
                { name: 'oldFinal', label: 'Final reading of the old meter (leave empty if it cannot be read)', type: 'number' }, { name: 'funding', label: 'Who paid', type: 'select', required: true, options: [{ value: 'owner', label: 'The flat owner' }, { value: 'association', label: 'The association' }] },
                { name: 'purchaseCost', label: 'Purchase cost', type: 'number' }, { name: 'installationCost', label: 'Installation cost', type: 'number' }, { name: 'note', label: 'Note' }]} />
              <p className={s.sub}>The association may replace a meter only under a policy that gives it the right, after the deadline and the notice period. Add the invoices below once it is recorded.</p></details> : null}
            {rep && rep.status === 'recorded' ? <details><summary>Verify the replacement</summary><OpForm compact path={`${A}/verify-replacement`} submit="Verify replacement" fixed={{ replacementId: String(rep.replacement_id) }} fields={[{ name: 'note', label: 'How it was verified', required: true }]} /><p className={s.sub}>Verification stops the estimate and any escalation after the month of the replacement.</p></details> : null}
            {rep && rep.funding === 'association' && rep.status === 'verified' && !rep.recovery_authorised ? <details><summary>Authorise recovering the cost from the flat (administrator)</summary><OpForm compact path={`${A}/authorise-recovery`} submit="Authorise recovery" fixed={{ replacementId: String(rep.replacement_id) }} fields={[{ name: 'note', label: 'Basis (the policy and the notice given)', required: true }]} /></details> : null}
            {rep && rep.recovery_authorised && !rep.expense_id ? <details><summary>Link the association&apos;s expense</summary><OpForm compact path={`${A}/link-expense`} submit="Link expense" fixed={{ replacementId: String(rep.replacement_id) }} fields={[{ name: 'expenseId', label: 'Expense (the amount must equal the recorded cost)', type: 'select', required: true, options: expOpts }]} /><p className={s.sub}>The expense becomes the responsibility of this one flat and is recovered through the expense recovery schedule, never as common maintenance.</p></details> : null}
            {['reported', 'confirmed'].includes(String(f.status)) ? <details><summary>Close the fault (repaired or not a fault)</summary><OpForm compact path={`${A}/close`} submit="Close fault" fixed={{ faultId: id }} fields={[{ name: 'reason', label: 'Why', required: true }]} /></details> : null}
            <div><EvidenceUpload apartmentId={apartmentId} kind="fault" subjectId={id} />{rep ? <> <EvidenceUpload apartmentId={apartmentId} kind="replacement" subjectId={String(rep.replacement_id)} /></> : null}</div>
            {files.length ? <ul>{files.map((e) => <li key={String(e.file_id)}><a href={`/api/v1/living/finance/apartments/${apartmentId}/meter-faults/evidence/${String(e.file_id)}`} target="_blank" rel="noreferrer">{String(e.original_name ?? 'file')}</a> ({String(e.purpose)})</li>)}</ul> : null}
            {fn.length ? <details><summary>Notices to the flat ({fn.length})</summary><ul>{fn.map((n) => <li key={String(n.notice_id)}>{d(n.due_on)} · {String(n.kind)}: {String(n.message)}</li>)}</ul></details> : null}
          </section>)
      })}
    </div>
  )
}

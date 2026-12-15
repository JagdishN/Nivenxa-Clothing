import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import { translator } from '@/app/living/_ui/i18n'
import { FAULT } from '@/app/living/_ui/text/waterFaults'
import { formatCurrency } from '@/lib/living/format'
import type { Lang } from '@/lib/living/i18n-shared'
import { EvidenceUpload, FaultCharges, PolicyForm } from './FaultClient'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—')
const TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info'> = { reported: 'warn', confirmed: 'bad', replaced: 'ok', closed: 'info' }

/** The broken-meter lifecycle, in context: report, confirm (with the estimate), notices and deadlines, estimated and increased charges, replacement (owner- or association-funded, with costs and evidence), verification, and recovery from the flat.
 *  Every rule is decided by the database; this screen only shows state and offers the next step for each fault. */
export default function MeterFaults({ apartmentId, today, month, meters, faults, notices, charges, replacements, evidence, policy, health, expenses, periodId, periodStatus, lang = 'en' }: {
  apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[]; notices: Row[]; charges: Row[]; replacements: Row[]; evidence: Row[]; policy: Row[]; health: Row | null; expenses: Row[]; periodId: string | null; periodStatus: string | null; lang?: Lang }) {
  const t = translator(FAULT, lang)
  const A = `apartments/${apartmentId}/ops/meter-fault`
  const meterOpts = meters.filter((m) => !m.removed_on && m.scope === 'flat').map((m) => ({ value: String(m.id), label: `${m.serial}` }))
  const cur = policy[0]
  const repOf = (fid: string) => replacements.find((r) => String(r.fault_id) === fid)
  const expOpts = expenses.map((e) => ({ value: String(e.expense_id ?? e.id), label: `${String(e.description ?? t('expenseWord'))} · ${formatCurrency(Number(e.amount ?? 0))}` }))
  const stText = (st: string) => (st in TONE ? t(`st_${st}` as 'st_reported') : st)
  return (
    <div>
      <div className={s.panel}>
        <h2 style={{ marginTop: 0 }}>{t('health')}</h2>
        <p className={s.sub}>{health ? t('healthLine', { a: Number(health.meters_in_service), b: Number(health.faults_reported), c: Number(health.faults_confirmed), d: Number(health.faults_overdue), e: Number(health.replacements_awaiting_verification) }) : t('noSummary')}</p>
        <div className={s.actions}>
          <Drawer label={t('report')}><OpForm path={`${A}/report`} submit={t('reportBtn')} effect={t('reportEffect')} fields={[
            { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: t('noticed'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('whatWrong'), required: true }]} /></Drawer>
          <ActionButton path={`${A}/run`} label={t('runReminders')} quiet />
          <Drawer quiet label={t('recordPolicy')}><PolicyForm apartmentId={apartmentId} today={today} /></Drawer>
        </div>
        <p className={s.sub}>{t('noOutbound')}</p>
      </div>
      <div className={s.panel}>
        <h3 style={{ marginTop: 0 }}>{t('policyInForce')}</h3>
        {cur ? <p>{t('policyLine', { from: d(cur.effective_from), g: Number(cur.grace_days), d: Number(cur.deadline_days), r: Number(cur.reminder_days), esc: cur.escalation_enabled ? t('escOn', { m: Number(cur.max_multiplier) }) : t('off'), assoc: cur.association_may_replace ? t('assocAfter', { n: Number(cur.association_notice_days) }) : t('notAllowed') })}</p> : <p className={s.sub}>{t('noPolicy')}</p>}
      </div>
      {periodId ? <FaultCharges periodId={periodId} status={String(periodStatus)} month={month} /> : <div className={s.panel}><p className={s.sub}>{t('openPeriodFirst', { month: month.slice(0, 7) })}</p></div>}
      <h2>{t('faults')}</h2>
      {faults.length === 0 ? <EmptyState title={t('noFaults')} hint={t('noFaultsHint')} /> : faults.map((f) => {
        const id = String(f.fault_id), st = String(f.status), rep = repOf(id)
        const files = evidence.filter((e) => String(e.subject_id) === id || (rep && String(e.subject_id) === String(rep.replacement_id)))
        const fn = notices.filter((n) => String(n.fault_id) === id), fc = charges.filter((c) => String(c.fault_id) === id)
        const days = f.days_to_deadline === null ? null : Number(f.days_to_deadline)
        const cost = rep ? Number(rep.purchase_cost) + Number(rep.installation_cost) : 0
        return (
          <section key={id} className={s.panel} aria-label={t('faultOf', { s: String(f.serial) })}>
            <h3 style={{ marginTop: 0 }}>{t('meterFlat', { s: String(f.serial), f: String(f.flat_no) })} <StatusBadge tone={f.overdue ? 'bad' : TONE[st] ?? 'info'}>{f.overdue ? t('overdue') : stText(st)}</StatusBadge></h3>
            <p>{t('reportedOn', { why: String(f.reason), d: d(f.reported_on) })}{st === 'confirmed' ? <> {t('estimatedAt', { a: formatCurrency(Number(f.baseline_amount)), note: String(f.baseline_note ?? '') })} {f.deadline_on ? <>{t('replaceBy', { d: d(f.deadline_on) })}{days !== null ? ` (${days >= 0 ? t('daysLeft', { n: days }) : t('daysOver', { n: -days })})` : ''}.</> : t('noDeadline')}</> : null}</p>
            {Number(f.estimated_charged) > 0 ? <p className={s.sub}>{t('chargedSoFar', { a: formatCurrency(Number(f.estimated_charged)), b: formatCurrency(Number(f.escalation_charged)), n: fc.length })}</p> : null}
            {rep ? <p>{t('replacement', { o: String(rep.old_serial), n: String(rep.new_serial), d: d(rep.replaced_on), who: rep.funding === 'association' ? t('f_association') : t('f_owner'), cost: cost > 0 ? t('costIs', { c: formatCurrency(cost) }) : '', i: Number(rep.new_initial), fin: rep.old_final !== null ? t('oldFinalIs', { v: Number(rep.old_final) }) : t('noOldFinal') })} <StatusBadge tone={rep.status === 'verified' ? 'ok' : 'warn'}>{rep.status === 'verified' ? t('verified') : t('awaitingVerify')}</StatusBadge></p> : null}
            <div className={s.actions}>
              {st === 'reported' ? <Drawer label={t('confirmFault')}><OpForm path={`${A}/confirm`} submit={t('confirmBtn')} fixed={{ faultId: id }} effect={t('confirmEffect')} fields={[{ name: 'authorisedEstimate', label: t('authEst'), type: 'number' }, { name: 'estimateReason', label: t('estReason') }]} /><p className={s.sub}>{t('confirmHint')}</p></Drawer> : null}
              {st === 'confirmed' && !rep ? <Drawer label={t('recordRepl')}><OpForm path={`${A}/replace`} submit={t('recordRepl')} fixed={{ faultId: id }} effect={t('replEffect')} fields={[
                { name: 'newSerial', label: t('newSerial'), required: true }, { name: 'replacedOn', label: t('replDate'), type: 'date', required: true, initial: today }, { name: 'newInitial', label: t('newInitial'), type: 'number', required: true },
                { name: 'oldFinal', label: t('oldFinal'), type: 'number' }, { name: 'funding', label: t('whoPaid'), type: 'select', required: true, options: [{ value: 'owner', label: t('owner') }, { value: 'association', label: t('association') }] },
                { name: 'purchaseCost', label: t('purchase'), type: 'number' }, { name: 'installationCost', label: t('install'), type: 'number' }, { name: 'note', label: t('note') }]} /><p className={s.sub}>{t('replHint')}</p></Drawer> : null}
              {rep && rep.status === 'recorded' ? <Drawer label={t('verify')}><OpForm path={`${A}/verify-replacement`} submit={t('verify')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('verifyHint')} fields={[{ name: 'note', label: t('howVerified'), required: true }]} /></Drawer> : null}
              {rep && rep.funding === 'association' && rep.status === 'verified' && !rep.recovery_authorised ? <Drawer quiet label={t('authRecovery')}><OpForm path={`${A}/authorise-recovery`} submit={t('authRecoveryBtn')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('authEffect')} fields={[{ name: 'note', label: t('basisNotice'), required: true }]} /></Drawer> : null}
              {rep && rep.recovery_authorised && !rep.expense_id ? <Drawer quiet label={t('linkExpense')}><OpForm path={`${A}/link-expense`} submit={t('linkBtn')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('linkHint')} fields={[{ name: 'expenseId', label: t('expenseEq'), type: 'select', required: true, options: expOpts }]} /></Drawer> : null}
              {['reported', 'confirmed'].includes(st) ? <Drawer quiet label={t('closeFault')}><OpForm path={`${A}/close`} submit={t('closeBtn')} fixed={{ faultId: id }} effect={t('closeEffect')} fields={[{ name: 'reason', label: t('why'), required: true }]} /></Drawer> : null}
            </div>
            <div><EvidenceUpload apartmentId={apartmentId} kind="fault" subjectId={id} />{rep ? <> <EvidenceUpload apartmentId={apartmentId} kind="replacement" subjectId={String(rep.replacement_id)} /></> : null}</div>
            {files.length ? <ul>{files.map((e) => <li key={String(e.file_id)}><a href={`/api/v1/living/finance/apartments/${apartmentId}/meter-faults/evidence/${String(e.file_id)}`} target="_blank" rel="noreferrer">{String(e.original_name ?? t('file'))}</a> ({String(e.purpose)})</li>)}</ul> : null}
            {fn.length ? <details><summary>{t('noticesN', { n: fn.length })}</summary><ul>{fn.map((n) => <li key={String(n.notice_id)}>{d(n.due_on)} · {String(n.kind)}: {String(n.message)}</li>)}</ul></details> : null}
          </section>)
      })}
    </div>
  )
}

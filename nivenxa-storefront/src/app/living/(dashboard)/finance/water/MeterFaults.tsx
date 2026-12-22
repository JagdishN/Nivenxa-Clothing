import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import type { ReactNode } from 'react'
import { Card, StatusBadge } from '@/app/living/_ui/ui'
import { Empty } from '@/app/living/_ui/PageTop'
import { InfoTile, InfoTiles } from '@/app/living/_ui/Views'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import { UtilityReportForm } from './UtilityFaults'
import v from './WaterViews.module.scss'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import { dayText, monthText } from '@/app/living/_ui/dates'
import { translator } from '@/app/living/_ui/i18n'
import { FAULT } from '@/app/living/_ui/text/waterFaults'
import { formatCurrency } from '@/lib/living/format'
import type { Lang } from '@/lib/living/i18n-shared'
import { EvidenceUpload, FaultCharges, PolicyForm } from './FaultClient'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info'> = { reported: 'warn', confirmed: 'warn', replaced: 'ok', closed: 'info' }

/** The broken-meter lifecycle, in context: report, confirm (with the estimate), notices and deadlines, estimated and increased charges, replacement (owner- or association-funded, with costs and evidence), verification, and recovery from the flat.
 *  Every rule is decided by the database; this screen only shows state and offers the next step for each fault. */
export default function MeterFaults({ apartmentId, today, month, faults, notices, charges, replacements, evidence, policy, health, expenses, periodId, periodStatus, lang = 'en', children }: {
  children?: ReactNode; apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[]; notices: Row[]; charges: Row[]; replacements: Row[]; evidence: Row[]; policy: Row[]; health: Row | null; expenses: Row[]; periodId: string | null; periodStatus: string | null; lang?: Lang }) {
  const t = translator(FAULT, lang), x = translator(TABS, lang), d = (v: unknown) => (v ? dayText(v, lang) : '—')
  const A = `apartments/${apartmentId}/ops/meter-fault`
  const cur = policy[0]
  const repOf = (fid: string) => replacements.find((r) => String(r.fault_id) === fid)
  const expOpts = expenses.map((e) => ({ value: String(e.expense_id ?? e.id), label: `${String(e.description ?? t('expenseWord'))} · ${formatCurrency(Number(e.amount ?? 0))}` }))
  const stText = (st: string) => (st in TONE ? t(`st_${st}` as 'st_reported') : st)
  const awaitingNew = faults.filter((f) => String(f.status) === 'confirmed' && !repOf(String(f.fault_id))).length
  const reportedN = faults.filter((f) => String(f.status) === 'reported').length
  const more = health ? [Number(health.faults_overdue) ? x('overdueN', { n: Number(health.faults_overdue) }) : '', Number(health.replacements_awaiting_verification) ? x('toVerifyN', { n: Number(health.replacements_awaiting_verification) }) : ''].filter(Boolean).join(' · ') : ''
  return (
    <div className={v.faultsGrid}>
      <div className={v.col}>
      <Card icon={['water', 'drop']} title={t('health')} line={x('healthLine')} actions={<ActionButton path={`${A}/run`} label={t('runReminders')} quiet />}>
        {health ? <InfoTiles>
          <InfoTile label={x('inService')} value={Number(health.meters_in_service)} />
          <InfoTile label={x('reportedT')} value={Number(health.faults_reported)} tone={Number(health.faults_reported) > 0 ? 'warn' : undefined} />
          <InfoTile label={x('confirmedT')} value={Number(health.faults_confirmed)} />
          <InfoTile label={x('awaitingNew')} value={awaitingNew} />
        </InfoTiles> : <p className={s.sub}>{t('noSummary')}</p>}
        {more ? <p className={s.sub}>{more}</p> : null}
        <p className={s.sub}>{t('noOutbound')}</p>
      </Card>
      <Card icon={['attention', 'alert']} title={t('faults')} help={t('noFaultsHint')} actions={reportedN ? <StatusBadge tone="warn">{x('nReported', { n: reportedN })}</StatusBadge> : undefined}>
      {faults.length === 0 ? <Empty icon="drop" text={t('noFaults')} /> : faults.map((f) => {
        const id = String(f.fault_id), st = String(f.status), rep = repOf(id)
        const files = evidence.filter((e) => String(e.subject_id) === id || (rep && String(e.subject_id) === String(rep.replacement_id)))
        const fn = notices.filter((n) => String(n.fault_id) === id), fc = charges.filter((c) => String(c.fault_id) === id)
        const days = f.days_to_deadline === null ? null : Number(f.days_to_deadline)
        const cost = rep ? Number(rep.purchase_cost) + Number(rep.installation_cost) : 0
        // what can be done now; a reported fault is a decision (it is confirmed or closed), so both choices are shown side by side
        const actions = [
          ...(st === 'reported' ? [{ id: 'confirm', label: t('confirmFault'), title: `${t('confirmFault')}: ${String(f.serial)}`, content: <><OpForm path={`${A}/confirm`} submit={t('confirmBtn')} fixed={{ faultId: id }} effect={t('confirmEffect')} fields={[{ name: 'authorisedEstimate', label: t('authEst'), type: 'number' }, { name: 'estimateReason', label: t('estReason') }]} /><p className={s.sub}>{t('confirmHint')}</p></> }] : []),
          ...(st === 'confirmed' && !rep ? [{ id: 'replace', label: t('recordRepl'), title: `${t('recordRepl')}: ${String(f.serial)}`, content: <><OpForm path={`${A}/replace`} submit={t('recordRepl')} fixed={{ faultId: id }} effect={t('replEffect')} fields={[
                { name: 'newSerial', label: t('newSerial'), required: true }, { name: 'replacedOn', label: t('replDate'), type: 'date', required: true, initial: today }, { name: 'newInitial', label: t('newInitial'), type: 'number', required: true },
                { name: 'oldFinal', label: t('oldFinal'), type: 'number' }, { name: 'funding', label: t('whoPaid'), type: 'select', required: true, options: [{ value: 'owner', label: t('owner') }, { value: 'association', label: t('association') }] },
                { name: 'purchaseCost', label: t('purchase'), type: 'number' }, { name: 'installationCost', label: t('install'), type: 'number' }, { name: 'note', label: t('note') }]} /><p className={s.sub}>{t('replHint')}</p></> }] : []),
          ...(rep && rep.status === 'recorded' ? [{ id: 'verify', label: t('verify'), title: `${t('verify')}: ${String(f.serial)}`, content: <OpForm path={`${A}/verify-replacement`} submit={t('verify')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('verifyHint')} fields={[{ name: 'note', label: t('howVerified'), required: true }]} /> }] : []),
          ...(rep && rep.funding === 'association' && rep.status === 'verified' && !rep.recovery_authorised ? [{ id: 'recover', label: t('authRecovery'), title: `${t('authRecovery')}: ${String(f.serial)}`, content: <OpForm path={`${A}/authorise-recovery`} submit={t('authRecoveryBtn')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('authEffect')} fields={[{ name: 'note', label: t('basisNotice'), required: true }]} /> }] : []),
          ...(rep && rep.recovery_authorised && !rep.expense_id ? [{ id: 'expense', label: t('linkExpense'), title: `${t('linkExpense')}: ${String(f.serial)}`, content: <OpForm path={`${A}/link-expense`} submit={t('linkBtn')} fixed={{ replacementId: String(rep.replacement_id) }} effect={t('linkHint')} fields={[{ name: 'expenseId', label: t('expenseEq'), type: 'select', required: true, options: expOpts }]} /> }] : []),
          ...(['reported', 'confirmed'].includes(st) ? [{ id: 'close', label: t('closeFault'), title: `${t('closeFault')}: ${String(f.serial)}`, content: <OpForm path={`${A}/close`} submit={t('closeBtn')} fixed={{ faultId: id }} effect={t('closeEffect')} fields={[{ name: 'reason', label: t('why'), required: true }]} /> }] : []),
        ]
        return (
          <section key={id} className={v.fault} aria-label={t('faultOf', { s: String(f.serial) })}><div className={v.faultText}>
            <h3>{t('meterFlat', { s: String(f.serial), f: String(f.flat_no) })} <StatusBadge tone={f.overdue ? 'warn' : TONE[st] ?? 'info'}>{f.overdue ? t('overdue') : stText(st)}</StatusBadge></h3>
            <p>{t('reportedOn', { why: String(f.reason), d: d(f.reported_on) })}{st === 'confirmed' ? <> {t('estimatedAt', { a: formatCurrency(Number(f.baseline_amount)), note: String(f.baseline_note ?? '') })} {f.deadline_on ? <>{t('replaceBy', { d: d(f.deadline_on) })}{days !== null ? ` (${days >= 0 ? t('daysLeft', { n: days }) : t('daysOver', { n: -days })})` : ''}.</> : t('noDeadline')}</> : null}</p>
            {Number(f.estimated_charged) > 0 ? <p className={s.sub}>{t('chargedSoFar', { a: formatCurrency(Number(f.estimated_charged)), b: formatCurrency(Number(f.escalation_charged)), n: fc.length })}</p> : null}
            {rep ? <p>{t('replacement', { o: String(rep.old_serial), n: String(rep.new_serial), d: d(rep.replaced_on), who: rep.funding === 'association' ? t('f_association') : t('f_owner'), cost: cost > 0 ? t('costIs', { c: formatCurrency(cost) }) : '', i: Number(rep.new_initial), fin: rep.old_final !== null ? t('oldFinalIs', { v: Number(rep.old_final) }) : t('noOldFinal') })} <StatusBadge tone={rep.status === 'verified' ? 'ok' : 'warn'}>{rep.status === 'verified' ? t('verified') : t('awaitingVerify')}</StatusBadge></p> : null}
            <div className={v.faultFiles}><EvidenceUpload apartmentId={apartmentId} kind="fault" subjectId={id} />{rep ? <EvidenceUpload apartmentId={apartmentId} kind="replacement" subjectId={String(rep.replacement_id)} /> : null}</div>
            {files.length ? <ul className={v.files}>{files.map((e) => <li key={String(e.file_id)}><a href={`/api/v1/living/finance/apartments/${apartmentId}/meter-faults/evidence/${String(e.file_id)}`} target="_blank" rel="noreferrer">{String(e.original_name ?? t('file'))}</a> ({String(e.purpose)})</li>)}</ul> : null}
            {fn.length ? <details><summary>{t('noticesN', { n: fn.length })}</summary><ul>{fn.map((n) => <li key={String(n.notice_id)}>{d(n.due_on)} · {String(n.kind)}: {String(n.message)}</li>)}</ul></details> : null}
            </div>
            {/* a reported fault is a decision: Close the fault and Confirm the fault side by side, Confirm as the primary; later steps in one split button */}
            <div className={v.faultButtons}>{st === 'reported' ? <>{actions.filter((a) => a.id !== 'confirm').map((a) => <SidePanel key={a.id} kind="secondary" label={a.label} title={a.title}>{a.content}</SidePanel>)}{actions.filter((a) => a.id === 'confirm').map((a) => <SidePanel key={a.id} label={a.label} title={a.title}>{a.content}</SidePanel>)}</> : <SplitButton kind="secondary" actions={actions} />}</div>
          </section>)
      })}
      {children}
      </Card>
      </div>
      <Card icon={['other', 'info']} title={t('policyInForce')} line={x('policyLineHead')} actions={<SidePanel kind="secondary" label={t('recordPolicy')}><PolicyForm apartmentId={apartmentId} today={today} /></SidePanel>}>
        {cur ? <p>{t('policyLine', { from: d(cur.effective_from), g: Number(cur.grace_days), d: Number(cur.deadline_days), r: Number(cur.reminder_days), esc: cur.escalation_enabled ? t('escOn', { m: Number(cur.max_multiplier) }) : t('off'), assoc: cur.association_may_replace ? t('assocAfter', { n: Number(cur.association_notice_days) }) : t('notAllowed') })}</p> : <p>{t('noPolicy')}</p>}
        <div className={v.charges}>{periodId ? <FaultCharges plain periodId={periodId} status={String(periodStatus)} month={month} /> : <p className={s.sub}>{t('openPeriodFirst', { month: monthText(month, lang) })}</p>}</div>
      </Card>
    </div>
  )
}

/** The main action of the Meter faults view, in the row above the cards: Report a faulty meter, with Report a broken common-area or source meter behind the arrow. Both open in a side panel. */
export function FaultActions({ apartmentId, today, meters, lang = 'en' }: { apartmentId: string; today: string; meters: Row[]; lang?: Lang }) {
  const t = translator(FAULT, lang)
  const meterOpts = meters.filter((m) => !m.removed_on && m.scope === 'flat').map((m) => ({ value: String(m.id), label: `${m.serial}` }))
  return <SplitButton kind="secondary" actions={[
    { id: 'report', label: t('report'), content: <OpForm path={`apartments/${apartmentId}/ops/meter-fault/report`} submit={t('reportBtn')} effect={t('reportEffect')} fields={[
        { name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: t('noticed'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('whatWrong'), required: true }]} /> },
    { id: 'ureport', label: t('uReport'), content: <UtilityReportForm apartmentId={apartmentId} today={today} meters={meters} lang={lang} /> },
  ]} />
}

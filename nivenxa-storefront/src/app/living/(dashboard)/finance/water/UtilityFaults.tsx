import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { StatusBadge } from '@/app/living/_ui/ui'
import Explain from '@/app/living/_ui/Explain'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import v from './WaterViews.module.scss'
import { Empty } from '@/app/living/_ui/PageTop'
import SplitButton from '@/app/living/_ui/SplitButton'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import { translator } from '@/app/living/_ui/i18n'
import { FAULT } from '@/app/living/_ui/text/waterFaults'
import { WATER } from '@/app/living/_ui/text/water'
import type { Lang } from '@/lib/living/i18n-shared'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info'> = { reported: 'warn', confirmed: 'warn', replaced: 'ok', closed: 'info' }

/** Broken common-area and source meters. No flat is charged for these, so there is no increase: what is tracked is the fault, an AUTHORISED estimate of the units (the meter's own last valid consumption, or a manager's figure with a reason),
 *  its entry as an ESTIMATED reading for each affected month, and the replacement. Flat meters use the flat meter process above. */
export default function UtilityFaults({ apartmentId, today, month, faults, lang = 'en' }: { apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[]; lang?: Lang }) {
  const t = translator(FAULT, lang), d = (v: unknown) => (v ? dayText(v, lang) : '—')
  const A = `apartments/${apartmentId}/ops/utility-fault`
  const tw = translator(WATER, lang)
  const scope = (x: unknown) => (x === 'common' ? tw('sc_common') : x === 'source' ? tw('sc_source') : String(x))
  const x = translator(TABS, lang)
  const reported = faults.filter((f) => f.status === 'reported').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · ${t('reportedOnShort', { d: d(f.reported_on) })}` }))
  const stText = (st: string) => (st === 'reported' ? t('st_reported') : st === 'confirmed' ? t('ust_confirmed') : st === 'replaced' ? t('ust_replaced') : st === 'closed' ? t('st_closed') : st)
  const open = faults.filter((f) => f.status === 'reported' || f.status === 'confirmed').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · ${stText(String(f.status))}` }))
  return (
    <div className={v.utility}>
      <div className={v.utilityHead}><h3>{t('uTitle')}</h3><Explain title={t('uTitle')}>{t('uLead')}</Explain>{faults.length === 0 ? <span className={s.sub}>{x('noneReported')}</span> : null}<span className={v.utilityActions}><SplitButton kind="secondary" actions={[
        ...(reported.length ? [{ id: 'confirm', label: t('uConfirm'), content: <OpForm path={`${A}/confirm`} submit={t('uConfirmBtn')} fields={[{ name: 'faultId', label: t('reportedFault'), type: 'select', required: true, options: reported }, { name: 'units', label: t('uUnits'), type: 'number' }, { name: 'note', label: t('uNote') }]} /> }] : []),
        ...(open.length ? [{ id: 'replace', label: t('recordRepl'), content: <OpForm path={`${A}/replace`} submit={t('recordRepl')} effect={t('replEffect')} fields={[{ name: 'faultId', label: t('fault'), type: 'select', required: true, options: open }, { name: 'newSerial', label: t('newSerial'), required: true }, { name: 'on', label: t('replacedOn'), type: 'date', required: true, initial: today }, { name: 'oldFinal', label: t('oldFinalReq'), type: 'number', required: true }, { name: 'newOpening', label: t('newOpening'), type: 'number', required: true }, { name: 'reason', label: t('reason'), required: true }]} /> }] : []),
      ]} /></span></div>
      {faults.length === 0 ? null : <Table plain caption={t('uTitle')} rows={faults} rowKey={(f) => String(f.fault_id)} empty={<Empty icon="drop" text={t('uNone')} />} columns={[
        { key: 'm', label: t('meter'), render: (f) => <>{f.serial}<div className={s.sub}>{scope(f.scope)}</div></> },
        { key: 's', label: t('status'), part: 'status', render: (f) => <><StatusBadge tone={TONE[String(f.status)] ?? 'info'}>{stText(String(f.status))}</StatusBadge>{f.overdue ? <> <StatusBadge tone="warn">{t('overdue')}</StatusBadge></> : null}</> },
        { key: 'r', label: t('reported'), render: (f) => <>{d(f.reported_on)}<div className={s.sub}>{String(f.reason ?? '')}</div></> },
        { key: 'u', label: t('estUnits'), numeric: true, part: 'amount', render: (f) => f.est_units ?? '—' },
        { key: 'b', label: t('basis'), render: (f) => (f.est_kind === 'authorised_estimate' ? <>{t('authorisedEst')}<div className={s.sub}>{String(f.est_note ?? '')}</div></> : f.est_kind ? t('lastValid', { m: f.est_basis_month ? monthText(f.est_basis_month, lang) : '' }) : '—') },
        { key: 'n', label: t('monthsEst'), numeric: true, render: (f) => String(f.estimates_applied) },
        { key: 'a', label: t('actions'), render: (f) => { const st = String(f.status); return <>{st === 'confirmed' ? <ActionButton quiet path={`${A}/apply-estimate`} body={{ faultId: f.fault_id, month }} label={t('applyEst')} /> : null}
          {st === 'reported' || st === 'confirmed' ? <ActionButton quiet path={`${A}/close`} body={{ faultId: f.fault_id, reason: t('repairedReason') }} label={t('markRepaired')} confirm={t('repairedConfirm')} /> : null}</> } },
      ]} />}
    </div>
  )
}

/** Report a broken common-area or source meter (the second part of Report a faulty meter, in the row of the Meter faults view). */
export function UtilityReportForm({ apartmentId, today, meters, lang = 'en' }: { apartmentId: string; today: string; meters: Row[]; lang?: Lang }) {
  const t = translator(FAULT, lang), tw = translator(WATER, lang)
  const scope = (x: unknown) => (x === 'common' ? tw('sc_common') : x === 'source' ? tw('sc_source') : String(x))
  const meterOpts = meters.filter((m) => !m.removed_on && (m.scope === 'common' || m.scope === 'source')).map((m) => ({ value: String(m.id), label: `${m.serial} · ${scope(m.scope)}` }))
  return <OpForm path={`apartments/${apartmentId}/ops/utility-fault/report`} submit={t('uReportBtn')} effect={t('reportEffect')} fields={[{ name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: t('noticed'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('whatWrong'), required: true }, { name: 'deadline', label: t('replaceByOpt'), type: 'date' }]} />
}

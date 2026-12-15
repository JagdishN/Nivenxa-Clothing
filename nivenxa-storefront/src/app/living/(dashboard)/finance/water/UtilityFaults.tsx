import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { EmptyState, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import { translator } from '@/app/living/_ui/i18n'
import { FAULT } from '@/app/living/_ui/text/waterFaults'
import { WATER } from '@/app/living/_ui/text/water'
import type { Lang } from '@/lib/living/i18n-shared'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const d = (v: unknown) => (v ? String(v).slice(0, 10) : '—')
const TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info'> = { reported: 'warn', confirmed: 'bad', replaced: 'ok', closed: 'info' }

/** Broken common-area and source meters. No flat is charged for these, so there is no increase: what is tracked is the fault, an AUTHORISED estimate of the units (the meter's own last valid consumption, or a manager's figure with a reason),
 *  its entry as an ESTIMATED reading for each affected month, and the replacement. Flat meters use the flat meter process above. */
export default function UtilityFaults({ apartmentId, today, month, meters, faults, lang = 'en' }: { apartmentId: string; today: string; month: string; meters: Row[]; faults: Row[]; lang?: Lang }) {
  const t = translator(FAULT, lang)
  const A = `apartments/${apartmentId}/ops/utility-fault`
  const tw = translator(WATER, lang)
  const scope = (x: unknown) => (x === 'common' ? tw('sc_common') : x === 'source' ? tw('sc_source') : String(x))
  const meterOpts = meters.filter((m) => !m.removed_on && (m.scope === 'common' || m.scope === 'source')).map((m) => ({ value: String(m.id), label: `${m.serial} · ${scope(m.scope)}` }))
  const reported = faults.filter((f) => f.status === 'reported').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · ${t('reportedOnShort', { d: d(f.reported_on) })}` }))
  const stText = (st: string) => (st === 'reported' ? t('st_reported') : st === 'confirmed' ? t('ust_confirmed') : st === 'replaced' ? t('ust_replaced') : st === 'closed' ? t('st_closed') : st)
  const open = faults.filter((f) => f.status === 'reported' || f.status === 'confirmed').map((f) => ({ value: String(f.fault_id), label: `${f.serial} · ${stText(String(f.status))}` }))
  return (
    <section aria-label={t('uTitle')} style={{ marginTop: '1.5rem' }}>
      <h2>{t('uTitle')}</h2>
      <p className={s.sub}>{t('uLead')}</p>
      <div className={s.toolbar}>
        <Drawer label={t('uReport')}><OpForm path={`${A}/report`} submit={t('uReportBtn')} effect={t('reportEffect')} fields={[{ name: 'meterId', label: t('meter'), type: 'select', required: true, options: meterOpts }, { name: 'reportedOn', label: t('noticed'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('whatWrong'), required: true }, { name: 'deadline', label: t('replaceByOpt'), type: 'date' }]} /></Drawer>
        {reported.length ? <Drawer quiet label={t('uConfirm')}><OpForm path={`${A}/confirm`} submit={t('uConfirmBtn')} fields={[{ name: 'faultId', label: t('reportedFault'), type: 'select', required: true, options: reported }, { name: 'units', label: t('uUnits'), type: 'number' }, { name: 'note', label: t('uNote') }]} /></Drawer> : null}
        {open.length ? <Drawer quiet label={t('recordRepl')}><OpForm path={`${A}/replace`} submit={t('recordRepl')} effect={t('replEffect')} fields={[{ name: 'faultId', label: t('fault'), type: 'select', required: true, options: open }, { name: 'newSerial', label: t('newSerial'), required: true }, { name: 'on', label: t('replacedOn'), type: 'date', required: true, initial: today }, { name: 'oldFinal', label: t('oldFinalReq'), type: 'number', required: true }, { name: 'newOpening', label: t('newOpening'), type: 'number', required: true }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer> : null}
      </div>
      {faults.length === 0 ? <EmptyState title={t('uNone')} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('uTitle')}</caption><thead><tr><th scope="col">{t('meter')}</th><th scope="col">{t('status')}</th><th scope="col">{t('reported')}</th><th scope="col" className={s.num}>{t('estUnits')}</th><th scope="col">{t('basis')}</th><th scope="col" className={s.num}>{t('monthsEst')}</th><th scope="col">{t('actions')}</th></tr></thead>
          <tbody>{faults.map((f) => { const st = String(f.status); return (
            <tr key={String(f.fault_id)}><td data-label={t('meter')}>{f.serial}<div className={s.sub}>{scope(f.scope)}</div></td>
              <td data-label={t('status')}><StatusBadge tone={TONE[st] ?? 'info'}>{stText(st)}</StatusBadge>{f.overdue ? <> <StatusBadge tone="bad">{t('overdue')}</StatusBadge></> : null}</td>
              <td data-label={t('reported')}>{d(f.reported_on)}<div className={s.sub}>{String(f.reason ?? '')}</div></td>
              <td data-label={t('estUnits')} className={s.num}>{f.est_units ?? '—'}</td>
              <td data-label={t('basis')}>{f.est_kind === 'authorised_estimate' ? <>{t('authorisedEst')}<div className={s.sub}>{String(f.est_note ?? '')}</div></> : f.est_kind ? t('lastValid', { m: String(f.est_basis_month ?? '').slice(0, 7) }) : '—'}</td>
              <td data-label={t('monthsEst')} className={s.num}>{String(f.estimates_applied)}</td>
              <td data-label={t('actions')}>{st === 'confirmed' ? <ActionButton quiet path={`${A}/apply-estimate`} body={{ faultId: f.fault_id, month }} label={t('applyEst')} /> : null}
                {st === 'reported' || st === 'confirmed' ? <ActionButton quiet path={`${A}/close`} body={{ faultId: f.fault_id, reason: t('repairedReason') }} label={t('markRepaired')} confirm={t('repairedConfirm')} /> : null}</td></tr>) })}</tbody></table></div>)}
    </section>
  )
}

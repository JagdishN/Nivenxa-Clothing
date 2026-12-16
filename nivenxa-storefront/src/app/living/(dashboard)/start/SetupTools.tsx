'use client'
import { useActionState, useEffect, useState } from 'react'
import type { Lang } from '@/lib/living/i18n-shared'
import { flatNumbers, initialSettingsWindow, isUnusuallyOld, monthsBack, numberFlats } from '@/lib/living/onboarding'
import { useToast } from '../../_ui/Toast'
import { Notice } from '../../_ui/ui'
import { START } from '../../_ui/text/start'
import { LOCALE, translator } from '../../_ui/i18n'
import { addBlockAction, addFlatsAction, finishRecordsAction, type RecordsState, type StepState } from './actions'
import s from '../../_ui/ui.module.scss'

/** Reports a finished action once: a short success toast (top right), or an in-page notice that stays for a failure. */
function useOutcome(state: StepState) {
  const { notify } = useToast()
  useEffect(() => { if (state.ok && state.message) notify('ok', state.message) }, [state, notify])
  return state.ok === false && state.message ? <Notice tone="bad">{state.message}</Notice> : null
}

/**
 * Opens the money records (R50). "From today" is preselected and needs nothing more. "Moving from earlier records" asks for the first month and the date the
 * settings apply from (suggested: the day before the first month) with a reason. A first month more than a year back shows a warning and needs an explicit
 * confirmation (no age limit). The server checks everything again; this only guides.
 */
export function FinishRecords({ lang, today, openingCutover }: { lang: Lang; today: string; openingCutover: string | null }) {
  const t = translator(START, lang)
  const [state, action, pending] = useActionState<RecordsState, FormData>(finishRecordsAction, {})
  const outcome = useOutcome(state)
  const [mode, setMode] = useState<'today' | 'moving'>(openingCutover ? 'moving' : 'today')
  const [month, setMonth] = useState(openingCutover ? openingCutover.slice(0, 7) : '')
  const win = /^\d{4}-\d{2}$/.test(month) ? initialSettingsWindow(month + '-01') : null
  const latestFor = (m: string) => { if (!/^\d{4}-\d{2}$/.test(m)) return ''; const l = initialSettingsWindow(m + '-01').latest; return l < today ? l : today }
  const [eff, setEff] = useState(latestFor(month))
  const chooseMonth = (m: string) => { setMonth(m); setEff(latestFor(m)) }   // suggest the latest allowed date for the chosen month
  const err = (k: string) => state.errors?.[k as keyof NonNullable<RecordsState['errors']>]
  const fe = (k: string) => err(k) ? <span className={s.fieldError} id={`rec-${k}-err`}>{t(err(k) as keyof typeof START)}</span> : null
  const old = win !== null && isUnusuallyOld(month + '-01', today)
  const monthName = (m: string) => new Date(m + '-01T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const day = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  return (
    <form action={action} className={s.panel} aria-label={t('sRecordsFix')}>
      {outcome}
      <fieldset className={s.radioGroup}>
        <legend>{t('startWhen')}</legend>
        <div className={s.radioRow}>
          <label className={s.check}><input type="radio" name="mode" value="today" checked={mode === 'today'} disabled={!!openingCutover} onChange={() => setMode('today')} /> {t('startToday')}</label>
          <label className={s.check}><input type="radio" name="mode" value="moving" checked={mode === 'moving'} onChange={() => setMode('moving')} /> {t('startMoving')}</label>
        </div>
        <p className={s.sub}>{mode === 'today' ? t('startTodayHint') : t('startMovingHint')}</p>
      </fieldset>
      {mode === 'moving' ? (
        <>
          <div className={s.field}><label htmlFor="rec-month">{t('cutoverMonth')}</label>
            <input id="rec-month" type="month" name="cutover_month" className={s.input} style={{ maxWidth: '14rem' }} value={month} readOnly={!!openingCutover} onChange={(e) => chooseMonth(e.target.value)} aria-invalid={!!err('cutover')} aria-describedby={err('cutover') ? 'rec-cutover-err' : undefined} required />{fe('cutover')}</div>
          {old ? (
            <div className={s.field}>
              <Notice tone="warn">{t('oldWarn', { month: monthName(month), months: String(monthsBack(month + '-01', today)) })}</Notice>
              <label className={s.check}><input type="checkbox" name="confirm_old" value="yes" aria-invalid={!!err('confirmOld')} aria-describedby={err('confirmOld') ? 'rec-confirmOld-err' : undefined} /> {t('confirmOldLabel', { month: monthName(month) })}</label>{fe('confirmOld')}
            </div>
          ) : null}
          <div className={s.field}><label htmlFor="rec-eff">{t('effectiveFrom')}</label>
            <input id="rec-eff" type="date" name="effective_from" className={s.input} style={{ maxWidth: '14rem' }} value={eff} min={win?.earliest} max={win ? (win.latest < today ? win.latest : today) : undefined} onChange={(e) => setEff(e.target.value)} aria-invalid={!!err('effective')} aria-describedby={['rec-eff-help', err('effective') ? 'rec-effective-err' : ''].filter(Boolean).join(' ')} required />
            {win ? <span id="rec-eff-help" className={s.sub}>{t('effectiveExplain', { date: day(win.latest) })}</span> : null}{fe('effective')}</div>
          <div className={s.field}><label htmlFor="rec-reason">{t('reasonLabel')}</label>
            <textarea id="rec-reason" name="reason" className={s.textarea} minLength={10} maxLength={300} placeholder={t('reasonPlaceholder')} aria-invalid={!!err('reason')} aria-describedby={err('reason') ? 'rec-reason-err' : undefined} required />{fe('reason')}</div>
        </>
      ) : null}
      <div className={s.actions}><button type="submit" className={s.btn} disabled={pending} aria-busy={pending}>{t('sRecordsFix')}</button></div>
    </form>
  )
}

export function AddBlock({ lang }: { lang: Lang }) {
  const t = translator(START, lang)
  const [state, action, pending] = useActionState<StepState, FormData>(addBlockAction, {})
  const outcome = useOutcome(state)
  return (
    <form action={action} className={s.toolbar} aria-label={t('addBlockTitle')}>
      {outcome}
      <label className={s.sr} htmlFor="block-name">{t('blockName')}</label>
      <input id="block-name" name="block" className={s.input} placeholder={t('blockName')} maxLength={20} style={{ width: '12rem' }} />
      <button type="submit" className={s.btnQuiet} disabled={pending}>{t('addBlockBtn')}</button>
    </form>
  )
}

/** Quick flat entry: type numbers, or let floors × flats per floor fill them in. The exact list is shown before anything is saved. */
export function AddFlats({ lang, blocks }: { lang: Lang; blocks: { id: string; name: string }[] }) {
  const t = translator(START, lang)
  const [state, action, pending] = useActionState<StepState, FormData>(addFlatsAction, {})
  const outcome = useOutcome(state)
  const [text, setText] = useState(''), [floors, setFloors] = useState(''), [per, setPer] = useState(''), [block, setBlock] = useState('')
  const list = flatNumbers(text)
  const prefix = blocks.find((b) => b.id === block)?.name ?? ''
  return (
    <form action={action} className={s.panel} aria-labelledby="add-flats-h">
      <h3 id="add-flats-h" style={{ marginTop: 0 }}>{t('addFlatsTitle')}</h3>
      <p className={s.sub}>{t('addFlatsLead')}</p>
      {outcome}
      {blocks.length ? (
        <div className={s.field}><label htmlFor="flat-block">{t('inBlock')}</label>
          <select id="flat-block" name="block" className={s.select} value={block} onChange={(e) => setBlock(e.target.value)}><option value="">{t('noBlock')}</option>{blocks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
      ) : null}
      <div className={s.toolbar}>
        <div className={s.field}><label htmlFor="floors">{t('floors')}</label><input id="floors" className={s.input} style={{ width: '6rem' }} inputMode="numeric" value={floors} onChange={(e) => setFloors(e.target.value)} /></div>
        <div className={s.field}><label htmlFor="per">{t('perFloor')}</label><input id="per" className={s.input} style={{ width: '6rem' }} inputMode="numeric" value={per} onChange={(e) => setPer(e.target.value)} /></div>
        <button type="button" className={s.btnQuiet} style={{ alignSelf: 'end', marginBottom: '0.75rem' }} onClick={() => setText(numberFlats(Number(floors), Number(per), prefix ? `${prefix}-` : '').join(', '))}>{t('makeNumbers')}</button>
      </div>
      <div className={s.field}><label htmlFor="flats">{t('flatNumbers')}</label><textarea id="flats" name="flats" className={s.textarea} value={text} onChange={(e) => setText(e.target.value)} placeholder="101, 102, 103, 201, 202, 203" /></div>
      {list.length ? <p className={s.sub} role="status">{list.length > 75 ? t('errTooMany') : t('willAdd', { n: list.length, list: list.slice(0, 12).join(', ') + (list.length > 12 ? ' …' : '') })}</p> : null}
      <div className={s.actions}><button type="submit" className={s.btn} disabled={pending || list.length === 0 || list.length > 75} aria-busy={pending}>{pending ? t('adding') : t('addFlatsBtn')}</button></div>
    </form>
  )
}

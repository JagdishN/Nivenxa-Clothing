'use client'
import { useActionState, useEffect, useState, useTransition } from 'react'
import type { Lang } from '@/lib/living/i18n-shared'
import { flatNumbers, numberFlats } from '@/lib/living/onboarding'
import { useToast } from '../../_ui/Toast'
import { Notice } from '../../_ui/ui'
import { START } from '../../_ui/text/start'
import { translator } from '../../_ui/i18n'
import { addBlockAction, addFlatsAction, finishRecordsAction, type StepState } from './actions'
import s from '../../_ui/ui.module.scss'

/** Reports a finished action once: a short success toast (top right), or an in-page notice that stays for a failure. */
function useOutcome(state: StepState) {
  const { notify } = useToast()
  useEffect(() => { if (state.ok && state.message) notify('ok', state.message) }, [state, notify])
  return state.ok === false && state.message ? <Notice tone="bad">{state.message}</Notice> : null
}

export function FinishRecords({ lang }: { lang: Lang }) {
  const t = translator(START, lang)
  const [state, setState] = useState<StepState>({})
  const [pending, start] = useTransition()
  const outcome = useOutcome(state)
  return <>{outcome}<button type="button" className={s.btn} disabled={pending} aria-busy={pending} onClick={() => start(async () => setState(await finishRecordsAction()))}>{t('sRecordsFix')}</button></>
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

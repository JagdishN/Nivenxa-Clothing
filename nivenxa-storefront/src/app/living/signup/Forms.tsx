'use client'
import { useActionState, useState } from 'react'
import Link from 'next/link'
import type { Lang } from '@/lib/living/i18n-shared'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'
import { createApartmentAction, joinApartmentAction, type FormState } from './actions'
import s from '../_ui/Public.module.scss'

type TFn = ReturnType<typeof translator<typeof START>>
function Field({ id, label, tag, hint, error, children }: { id: string; label: string; tag: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>{label}<span className={s.tag}>({tag})</span></label>
      {children}
      {hint ? <p className={s.hint} id={`${id}-hint`}>{hint}</p> : null}
      {error ? <p className={s.error} id={`${id}-err`}>{error}</p> : null}
    </div>
  )
}
const describe = (id: string, hint: boolean, err?: string) => [hint ? `${id}-hint` : '', err ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined

/** Register an apartment: four required answers, everything else later. The button is disabled while the request runs, so it cannot be sent twice. */
export function CreateForm({ lang }: { lang: Lang }) {
  const t: TFn = translator(START, lang)
  const [state, action, pending] = useActionState<FormState, FormData>(createApartmentAction, {})
  const v = state.values ?? {}, e = state.errors ?? {}
  const [blocks, setBlocks] = useState(v.has_blocks === 'yes')
  return (
    <form action={action} className={s.form} noValidate>
      {state.message ? <div className={s.alert} role="alert">{state.message}</div> : null}
      <Field id="name" label={t('aptName')} tag={t('required')} hint={t('aptNameHint')} error={e.name}>
        <input id="name" name="name" className={s.input} defaultValue={v.name} required maxLength={120} autoComplete="organization" aria-invalid={!!e.name} aria-describedby={describe('name', true, e.name)} />
      </Field>
      <Field id="address" label={t('address')} tag={t('required')} error={e.address}>
        <input id="address" name="address" className={s.input} defaultValue={v.address} required maxLength={300} autoComplete="street-address" aria-invalid={!!e.address} aria-describedby={describe('address', false, e.address)} />
      </Field>
      <Field id="contact" label={t('contact')} tag={t('required')} hint={t('contactHint')} error={e.contact}>
        <input id="contact" name="contact" className={s.input} defaultValue={v.contact} required maxLength={120} aria-invalid={!!e.contact} aria-describedby={describe('contact', true, e.contact)} />
      </Field>
      <Field id="flat_count" label={t('flatCount')} tag={t('required')} hint={t('flatCountHint')} error={e.flatCount}>
        <input id="flat_count" name="flat_count" className={s.input} style={{ maxWidth: '8rem' }} type="number" inputMode="numeric" min={1} max={75} defaultValue={v.flat_count ?? ''} required aria-invalid={!!e.flatCount} aria-describedby={describe('flat_count', true, e.flatCount)} />
      </Field>
      <fieldset className={s.radios}>
        <legend className={s.label}>{t('blocksQ')}<span className={s.tag}>({t('optional')})</span></legend>
        <label className={s.radio}><input type="radio" name="has_blocks" value="no" checked={!blocks} onChange={() => setBlocks(false)} />{t('blocksNo')}</label>
        <label className={s.radio}><input type="radio" name="has_blocks" value="yes" checked={blocks} onChange={() => setBlocks(true)} />{t('blocksYes')}</label>
      </fieldset>
      {blocks ? (
        <Field id="blocks" label={t('blockNames')} tag={t('required')} hint={t('blockNamesHint')} error={e.blocks}>
          <input id="blocks" name="blocks" className={s.input} defaultValue={v.blocks} placeholder="A, B, C" aria-invalid={!!e.blocks} aria-describedby={describe('blocks', true, e.blocks)} />
        </Field>
      ) : null}
      <fieldset className={s.radios}>
        <legend className={s.label}>{t('split')}<span className={s.tag}>({t('optional')})</span></legend>
        <label className={s.radio}><input type="radio" name="split" value="equal" defaultChecked={v.split !== 'weighted'} />{t('splitEqual')}</label>
        <label className={s.radio}><input type="radio" name="split" value="weighted" defaultChecked={v.split === 'weighted'} />{t('splitArea')}</label>
        <p className={s.hint} style={{ flexBasis: '100%' }}>{t('splitHint')}</p>
      </fieldset>
      <div className={s.field}>
        <label className={s.check}><input type="checkbox" name="agree" defaultChecked={v.agree === 'on'} aria-invalid={!!e.agreed} aria-describedby={e.agreed ? 'agree-err' : undefined} /><span>{t('agree')} <Link href="/living/terms">{t('terms')}</Link> · <Link href="/living/privacy">{t('privacy')}</Link></span></label>
        {e.agreed ? <p className={s.error} id="agree-err">{e.agreed}</p> : null}
      </div>
      <button type="submit" className={s.btn} disabled={pending} aria-busy={pending}>{pending ? t('creating') : t('createBtn')}</button>
    </form>
  )
}

export function JoinForm({ lang }: { lang: Lang }) {
  const t: TFn = translator(START, lang)
  const [state, action, pending] = useActionState<FormState, FormData>(joinApartmentAction, {})
  const v = state.values ?? {}, e = state.errors ?? {}
  return (
    <form action={action} className={s.form} noValidate>
      {state.message ? <div className={s.alert} role="alert">{state.message}</div> : null}
      <Field id="join_code" label={t('joinCode')} tag={t('required')} hint={t('joinCodeHint')} error={e.join_code ? t('fixBelow') : undefined}>
        <input id="join_code" name="join_code" className={s.input} defaultValue={v.join_code} placeholder="RVK-4F2K" autoCapitalize="characters" required aria-invalid={!!e.join_code} aria-describedby={describe('join_code', true, e.join_code)} />
      </Field>
      <Field id="flat_no" label={t('flatNo')} tag={t('required')} error={e.flat_no ? t('fixBelow') : undefined}>
        <input id="flat_no" name="flat_no" className={s.input} style={{ maxWidth: '10rem' }} defaultValue={v.flat_no} placeholder="205" required aria-invalid={!!e.flat_no} aria-describedby={describe('flat_no', false, e.flat_no)} />
      </Field>
      <p className={s.hint}>{t('joinHint')}</p>
      <button type="submit" className={s.btn} disabled={pending} aria-busy={pending}>{pending ? t('sending') : t('joinBtn')}</button>
    </form>
  )
}

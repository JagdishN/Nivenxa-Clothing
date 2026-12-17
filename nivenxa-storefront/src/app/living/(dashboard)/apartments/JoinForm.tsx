'use client'
import { useActionState } from 'react'
import { useT } from '../../_ui/LangContext'
import { APTS } from '../../_ui/text/apartments'
import { Notice } from '../../_ui/ui'
import s from '../../_ui/ui.module.scss'
import { requestJoinAction, type JoinState } from './actions'

// PG-D2: ask to join another apartment with its join code. The administrator links the flat when approving.
export default function JoinForm() {
  const t = useT(APTS)
  const [state, action, pending] = useActionState<JoinState, FormData>(requestJoinAction, {})
  return (
    <form action={action} noValidate>
      {state.message ? <Notice tone="ok">{state.message}</Notice> : null}
      {state.error ? <Notice tone="bad">{state.error}</Notice> : null}
      <div className={s.field}>
        <label htmlFor="join_code">{t('joinCode')}</label>
        <input id="join_code" name="join_code" className={s.input} autoComplete="off" autoCapitalize="characters" required defaultValue={state.values?.join_code ?? ''}
          aria-invalid={state.error ? true : undefined} />
      </div>
      <div className={s.field}>
        <label htmlFor="relationship">{t('relationship')}</label>
        <select id="relationship" name="relationship" className={s.select} defaultValue={state.values?.relationship ?? 'owner'}>
          <option value="owner">{t('r_owner')}</option>
          <option value="co_owner">{t('r_co_owner')}</option>
          <option value="tenant">{t('r_tenant')}</option>
          <option value="family">{t('r_family')}</option>
        </select>
      </div>
      <button type="submit" className={s.btn} disabled={pending}>{t('sendRequest')}</button>
    </form>
  )
}

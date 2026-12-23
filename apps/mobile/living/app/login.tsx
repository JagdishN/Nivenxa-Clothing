import React, { useState } from 'react'
import { useRouter } from 'expo-router'
import { isEmail, isOtpCode } from '@nivenxa/validation'
import { Body, Button, DemoNote, Field, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'
import { DEMO_CODE, DEMO_EMAIL_HINT } from '../src/api/mockData'
import { routeFor, reduce } from '../src/state/sessionState'

export default function Login() {
  const { t, state, dispatch, api } = useSession()
  const router = useRouter()
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const sendCode = () => {
    if (!isEmail(email.trim())) return setError(t('login.error.email'))
    setError(null); setStep('code')
  }
  const verify = async () => {
    if (!isOtpCode(code)) return setError(t('login.error.code'))
    if (code !== DEMO_CODE) return setError(t('login.error.code')) // mock only: real verification happens on the server
    setBusy(true); setError(null)
    try {
      // The mock answers only when signed in, so mark the session first, then read identity from the API (never trust client-held ids).
      dispatch({ type: 'signedIn', me: { userId: 'pending', memberships: [] } })
      const me = await api.me()
      dispatch({ type: 'signedIn', me })
      router.replace(routeFor(reduce(state, { type: 'signedIn', me })) as never)
    } catch {
      dispatch({ type: 'signedOut' }); setError(t('error.generic'))
    } finally { setBusy(false) }
  }
  return (
    <Screen>
      <Title>{t('app.name')}</Title>
      <Field label={t('login.email')} value={email} onChangeText={setEmail} editable={step === 'email'} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" placeholder={DEMO_EMAIL_HINT} />
      {step === 'code' ? <Field label={t('login.code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" textContentType="oneTimeCode" placeholder={DEMO_CODE} error={error} /> : error ? <Body>{error}</Body> : null}
      {step === 'email' ? <Button label={t('login.sendCode')} onPress={sendCode} /> : <Button label={t('login.verify')} onPress={verify} disabled={busy} />}
      <DemoNote text={t('common.demo')} />
    </Screen>
  )
}

import React from 'react'
import { useRouter } from 'expo-router'
import { Body, Button, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'

export default function NoMembership() {
  const { t, dispatch } = useSession()
  const router = useRouter()
  return (
    <Screen>
      <Title>{t('app.name')}</Title>
      <Body>{t('select.none')}</Body>
      <Button label={t('profile.signOut')} kind="secondary" onPress={() => { dispatch({ type: 'signedOut' }); router.replace('/login' as never) }} />
    </Screen>
  )
}

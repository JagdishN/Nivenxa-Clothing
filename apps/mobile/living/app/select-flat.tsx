import React from 'react'
import { useRouter } from 'expo-router'
import { Choice, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'
import { flatsOf } from '../src/state/sessionState'

export default function SelectFlat() {
  const { t, state, dispatch } = useSession()
  const router = useRouter()
  return (
    <Screen>
      <Title>{t('select.flat')}</Title>
      {flatsOf(state).map((f) => (
        <Choice key={f.id} label={f.flatNo} detail={t(`role.${f.role}` as 'role.owner')} onPress={() => { dispatch({ type: 'selectFlat', flatId: f.id }); router.replace('/(tabs)' as never) }} />
      ))}
    </Screen>
  )
}

import React from 'react'
import { useRouter } from 'expo-router'
import { Choice, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'
import { apartmentsOf, flatsOf, reduce, routeFor } from '../src/state/sessionState'

export default function SelectApartment() {
  const { t, state, dispatch } = useSession()
  const router = useRouter()
  return (
    <Screen>
      <Title>{t('select.apartment')}</Title>
      {apartmentsOf(state).map((a) => (
        <Choice key={a.id} label={a.name} detail={`${flatsOf(state, a.id).length}`} onPress={() => {
          const next = reduce(state, { type: 'selectApartment', apartmentId: a.id })
          dispatch({ type: 'selectApartment', apartmentId: a.id })
          router.replace(routeFor(next) as never)
        }} />
      ))}
    </Screen>
  )
}

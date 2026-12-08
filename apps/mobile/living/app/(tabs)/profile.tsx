import React from 'react'
import { useRouter } from 'expo-router'
import { LOCALES, LOCALE_NAMES } from '@nivenxa/localisation'
import { Button, Card, Choice, Row, Screen, Title } from '../../src/ui/kit'
import { useSession } from '../../src/state/Session'
import { apartmentsOf, flatsOf, roleFor } from '../../src/state/sessionState'

export default function Profile() {
  const { t, state, dispatch } = useSession()
  const router = useRouter()
  const apt = apartmentsOf(state).find((a) => a.id === state.apartmentId)
  const flat = flatsOf(state).find((f) => f.id === state.flatId)
  const role = roleFor(state)
  return (
    <Screen>
      <Title>{t('profile.title')}</Title>
      <Card>
        <Row label={t('select.apartment')} value={apt?.name ?? ''} />
        <Row label={t('select.flat')} value={flat?.flatNo ?? ''} />
        {role ? <Row label={t('profile.role')} value={t(`role.${role}` as 'role.owner')} /> : null}
      </Card>
      {apartmentsOf(state).length > 1 || flatsOf(state).length > 1 ? <Button kind="secondary" label={t('select.apartment')} onPress={() => { dispatch({ type: 'selectApartment', apartmentId: state.apartmentId! }); router.replace('/select-apartment' as never) }} /> : null}
      <Title>{t('profile.language')}</Title>
      {LOCALES.map((l) => <Choice key={l} label={`${LOCALE_NAMES[l]}${l === state.locale ? '  ✓' : ''}`} onPress={() => dispatch({ type: 'setLocale', locale: l })} />)}
      <Button label={t('profile.signOut')} kind="secondary" onPress={() => { dispatch({ type: 'signedOut' }); router.replace('/login' as never) }} />
    </Screen>
  )
}

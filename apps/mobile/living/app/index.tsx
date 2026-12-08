import React from 'react'
import { Redirect } from 'expo-router'
import { useSession } from '../src/state/Session'
import { routeFor } from '../src/state/sessionState'
import { Loading } from '../src/ui/kit'

/** Entry: decides the first screen from the session state alone (see routeFor, which is unit-tested). */
export default function Entry() {
  const { state, ready, t } = useSession()
  if (!ready) return <Loading label={t('common.loading')} />
  return <Redirect href={routeFor(state) as never} />
}

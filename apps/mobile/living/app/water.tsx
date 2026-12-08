import React from 'react'
import { Async } from '../src/ui/Async'
import { Body, Card, DemoNote, Row, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'
import { useLoad } from '../src/useLoad'

export default function Water() {
  const { t, state, api, money } = useSession()
  const [load, retry] = useLoad(() => api.water(state.flatId!), [state.flatId])
  return (
    <Screen demo={t('common.demoBanner')}>
      <Async load={load} retry={retry}>
        {(w) => (
          <>
            <Title>{t('water.summary')}</Title>
            {w.charge === null ? <Body muted>{t('water.empty')}</Body> : (
              <Card>
                {w.previousReading !== null ? <Row label="Previous" value={String(w.previousReading)} /> : null}
                {w.currentReading !== null ? <Row label="Current" value={String(w.currentReading)} /> : null}
                {w.consumption !== null ? <Row label="Units" value={String(w.consumption)} /> : null}
                <Row label={t('water.title')} value={money(w.charge)} strong />
              </Card>
            )}
            <DemoNote text={t('common.demo')} />
          </>
        )}
      </Async>
    </Screen>
  )
}

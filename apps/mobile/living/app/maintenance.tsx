import React from 'react'
import { Async } from '../src/ui/Async'
import { Body, Card, DemoNote, Row, Screen, Title } from '../src/ui/kit'
import { useSession } from '../src/state/Session'
import { useLoad } from '../src/useLoad'

export default function Maintenance() {
  const { t, state, api, money, date } = useSession()
  const [load, retry] = useLoad(() => api.maintenance(state.flatId!), [state.flatId])
  return (
    <Screen demo={t('common.demoBanner')}>
      <Async load={load} retry={retry}>
        {(m) => (
          <>
            <Title>{t('maint.summary')}</Title>
            {m.period ? <Body muted>{`${date(m.period.periodStart)} – ${date(m.period.periodEnd)}`}</Body> : <Body muted>{t('maint.empty')}</Body>}
            {m.lineItems.length > 0 ? (
              <Card>
                {m.lineItems.map((li) => <Row key={li.label} label={li.label} value={money(li.amount)} />)}
                <Row label={t('dash.totalDue')} value={money(m.total)} strong />
              </Card>
            ) : null}
            <DemoNote text={t('common.demo')} />
          </>
        )}
      </Async>
    </Screen>
  )
}

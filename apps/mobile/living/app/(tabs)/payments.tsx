import React from 'react'
import { Async } from '../../src/ui/Async'
import { Body, Card, DemoNote, Row, Screen, Title } from '../../src/ui/kit'
import { useSession } from '../../src/state/Session'
import { useLoad } from '../../src/useLoad'

export default function Payments() {
  const { t, state, api, money, date } = useSession()
  const [load, retry] = useLoad(() => api.payments(state.flatId!), [state.flatId])
  return (
    <Screen demo={t('common.demoBanner')}>
      <Async load={load} retry={retry}>
        {(p) => (
          <>
            <Title>{t('pay.title')}</Title>
            {p.payments.length === 0 ? <Body muted>{t('pay.empty')}</Body> : p.payments.map((x) => (
              <Card key={x.id}>
                <Row label={date(x.paymentDate)} value={money(x.amount)} strong />
                <Row label={x.method.replace('_', ' ')} value={x.receiptNo ? `${t('pay.receipt')}: ${x.receiptNo}` : ''} />
              </Card>
            ))}
            <DemoNote text={t('common.demo')} />
          </>
        )}
      </Async>
    </Screen>
  )
}

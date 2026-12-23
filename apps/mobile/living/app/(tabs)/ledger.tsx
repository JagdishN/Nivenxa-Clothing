import React from 'react'
import type { LedgerTransaction } from '@nivenxa/contracts'
import { Async } from '../../src/ui/Async'
import { Body, Card, DemoNote, Row, Screen, Title } from '../../src/ui/kit'
import { useSession } from '../../src/state/Session'
import { useLoad } from '../../src/useLoad'

export default function Ledger() {
  const { t, state, api, money, date } = useSession()
  const [load, retry] = useLoad(() => api.ledger(state.flatId!), [state.flatId])
  const label = (x: LedgerTransaction) => (x.kind === 'bill' ? t('ledger.bill') : x.kind === 'payment' ? t('ledger.payment') : x.kind === 'opening' ? t('ledger.opening') : x.kind === 'resident_expense' ? x.description : x.settlementType)
  return (
    <Screen demo={t('common.demoBanner')}>
      <Async load={load} retry={retry}>
        {(l) => (
          <>
            <Title>{t('ledger.title')}</Title>
            <Card>
              <Row label={t('ledger.opening')} value={money(l.openingBalance)} />
              <Row label={t('ledger.closing')} value={money(l.closingBalance)} strong />
              <Body muted>{t('ledger.advanceNote')}</Body>
            </Card>
            {l.transactions.map((x, i) => (
              <Card key={`${x.kind}-${x.date}-${i}`}>
                <Row label={`${date(x.date)} · ${label(x)}`} value={money(x.amount)} />
                <Row label="" value={money(x.balance)} />
              </Card>
            ))}
            <DemoNote text={t('common.demo')} />
          </>
        )}
      </Async>
    </Screen>
  )
}

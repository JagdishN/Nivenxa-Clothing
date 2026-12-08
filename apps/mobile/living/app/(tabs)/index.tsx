import React from 'react'
import { useRouter } from 'expo-router'
import type { BillStatus } from '@nivenxa/contracts'
import { Async } from '../../src/ui/Async'
import { Badge, Body, Button, Card, DemoNote, Row, Screen, Title } from '../../src/ui/kit'
import { useSession } from '../../src/state/Session'
import { useLoad } from '../../src/useLoad'

const TONE: Record<BillStatus, 'ok' | 'warn' | 'flag' | 'neutral'> = { paid: 'ok', partial: 'warn', unpaid: 'flag', not_billed: 'neutral' }

export default function Home() {
  const { t, state, api, money, date } = useSession()
  const router = useRouter()
  const [load, retry] = useLoad(() => api.dashboard(state.flatId!), [state.flatId])
  return (
    <Screen demo={t('common.demoBanner')}>
      <Async load={load} retry={retry}>
        {(d) => (
          <>
            <Title>{t('dash.title')}</Title>
            <Body muted>{d.apartmentName}</Body>
            <Card>
              <Badge label={t(`status.${d.billStatus}` as 'status.paid')} tone={TONE[d.billStatus]} />
              <Row label={t('dash.outstanding')} value={money(d.outstanding)} strong />
              <Row label={t('dash.totalDue')} value={money(d.totalDue)} />
              {d.currentPeriod ? <Row label={t('dash.period')} value={`${date(d.currentPeriod.periodStart)} – ${date(d.currentPeriod.periodEnd)}`} /> : <Body muted>{t('dash.noPeriod')}</Body>}
              {d.currentPeriod?.dueDate ? <Row label={t('dash.due')} value={date(d.currentPeriod.dueDate)} /> : null}
              {d.lastPayment ? <Row label={t('dash.lastPayment')} value={`${money(d.lastPayment.amount)} · ${date(d.lastPayment.paymentDate)}`} /> : null}
            </Card>
            <Button label={t('maint.title')} kind="secondary" onPress={() => router.push('/maintenance' as never)} />
            <Button label={t('water.title')} kind="secondary" onPress={() => router.push('/water' as never)} />
            <DemoNote text={t('common.demo')} />
          </>
        )}
      </Async>
    </Screen>
  )
}

import type { ReactNode } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Lang } from '@/lib/living/i18n-shared'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { Card, ErrorState, Meter, Money, Notice, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import HeaderMonth from '@/app/living/_ui/HeaderMonth'

import SubjectIcon, { type Subject } from '@/app/living/_ui/SubjectIcon'
import type { IconName } from '@/app/living/_ui/Icon'
import { Due, FigureTile, FigureTiles } from '@/app/living/_ui/Views'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import v from './Summary.module.scss'
import { ButtonLink } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import { monthName, monthText } from '@/app/living/_ui/dates'
import s from '@/app/living/_ui/ui.module.scss'
import { BUCKETS, bucketOf } from '@/lib/living/billsView'
import { navTitle } from '@/app/living/_ui/nav'

// Billing summary (finance module): where one month's billing stands, what its published bills came to, and how long money has been owed across all months.
// Every amount is a published bill's own figure from biz_v_bill_dues; this page only adds bills up for the cards and groups them by the database's days_overdue.
type Row = Record<string, string | number | boolean | null>
type K = keyof typeof MAINT
const num = (x: unknown) => Number(x ?? 0)
const ST_TONE: Record<string, Tone> = { draft: 'wait', calculated: 'wait', published: 'ok', collection: 'info', closed: 'neutral' }
export default async function BillingSummary({ supabase, apartmentId, month, lang, today }: { supabase: SupabaseClient; apartmentId: string; month: string; today: string; lang: Lang }) {
  const t = translator(MAINT, lang), m7 = month.slice(0, 7)
  const [dv, ws] = await Promise.all([
    readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'billing_month' }),
    runOperation(supabase, 'apartment', apartmentId, 'billing/workspace', { month }, null),
  ])
  const x = translator(TABS, lang)
  const top = <PageTop title={navTitle(lang, 'billingOverview')} help={t('sumSub')} month={<HeaderMonth href={`/living/billing?month=`} month={m7} current={today.slice(0, 7)} known={(dv.ok ? (dv.value as Row[]) : []).map((r) => String(r.billing_month ?? '').slice(0, 7))} />} />
  if (!dv.ok) return <Kit>{top}<ErrorState title={t('unavailable')} hint={t('unavailableHint')} /></Kit>
  const all = dv.value as Row[]
  const mine = all.filter((r) => String(r.billing_month ?? '').slice(0, 7) === m7)
  const billed = mine.reduce((a, r) => a + num(r.total), 0), paid = mine.reduce((a, r) => a + num(r.paid), 0), owed = mine.reduce((a, r) => a + num(r.outstanding), 0)
  const w = ws.ok ? (ws.value as { water_applicable?: boolean; maintenance?: { period_status?: string | null }; water?: { period_status?: string | null } }) : null
  const stage = (st: string | null | undefined) => (st ? ((`st_${st}` as K) in MAINT ? t(`st_${st}` as K) : st) : t('stNotStarted'))
  const owing = all.filter((r) => num(r.outstanding) > 0)
  const ages = BUCKETS.map((b) => { const rows = owing.filter((r) => bucketOf(r) === b); return { b, n: rows.length, amount: rows.reduce((a, r) => a + num(r.outstanding), 0) } })
  const owedAll = ages.reduce((a, x) => a + x.amount, 0)
  const byFlat = new Map<string, { flat_id: string; flat_no: string; amount: number; oldest: string }>()
  for (const r of owing) { const k = String(r.flat_id); const e = byFlat.get(k) ?? { flat_id: k, flat_no: String(r.flat_no), amount: 0, oldest: String(r.billing_month).slice(0, 7) }; e.amount += num(r.outstanding); if (String(r.billing_month).slice(0, 7) < e.oldest) e.oldest = String(r.billing_month).slice(0, 7); byFlat.set(k, e) }
  const most = [...byFlat.values()].sort((a, b) => b.amount - a.amount).slice(0, 8)

  const settled = billed > 0 ? Math.round((paid / billed) * 100) : null
  const stageRow = (name: string, icon: IconName, subject: Subject, badge: ReactNode) => (
    <li className={v.stage}><SubjectIcon subject={subject} name={icon} /><span className={v.stageName}>{name}</span><span className={v.badge}>{badge}</span></li>)
  // every card of the top row: the icon square, the title and the month, then its status label or its figures (owner decision, 22 Dec)
  function head(title: string, icon: IconName, subject: Subject, line: string, id?: string) {
    return <div className={v.head}><SubjectIcon head subject={subject} name={icon} /><div className={v.names}><h2 id={id}>{title}</h2><p className={v.when}>{line}</p></div></div>
  }

  return (
    <Kit>
      {top}
      {/* one row: the two status cards and the month's three amounts (docs/living-ui-rules.md, Money) */}
      <div className={v.row} role="group" aria-label={t('stages')}>
        {/* one card for the month's two stages: Maintenance, a thin line, then Water; as tall as the bills card beside it (owner decision, 22 Dec) */}
        <section className={`${v.card} ${v.statusCard}`} aria-labelledby="month-status">
          {head(x('monthStatus', { month: monthName(Number(month.slice(5, 7)), lang) }), 'checklist', 'billing', monthText(month, lang, true), 'month-status')}
          <ul className={v.stages}>
            {stageRow(t('stMaintenance'), 'receipt', 'billing', <StatusBadge tone={ST_TONE[w?.maintenance?.period_status ?? ''] ?? 'neutral'}>{stage(w?.maintenance?.period_status)}</StatusBadge>)}
            {stageRow(t('stWater'), 'drop', 'water', w?.water_applicable === false ? <StatusBadge tone="neutral">{t('stNotUsed')}</StatusBadge> : <StatusBadge tone={ST_TONE[w?.water?.period_status ?? ''] ?? 'neutral'}>{stage(w?.water?.period_status)}</StatusBadge>)}
          </ul>
        </section>
        <section className={`${v.card} ${v.figuresCard}`} aria-labelledby="month-bills">
          {head(x('monthBills', { month: monthName(Number(month.slice(5, 7)), lang) }), 'wallet', 'money', `${monthText(month, lang, true)} · ${t('billsN', { n: mine.length })}`, 'month-bills')}
          <FigureTiles label={x('figuresLabel')}>
            <FigureTile kind="billed" label={t('billed')} value={billed} />
            <FigureTile kind="paid" label={t('collected')} value={paid} />
            <FigureTile kind="owed" label={t('owed')} value={owed} />
          </FigureTiles>
          <div className={v.settled}>{mine.length === 0 ? t('noBillsMonth') : <Meter pct={settled} label={t('settledShare', { pct: settled ?? 0 })} />}</div>
        </section>
      </div>
      <div className={v.pair}>
        <Card icon={['other', 'calendar']} title={x('ageingT')} line={x('allMonths')}>
          {owedAll <= 0 ? <Notice tone="ok">{t('nothingOwed')}</Notice> : (
            <Table plain caption={t('ageing')} rows={ages} rowKey={(r) => r.b} columns={[
              { key: 'b', label: x('timeCol'), render: (r) => t(r.b) },
              { key: 'n', label: t('billsN', { n: '' }).trim(), numeric: true, render: (r) => String(r.n) },
              { key: 'a', label: t('owed'), numeric: true, part: 'amount', render: (r) => (r.amount > 0 ? <Due><Money value={r.amount} /></Due> : <Money value={r.amount} />) },
              { key: 'v', label: t('share'), render: (r) => <Meter pct={Math.round((r.amount / owedAll) * 100)} label={`${Math.round((r.amount / owedAll) * 100)}%`} /> },
            ]} />)}
        </Card>
        <Card icon={['other', 'users']} title={t('topOwing')} line={x('allMonths')}>
          {most.length === 0 ? <p className={s.sub}>{t('nothingOwed')}</p> : <Table plain caption={t('topOwing')} rows={most} rowKey={(r) => r.flat_id} columns={[
            { key: 'f', label: t('colFlat'), render: (r) => r.flat_no },
            { key: 'a', label: t('owedAll'), numeric: true, part: 'amount', render: (r) => <Due><Money value={r.amount} /></Due> },
            { key: 'o', label: t('oldest'), render: (r) => monthText(r.oldest, lang) },
            { key: 'l', label: t('account'), render: (r) => <ButtonLink kind="text" href={`/living/finance/ledger?flat=${r.flat_id}`}>{t('account')}</ButtonLink> },
          ]} />}
        </Card>
      </div>
    </Kit>
  )
}

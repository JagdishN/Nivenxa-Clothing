import type { ReactNode } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Lang } from '@/lib/living/i18n-shared'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { ErrorState, Meter, Money, Notice, Section, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { ButtonLink } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import { MonthPicker } from '../finance/shared'
import s from '@/app/living/_ui/ui.module.scss'
import { BUCKETS, bucketOf } from '@/lib/living/billsView'
import { navTitle } from '@/app/living/_ui/nav'

// Billing summary (finance module): where one month's billing stands, what its published bills came to, and how long money has been owed across all months.
// Every amount is a published bill's own figure from biz_v_bill_dues; this page only adds bills up for the cards and groups them by the database's days_overdue.
type Row = Record<string, string | number | boolean | null>
type K = keyof typeof MAINT
const num = (x: unknown) => Number(x ?? 0)
const ST_TONE: Record<string, Tone> = { draft: 'warn', calculated: 'warn', published: 'ok', collection: 'info', closed: 'neutral' }
export default async function BillingSummary({ supabase, apartmentId, month, lang, today }: { supabase: SupabaseClient; apartmentId: string; month: string; today: string; lang: Lang }) {
  const t = translator(MAINT, lang), m7 = month.slice(0, 7)
  const [dv, ws] = await Promise.all([
    readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'billing_month' }),
    runOperation(supabase, 'apartment', apartmentId, 'billing/workspace', { month }, null),
  ])
  const top = (left?: ReactNode) => <PageTop title={navTitle(lang, 'billingOverview')} help={t('sumSub')} left={left}><ButtonLink href={`/living/bills?month=${m7}`}>{t('seeBills')}</ButtonLink></PageTop>
  if (!dv.ok) return <Kit>{top()}<ErrorState title={t('unavailable')} hint={t('unavailableHint')} /></Kit>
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

  return (
    <Kit>
      {top(<MonthPicker base="/living/billing" tab="" month={month} today={today} known={all.map((r) => r.billing_month)} />)}
      <Section title={t('stages')} actions={<ButtonLink kind="primary" href={`/living/finance/billing?month=${m7}`}>{t('openBilling')}</ButtonLink>}>
        <div className={s.cards}>
          <StatCard label={t('stMaintenance')} value={<StatusBadge tone={ST_TONE[w?.maintenance?.period_status ?? ''] ?? 'neutral'}>{stage(w?.maintenance?.period_status)}</StatusBadge>} />
          <StatCard label={t('stWater')} value={w?.water_applicable === false ? <StatusBadge tone="neutral">{t('stNotUsed')}</StatusBadge> : <StatusBadge tone={ST_TONE[w?.water?.period_status ?? ''] ?? 'neutral'}>{stage(w?.water?.period_status)}</StatusBadge>} />
        </div>
        {mine.length === 0 ? <Notice>{t('noBillsMonth')}</Notice> : <>
          <div className={s.cards}>
            <StatCard label={`${t('billed')} · ${t('billsN', { n: mine.length })}`} value={<Money value={billed} />} />
            <StatCard label={t('collected')} value={<Money value={paid} />} />
            <StatCard label={t('owed')} value={<Money value={owed} />} />
          </div>
          <Meter pct={billed > 0 ? Math.round((paid / billed) * 100) : null} label={t('settledShare', { pct: billed > 0 ? Math.round((paid / billed) * 100) : 0 })} />
        </>}
      </Section>
      <Section title={t('ageing')}>
        {owedAll <= 0 ? <Notice tone="ok">{t('nothingOwed')}</Notice> : (
          <Table caption={t('ageing')} rows={ages} rowKey={(x) => x.b} columns={[
            { key: 'b', label: t('status'), render: (x) => t(x.b) },
            { key: 'n', label: t('billsN', { n: '' }).trim(), numeric: true, render: (x) => String(x.n) },
            { key: 'a', label: t('owed'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
            { key: 'v', label: t('share'), render: (x) => <Meter pct={Math.round((x.amount / owedAll) * 100)} label={`${Math.round((x.amount / owedAll) * 100)}%`} /> },
          ]} />)}
      </Section>
      {most.length > 0 ? <Section title={t('topOwing')}>
        <Table caption={t('topOwing')} rows={most} rowKey={(x) => x.flat_id} columns={[
          { key: 'f', label: t('colFlat'), render: (x) => x.flat_no },
          { key: 'a', label: t('owedAll'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
          { key: 'o', label: t('oldest'), render: (x) => monthText(x.oldest, lang) },
          { key: 'l', label: t('account'), render: (x) => <ButtonLink kind="text" href={`/living/finance/ledger?flat=${x.flat_id}`}>{t('account')}</ButtonLink> },
        ]} />
      </Section> : mine.length === 0 && all.length === 0 ? <Empty icon="receipt" text={t('noBillsMonth')} /> : null}
    </Kit>
  )
}

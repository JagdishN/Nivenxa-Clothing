import type { ReactNode } from 'react'
import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Lang } from '@/lib/living/i18n-shared'
import { readView } from '@/lib/living/api/finance'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { ErrorState, Money, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Button, { ButtonLink } from '@/app/living/_ui/Button'
import Choices from '@/app/living/_ui/Choices'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import { dayText } from '@/app/living/_ui/dates'
import { MonthPicker } from '../finance/shared'
import s from '@/app/living/_ui/ui.module.scss'
import { FILTERS, keepBill, type Filter } from '@/lib/living/billsView'
import { navTitle } from '@/app/living/_ui/nav'

// Bills list (finance module): every published bill of a month, flat by flat, from biz_v_bill_dues (amounts, due date, due status, days overdue are the database's).
// Filtering happens on the server from the query string, so the page works without scripts and a filtered view can be bookmarked.
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
export default async function BillsList({ supabase, apartmentId, month, filter, q, lang, today }: { supabase: SupabaseClient; apartmentId: string; month: string; today: string; filter: Filter; q: string; lang: Lang }) {
  const t = translator(MAINT, lang), m7 = month.slice(0, 7)
  const [dv, kv] = await Promise.all([
    readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'flat_no' }),
    readView(supabase, 'bills', apartmentId, {}, { all: true }),
  ])
  const top = (left?: ReactNode) => <PageTop title={navTitle(lang, 'bills')} help={t('billsSub')} left={left}><ButtonLink href={`/living/billing?month=${m7}`}>{t('sumTitle')}</ButtonLink></PageTop>
  if (!dv.ok) return <Kit>{top()}<ErrorState title={t('unavailable')} hint={t('unavailableHint')} /></Kit>
  const kind = new Map((kv.ok ? (kv.value as Row[]) : []).map((b) => [String(b.bill_id), String(b.period_kind)]))
  const all = dv.value as Row[], month_ = all.filter((r) => String(r.billing_month ?? '').slice(0, 7) === m7)
  const rows = month_.filter((r) => keepBill(r, filter, q))
  const state = (r: Row): [Tone, string] => num(r.outstanding) <= 0 ? ['ok', t('paid')] : r.due_status === 'overdue' ? ['warn', `${t('overdue')} · ${t('daysLate', { n: num(r.days_overdue) })}`] : r.due_status === 'not_yet_due' ? ['info', t('notDue')] : num(r.paid) > 0 ? ['warn', t('partPaid')] : ['warn', t('unpaid')]
  const qs = (f: Filter) => `/living/bills?month=${m7}&show=${f}${q ? `&q=${encodeURIComponent(q)}` : ''}`

  return (
    <Kit>
      {top(<MonthPicker base="/living/bills" tab={filter} param="tab" month={month} today={today} known={all.map((r) => r.billing_month)} />)}
      <div className={s.filterBar}>
        <Choices label={t('filter')} caption={t('filter')} active={filter} options={FILTERS.map((f) => ({ id: f, label: t(`f_${f}`), href: qs(f) }))} />
        <form method="get" action="/living/bills" className={s.toolbar} role="search" aria-label={t('findFlat')}>
          <input type="hidden" name="month" value={m7} />
          <input type="hidden" name="show" value={filter} />
          <label className={s.field}><span className={s.sr}>{t('findFlat')}</span><input className={s.input} name="q" defaultValue={q} placeholder={t('findFlat')} inputMode="search" /></label>
          <Button type="submit">{t('apply')}</Button>
          {q ? <ButtonLink kind="text" href={qs(filter).replace(/&q=[^&]*/, '')}>{t('clear')}</ButtonLink> : null}
        </form>
      </div>
      <Stack>
      <p className={s.sub} aria-live="polite">{t('shownN', { n: rows.length, total: month_.length })}</p>
      {rows.length > 0 ? <div className={s.cards} aria-label={t('totals')}>
        <StatCard label={t('colBilled')} value={<Money value={rows.reduce((a, r) => a + num(r.total), 0)} />} />
        <StatCard label={t('colPaid')} value={<Money value={rows.reduce((a, r) => a + num(r.paid), 0)} />} />
        <StatCard label={t('colOutstanding')} value={<Money value={rows.reduce((a, r) => a + num(r.outstanding), 0)} />} />
      </div> : null}
      <Table caption={t('billsTitle')} rows={rows} rowKey={(r) => String(r.bill_id)} empty={month_.length ? <Empty icon="receipt" text={t('noMatch')} action={<ButtonLink href={`/living/bills?month=${m7}`}>{t('f_all')}</ButtonLink>} /> : <Empty icon="receipt" text={t('noBillsMonth')} action={<ButtonLink href={`/living/finance/billing?month=${m7}`}>{t('openBilling')}</ButtonLink>} />} columns={[
        { key: 'f', label: t('colFlat'), render: (r) => <Link href={`/living/finance/ledger?flat=${String(r.flat_id)}`}>{String(r.flat_no)}</Link> },
        { key: 'k', label: t('colKind'), render: (r) => <>{kind.get(String(r.bill_id)) === 'water' ? t('water') : t('maintenance')}{num(r.seq) > 1 ? <span className={s.sub}> · {t('supp')}</span> : null}</> },
        { key: 'b', label: t('colBilled'), numeric: true, render: (r) => <Money value={r.total} /> },
        { key: 'p', label: t('colPaid'), numeric: true, render: (r) => <Money value={r.paid} /> },
        { key: 'o', label: t('colOutstanding'), numeric: true, part: 'amount', render: (r) => <Money value={r.outstanding} /> },
        { key: 'd', label: t('colDue'), render: (r) => <>{dayText(r.due_date, lang)}{r.flat_extended ? <span className={s.sub}> ({t('extended')})</span> : null}</> },
        { key: 's', label: t('status'), part: 'status', render: (r) => { const [tone, l] = state(r); return <StatusBadge tone={tone}>{l}</StatusBadge> } },
      ]} />
      </Stack>
    </Kit>
  )
}

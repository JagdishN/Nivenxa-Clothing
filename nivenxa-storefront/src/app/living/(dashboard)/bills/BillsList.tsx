import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Lang } from '@/lib/living/i18n-shared'
import { readView } from '@/lib/living/api/finance'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { Card, ErrorState, Money, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { ButtonLink } from '@/app/living/_ui/Button'
import HeaderMonth from '@/app/living/_ui/HeaderMonth'
import Icon from '@/app/living/_ui/Icon'
import { Due, FigureTile, FigureTiles, GoLink } from '@/app/living/_ui/Views'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import { BILLING } from '@/app/living/_ui/text/billing'
import FindFlat from './FindFlat'
import v from './Bills.module.scss'
import Choices from '@/app/living/_ui/Choices'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import s from '@/app/living/_ui/ui.module.scss'
import { FILTERS, keepBill, type Filter } from '@/lib/living/billsView'
import { navTitle } from '@/app/living/_ui/nav'

// Bills list (finance module): every published bill of a month, flat by flat, from biz_v_bill_dues (amounts, due date, due status, days overdue are the database's).
// Filtering happens on the server from the query string, so the page works without scripts and a filtered view can be bookmarked.
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
export default async function BillsList({ supabase, apartmentId, month, filter, q, lang, today }: { supabase: SupabaseClient; apartmentId: string; month: string; today: string; filter: Filter; q: string; lang: Lang }) {
  const t = translator(MAINT, lang), b = translator(BILLING, lang), m7 = month.slice(0, 7)
  const [dv, kv] = await Promise.all([
    readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'flat_no' }),
    readView(supabase, 'bills', apartmentId, {}, { all: true }),
  ])
  const x = translator(TABS, lang)
  const all0 = dv.ok ? (dv.value as Row[]) : []
  const top = <PageTop title={navTitle(lang, 'bills')} help={t('billsSub')} month={<HeaderMonth href={`/living/bills?show=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}&month=`} month={m7} current={today.slice(0, 7)} known={all0.map((r) => String(r.billing_month ?? '').slice(0, 7))} />} />
  if (!dv.ok) return <Kit>{top}<ErrorState title={t('unavailable')} hint={t('unavailableHint')} /></Kit>
  const kind = new Map((kv.ok ? (kv.value as Row[]) : []).map((b) => [String(b.bill_id), String(b.period_kind)]))
  const all = dv.value as Row[], month_ = all.filter((r) => String(r.billing_month ?? '').slice(0, 7) === m7)
  const rows = month_.filter((r) => keepBill(r, filter, q))
  const state = (r: Row): [Tone, string] => num(r.outstanding) <= 0 ? ['ok', t('paid')] : r.due_status === 'overdue' ? ['warn', `${t('overdue')} · ${t('daysLate', { n: num(r.days_overdue) })}`] : r.due_status === 'not_yet_due' ? ['info', t('notDue')] : num(r.paid) > 0 ? ['warn', t('partPaid')] : ['warn', t('unpaid')]
  const qs = (f: Filter) => `/living/bills?month=${m7}&show=${f}${q ? `&q=${encodeURIComponent(q)}` : ''}`

  return (
    <Kit>
      {top}
      {month_.length === 0 ? <Card><div className={v.empty}>
        <span className={v.emptyIcon} aria-hidden="true"><Icon name="receipt" size={28} /></span>
        <h2>{x('noBillsFor', { month: monthText(month, lang, true) })}</h2>
        <p className={s.sub}>{x('noBillsHint')}</p>
        <GoLink href={`/living/finance/billing?step=review&month=${m7}`} label={x('openStepOf', { n: 5, name: b('s_review') })}>{x('openStep', { n: 5 })}</GoLink>
      </div></Card> : <>
      <Card>
      {/* the tabs of the card, each with its count, and Find a flat on the same row (same addresses: show=, q=) */}
      <div className={v.top} data-view-row>
        <Choices look="tabs" label={t('filter')} caption={t('filter')} active={filter} options={FILTERS.map((f) => ({ id: f, label: t(`f_${f}`), badge: month_.filter((r) => keepBill(r, f, q)).length, href: qs(f) }))} />
        <FindFlat month={m7} show={filter} q={q} label={t('findFlat')} placeholder={x('findFlatPh')} clear={t('clear')} />
      </div>
      {rows.length > 0 ? <FigureTiles label={t('totals')}>
        <FigureTile kind="billed" label={t('colBilled')} value={rows.reduce((a, r) => a + num(r.total), 0)} />
        <FigureTile kind="paid" label={t('colPaid')} value={rows.reduce((a, r) => a + num(r.paid), 0)} />
        <FigureTile kind="owed" label={t('colOutstanding')} value={rows.reduce((a, r) => a + num(r.outstanding), 0)} />
      </FigureTiles> : null}
      <p className={v.shown} aria-live="polite">{t('shownN', { n: rows.length, total: month_.length })}</p>
      <Table plain caption={t('billsTitle')} rows={rows} rowKey={(r) => String(r.bill_id)} empty={<Empty icon="receipt" text={t('noMatch')} action={<ButtonLink href={`/living/bills?month=${m7}`}>{t('f_all')}</ButtonLink>} />} columns={[
        { key: 'f', label: t('colFlat'), render: (r) => <Link href={`/living/finance/ledger?flat=${String(r.flat_id)}`}>{String(r.flat_no)}</Link> },
        { key: 'k', label: t('colKind'), render: (r) => <>{kind.get(String(r.bill_id)) === 'water' ? t('water') : t('maintenance')}{num(r.seq) > 1 ? <span className={s.sub}> · {t('supp')}</span> : null}</> },
        { key: 'b', label: t('colBilled'), numeric: true, render: (r) => <Money value={r.total} /> },
        { key: 'p', label: t('colPaid'), numeric: true, render: (r) => <Money value={r.paid} /> },
        { key: 'o', label: t('colOutstanding'), numeric: true, part: 'amount', render: (r) => (num(r.outstanding) > 0 ? <Due><Money value={r.outstanding} /></Due> : <Money value={r.outstanding} />) },
        { key: 'd', label: t('colDue'), render: (r) => <>{dayText(r.due_date, lang)}{r.flat_extended ? <span className={s.sub}> ({t('extended')})</span> : null}</> },
        { key: 's', label: t('status'), part: 'status', render: (r) => { const [tone, l] = state(r); return <StatusBadge tone={tone}>{l}</StatusBadge> } },
      ]} />
      </Card>
      </>}
    </Kit>
  )
}

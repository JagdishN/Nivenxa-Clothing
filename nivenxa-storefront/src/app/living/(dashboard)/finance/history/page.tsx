import { readViewPage } from '@/lib/living/api/finance'
import { getApartmentRegion } from '@/lib/living/region'
import { dayBefore, financialYear } from '@/lib/living/zoneDates'
import { fundName, incomeCategoryName } from '@/lib/living/messages'
import { ErrorState, Money, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import PickField from '@/app/living/_ui/PickField'
import { dayText } from '@/app/living/_ui/dates'
import { Kind, Two, payStyles as p, type KindTone } from '../_money/look'
import HistoryPeriod, { type Period } from './HistoryFilters'
import { Pager, moneyCtx, pageParam, statusText, statusTone, accountText, methodText, str, type Row, type TM } from '../_money/kit'
import { navTitle } from '@/app/living/_ui/nav'

// Transaction history: payments from flats (biz_v_resident_payments) and every other money entry (biz_v_money_entries: income, transfers, deposits, prepaid costs),
// newest first, filtered by type and date in the database. For "all", each source is read in the database up to the page asked for and the two are merged by date.
// Look (Prompt P, owner design "Payments · Transaction history"): Show and Period as lists that apply when changed (the same type, from and to values; no Show button and no
// date boxes unless Custom range is chosen), the kind of each entry as a coloured label, dates in words. The page has no download, so none is shown.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/history'
const SIZE = 30
const TYPES = ['payment', 'income', 'transfer', 'deposit'] as const
type H = { id: string; date: string; type: string; who: string; detail: string; amount: unknown; status: unknown }
const kindTone = (k: string): KindTone => (k === 'payment' ? 'tag' : k === 'income' ? 'plain' : k === 'transfer' ? 'info' : k.startsWith('deposit') ? 'have' : 'plain')

const typeText = (t: TM, k: string) => (k === 'payment' ? t('t_payment') : k === 'income' ? t('t_income') : k === 'transfer' ? t('t_transfer') : k.startsWith('deposit') ? t('t_deposit') : k === 'prepaid_release' ? t('t_prepaid_release') : k)

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, today } = await moneyCtx()
  const page = pageParam(sp.page)
  const type = (TYPES as readonly string[]).includes(str(sp.type)) ? str(sp.type) : ''
  const valid = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '')
  const from = valid(str(sp.from)), to = valid(str(sp.to))
  const want = (page + 1) * SIZE
  const dates = { ...(from ? { from } : {}), ...(to ? { to } : {}) }
  const pay = !type || type === 'payment' ? await readViewPage(supabase, 'paymentHistory', apartment.id, { order: 'paid_date', page: type ? page : 0, size: type ? SIZE : Math.min(want, 100), ...dates }) : null
  const ent = isManager && type !== 'payment' ? await readViewPage(supabase, 'moneyEntries', apartment.id, { order: 'entry_date', page: type ? page : 0, size: type ? SIZE : Math.min(want, 100), filters: type === 'income' || type === 'transfer' ? { kind: type } : {}, ...dates }) : null
  const failed = (pay && !pay.ok) || (ent && !ent.ok)
  let list: H[] = [
    ...(pay?.ok ? (pay.value.rows as Row[]).map((p) => ({ id: 'p' + p.payment_id, date: String(p.paid_date), type: 'payment', who: `${t('flat')} ${String(p.flat_no ?? '')}`, detail: [methodText(t, p.method), isManager ? p.reference : null].filter(Boolean).join(' · '), amount: p.amount, status: p.status })) : []),
    ...(ent?.ok ? (ent.value.rows as Row[]).filter((e) => type !== 'deposit' || String(e.kind).startsWith('deposit')).map((e) => ({ id: 'e' + e.entry_id, date: String(e.entry_date), type: String(e.kind), who: [e.flat_no ? `${t('flat')} ${String(e.flat_no)}` : null, e.payer_name].filter(Boolean).join(' · '),
      detail: [e.category_code ? incomeCategoryName(String(e.category_code), String(e.category_name ?? ''), lang) : null, String(e.description ?? ''), e.kind === 'transfer' ? `${accountText(t, e.account)} · ${fundName(String(e.fund_code), String(e.fund_name ?? ''), lang)} → ${accountText(t, e.to_account)} · ${fundName(String(e.to_fund_code), String(e.to_fund_name ?? ''), lang)}` : null].filter(Boolean).join(' · '), amount: e.amount, status: e.status })) : []),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  let more: boolean
  if (type) more = !!((pay?.ok && pay.value.more) || (ent?.ok && ent.value.more))
  else { more = list.length > want || !!((pay?.ok && pay.value.more) || (ent?.ok && ent.value.more)); list = list.slice(page * SIZE, page * SIZE + SIZE) }
  const q = (k: string) => `${BASE}?${new URLSearchParams({ ...(k ? { type: k } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()}`
  // the periods of the Period list: only From and To pairs from today, this month and the apartment's financial year (as Reports uses it)
  const region = await getApartmentRegion(supabase, apartment.id, today)
  const fy = financialYear(today, region.fyStartMonth ?? 1, region.fyStartDay ?? 1)
  const monthStart = `${today.slice(0, 8)}01`, lastStart = (() => { const d = new Date(`${monthStart}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10) })()
  const periods: Period[] = [
    { id: 'any', label: t('anyTime'), from: '', to: '' },
    { id: 'this_month', label: t('thisMonth'), from: monthStart, to: today },
    { id: 'last_month', label: t('lastMonth'), from: lastStart, to: dayBefore(monthStart) },
    { id: 'fy_this', label: t('fyThis'), from: fy.start, to: today },
    { id: 'fy_last', label: t('fyLast'), from: fy.previous, to: dayBefore(fy.start) },
  ]
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'moneyHistory')} helpInHead help={<p>{t('hiLead')}</p>} />
      <div className={p.filterRow}><div className={p.filters}>
        <PickField fit label={t('showType')} value={type} options={(['', ...(isManager ? TYPES : ['payment'])] as string[]).map((k) => ({ id: k, label: k ? typeText(t, k) : t('allEntries'), href: q(k) }))} />
        <HistoryPeriod base={BASE} type={type} from={from} to={to} today={today} periods={periods} labels={{ period: t('period'), custom: t('customRange'), from: t('fromDate'), to: t('toDate') }} />
      </div></div>
      {failed ? <ErrorState title={t('notAvailable')} /> : <Card>
        <Table<H> plain caption={t('hiTitle')} rows={list} rowKey={(x) => x.id} empty={<Empty icon="history" text={t('noHistory')} />} columns={[
          { key: 'd', label: t('date'), render: (x) => dayText(x.date, lang) },
          { key: 't', label: t('colKind'), render: (x) => <Kind tone={kindTone(x.type)}>{typeText(t, x.type)}</Kind> },
          { key: 'w', label: t('receivedFrom'), part: 'name', render: (x) => x.who || <span className={p.dash}>—</span> },
          { key: 'x', label: t('details'), render: (x) => <Two top={x.detail} /> },
          { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
          { key: 's', label: t('status'), part: 'status', render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        ]} />
        <Pager base={BASE} params={{ type, from, to }} page={page} more={more} t={t} />
      </Card>}
    </Kit>
  )
}

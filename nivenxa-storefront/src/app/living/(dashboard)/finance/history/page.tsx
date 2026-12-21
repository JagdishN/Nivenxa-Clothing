import Link from 'next/link'
import { readViewPage } from '@/lib/living/api/finance'
import { fundName, incomeCategoryName } from '@/lib/living/messages'
import { DataTable, EmptyState, ErrorState, Money, PageHeader, StatusBadge } from '@/app/living/_ui/ui'
import { Pager, moneyCtx, pageParam, statusText, statusTone, accountText, methodText, str, type Row, type TM } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'
import Choices from '@/app/living/_ui/Choices'

// Transaction history: payments from flats (biz_v_resident_payments) and every other money entry (biz_v_money_entries: income, transfers, deposits, prepaid costs),
// newest first, filtered by type and date in the database. For "all", each source is read in the database up to the page asked for and the two are merged by date.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/history'
const SIZE = 30
const TYPES = ['payment', 'income', 'transfer', 'deposit'] as const
type H = { id: string; date: string; type: string; who: string; detail: string; amount: unknown; status: unknown }

const typeText = (t: TM, k: string) => (k === 'payment' ? t('t_payment') : k === 'income' ? t('t_income') : k === 'transfer' ? t('t_transfer') : k.startsWith('deposit') ? t('t_deposit') : k === 'prepaid_release' ? t('t_prepaid_release') : k)

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t } = await moneyCtx()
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
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'moneyHistory')} sub={t('hiLead')} />
      <Choices label={t('showType')} caption={t('showType')} active={type} options={(['', ...(isManager ? TYPES : ['payment'])] as string[]).map((k) => ({ id: k, label: k ? typeText(t, k) : t('all'), href: q(k) }))} />
      <form className={s.filterBar} method="get" action={BASE} role="search" aria-label={t('search')}>
        {type ? <input type="hidden" name="type" value={type} /> : null}
        <div className={s.field}><label htmlFor="h-from">{t('fromDate')}</label><input id="h-from" name="from" type="date" className={s.input} defaultValue={from} /></div>
        <div className={s.field}><label htmlFor="h-to">{t('toDate')}</label><input id="h-to" name="to" type="date" className={s.input} defaultValue={to} /></div>
        <button type="submit" className={s.btnQuiet}>{t('apply')}</button>{from || to ? <Link className={s.btnQuiet} href={q(type)}>{t('clear')}</Link> : null}
      </form>
      {failed ? <ErrorState title={t('notAvailable')} /> : <DataTable<H> caption={t('hiTitle')} rows={list} rowKey={(x) => x.id} empty={<EmptyState title={t('noHistory')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => x.date },
        { key: 't', label: t('colKind'), render: (x) => typeText(t, x.type) },
        { key: 'w', label: t('receivedFrom'), render: (x) => x.who },
        { key: 'x', label: t('details'), render: (x) => <span className={s.sub}>{x.detail}</span> },
        { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('status'), render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
      ]} />}
      <Pager base={BASE} params={{ type, from, to }} page={page} more={more} t={t} />
    </div>
  )
}

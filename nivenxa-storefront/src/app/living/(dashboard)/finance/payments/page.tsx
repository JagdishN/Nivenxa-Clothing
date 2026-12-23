import { readViewPage } from '@/lib/living/api/finance'
import { ErrorState, Money, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SplitButton from '@/app/living/_ui/SplitButton'
import SidePanel from '@/app/living/_ui/SidePanel'
import PickField from '@/app/living/_ui/PickField'
import { dayText, monthText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import { Tabs, monthParam } from '../shared'
import RecordPayment, { type OpenBill } from './RecordPayment'
import ApplyHeld, { type HeldBill } from './ApplyHeld'
import { Pager, moneyCtx, num, pageParam, statusText, statusTone, methodText, str, type Row } from '../_money/kit'
import { Amount, FlatName, RowLinks, Two, payStyles as p } from '../_money/look'
import { navTitle } from '@/app/living/_ui/nav'

// Payments: record a confirmed payment (managers), the payments received (read a page at a time in the database), what each payment paid for, and money held back
// for a manager's decision. A resident sees only their own flat (the database decides, not this page). Money never moves from here without a manager-confirmed record.
// Look (Prompt P, owner designs "Payments · Payments received" and "Record a payment panel"): the views as a small switch (the same ?tab= addresses), Record a payment as the
// primary button opening the same form in a side panel (the old ?tab=record opens it), one card per view with the shared table. Every value sent is as before.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/payments'
const SIZE = 25

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, get, flats, A, money, today, on } = await moneyCtx()
  const tabs = isManager
    ? [{ id: 'history', label: t('tabHistory') }, { id: 'settled', label: t('tabSettled') }, { id: 'unapplied', label: t('tabUnapplied') }]
    : [{ id: 'history', label: t('tabMine') }, { id: 'settled', label: t('tabSettled') }]
  // the form that was the first tab is now a side panel: its old address opens it over the first view
  const recordOpen = isManager && sp.tab === 'record'
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month, today)
  const page = pageParam(sp.page), flatId = flats.some((f) => f.id === str(sp.flat)) ? str(sp.flat) : ''
  const flatNo = (id: unknown) => flats.find((f) => f.id === id)?.flat_no ?? ''
  const filters: Record<string, string> = flatId ? { flat_id: flatId } : {}
  const day = (v: unknown) => dayText(v, lang)
  const bills = isManager ? await get('bills') : []
  // the Flat filter, in the card's top row: a list that applies when a flat is chosen (the same address: tab and flat)
  const flatPick = isManager ? <PickField fit label={t('flat')} value={flatId} options={[{ id: '', label: t('allFlats'), href: `${BASE}?tab=${tab}` }, ...flats.map((f) => ({ id: f.id, label: `${t('flat')} ${f.flat_no}`, href: `${BASE}?tab=${tab}&flat=${f.id}` }))]} /> : null

  let body: React.ReactNode = null
  if (tab === 'history' || tab === 'settled') {
    const r = tab === 'history'
      ? await readViewPage(supabase, 'paymentHistory', apartment.id, { order: 'paid_date', page, size: SIZE, filters })
      : await readViewPage(supabase, 'paymentSettlements', apartment.id, { order: 'paid_date', page, size: SIZE, filters })
    const rows = r.ok ? (r.value.rows as Row[]) : null
    const allocations = tab === 'history' ? (await get('allocationHistory')) ?? [] : []
    const head = flatPick ? <div className={p.cardHead}><span />{flatPick}</div> : null
    if (rows === null) body = <ErrorState title={t('notAvailable')} />
    else if (tab === 'history') body = <Card>{head}
      <Table<Row> plain caption={t('tabHistory')} rows={rows} rowKey={(x) => String(x.payment_id)} empty={<Empty icon="card" text={t('noPayments')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => day(x.paid_date) },
        { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={x.flat_no ?? flatNo(x.flat_id)} /> },
        { key: 'm', label: t('method'), render: (x) => <Two top={methodText(t, x.method)} sub={isManager && x.reference ? String(x.reference) : undefined} /> },
        { key: 'a', label: t('colReceived'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
        { key: 'al', label: t('colAllocated'), numeric: true, render: (x) => <Money value={x.allocated} /> },
        { key: 'un', label: t('colNotUsed'), numeric: true, render: (x) => <Amount value={x.unallocated} tone="advance" /> },
        { key: 's', label: t('status'), part: 'status', render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        { key: 'x', label: t('actions'), render: (x) => { const ev = allocations.filter((e) => e.payment_id === x.payment_id); return <RowLinks>
          {ev.length > 0 ? <SidePanel kind="text" label={ev.length === 1 ? t('nChanges1') : t('nChanges', { n: ev.length })} title={t('changesTitle')} sub={`${t('flat')} ${String(x.flat_no ?? '')} · ${day(x.paid_date)} · ${money(x.amount)}`}>
            <ul className={p.lines}>{ev.map((e, i) => <li key={i}>{dayText(on(e.created_at), lang)} · {e.kind === 'release' ? t('released') : t('allocated')} <Money value={e.amount} />{e.reason ? ` · ${String(e.reason)}` : ''}</li>)}</ul>
          </SidePanel> : null}
          {isManager && x.status === 'posted' ? <SidePanel kind="text" label={t('reverse')} name={`${t('reversePay')}: ${t('flat')} ${String(x.flat_no ?? '')}, ${money(x.amount)}`} title={t('reversePay')} sub={`${t('flat')} ${String(x.flat_no ?? '')} · ${day(x.paid_date)} · ${money(x.amount)}`}>
            <OpForm closeAfter needsKey path={`${A}/payment/reverse`} submit={t('reversePay')} fixed={{ paymentId: x.payment_id, date: today }} effect={t('reversePayEffect')} fields={[{ name: 'reason', label: t('reverseWhy'), required: true }]} />
          </SidePanel> : null}</RowLinks> } },
      ]} />
      <Pager base={BASE} params={{ tab, flat: flatId }} page={page} more={r.ok && r.value.more} t={t} /></Card>
    else {
      // "Bill for November 2026 (automatic)": the month in words, the way it was used after it
      const what = (x: Row) => x.target_kind === 'bill' ? t('tk_bill', { month: monthText(x.target_month, lang, true) }) : x.target_kind === 'adjustment' ? t('tk_adjustment') : x.target_kind === 'late_charge' ? t('tk_late_charge') : x.target_kind === 'advance' ? t('tk_advance') : x.target_kind === 'unapplied' ? t('tk_unapplied') : String(x.target_kind ?? '').replace(/_/g, ' ')
      const MODES = { automatic: 'mode_automatic', explicit: 'mode_selected', selected: 'mode_selected', remainder: 'mode_remainder', later: 'mode_later', reallocation: 'mode_reallocation', release: 'mode_release', hold: 'mode_hold', apply: 'mode_apply', to_advance: 'mode_to_advance', unapplied: 'mode_unapplied' } as const
      const modeKey = (m: unknown) => { const k = MODES[String(m) as keyof typeof MODES]; return k ? t(k) : String(m ?? '').replace(/_/g, ' ') }
      body = <Card>{head}<p className={p.lead}>{t('setLead')}</p>
        <Table<Row> plain caption={t('setTitle')} rows={rows} rowKey={(x) => `${x.payment_id}-${x.target_kind}-${x.target_id}-${x.batch_key}-${x.at}`} empty={<Empty icon="card" text={t('noSettlements')} />} columns={[
          { key: 'd', label: t('date'), render: (x) => day(x.paid_date) },
          { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={x.flat_no} /> },
          { key: 'r', label: t('colReceipt'), render: (x) => (x.receipt_no ? String(x.receipt_no) : <Amount value={null} />) },
          { key: 'w', label: t('colPaidFor'), render: (x) => <Two top={<>{what(x)} <span className={p.sub}>({modeKey(x.mode)})</span></>} sub={x.payment_status === 'reversed' ? <StatusBadge tone="bad">{t('st_reversed')}</StatusBadge> : undefined} /> },
          { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
          { key: 'o', label: t('colStillOwed'), numeric: true, render: (x) => <Amount value={x.target_outstanding_now} tone="due" /> },
        ]} />
        <Pager base={BASE} params={{ tab, flat: flatId }} page={page} more={r.ok && r.value.more} t={t} /></Card>
    }
  } else if (tab === 'unapplied' && isManager) {
    const rows = await get('unappliedMoney')
    const held = (rows ?? []).filter((x) => num(x.held_at_receipt) > 0)
    body = rows === null ? <ErrorState title={t('notAvailable')} /> : held.length === 0 ? <Card><Empty icon="wallet" title={t('noUnapplied')} text={t('unLead')} /></Card> : <Card><p className={p.lead}>{t('unLead')}</p>
      <Table<Row> plain caption={t('unTitle')} rows={held} rowKey={(x) => String(x.payment_id)} columns={[
        { key: 'd', label: t('date'), render: (x) => day(x.paid_date) },
        { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={x.flat_no} /> },
        { key: 'p', label: t('colReceived'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 'h', label: t('colHeldAt'), numeric: true, render: (x) => <Amount value={x.held_at_receipt} /> },
        { key: 'td', label: t('colToDues'), numeric: true, render: (x) => <Amount value={x.applied_to_dues} /> },
        { key: 'ta', label: t('colToAdvance'), numeric: true, render: (x) => <Amount value={x.moved_to_advance} tone="advance" /> },
        { key: 'n', label: t('colHeldNow'), numeric: true, part: 'amount', render: (x) => <Amount value={x.unapplied_now} strong /> },
        { key: 'x', label: t('actions'), render: (x) => num(x.unapplied_now) > 0 && x.status === 'posted' ? <SidePanel kind="text" label={t('decideHeld')} title={t('decideHeldTitle', { flat: String(x.flat_no ?? '') })}>
          <ApplyHeld apartmentId={apartment.id} paymentId={String(x.payment_id)} flatNo={String(x.flat_no ?? '')} held={num(x.unapplied_now)} bills={(bills ?? []).filter((b) => b.flat_id === x.flat_id && num(b.outstanding) > 0).sort((a, b) => String(a.month).localeCompare(String(b.month))) as unknown as HeldBill[]} />
        </SidePanel> : null },
      ]} /></Card>
  }

  const record = isManager ? <SplitButton actions={[{ id: 'record', label: t('tabRecord'), icon: 'plus', sub: t('recSub'), open: recordOpen,
    content: bills === null ? <ErrorState title={t('notAvailable')} /> : <RecordPayment today={today} apartmentId={apartment.id} flats={flats} bills={bills as unknown as OpenBill[]} /> }]} /> : null
  return (
    <Kit>
      <PageTop title={navTitle(lang, isManager ? 'payments' : 'myPayments')} helpInHead help={<p>{isManager ? t('payLeadM') : t('payLeadR')}</p>} />
      <ViewRow actions={record}><Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} label={t('views')} /></ViewRow>
      {body}
    </Kit>
  )
}

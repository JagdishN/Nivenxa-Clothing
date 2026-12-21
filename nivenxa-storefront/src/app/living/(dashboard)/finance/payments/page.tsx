import Link from 'next/link'
import { readViewPage } from '@/lib/living/api/finance'
import { DataTable, EmptyState, ErrorState, Money, Notice, PageHeader, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { Tabs, monthParam } from '../shared'
import RecordPayment, { type OpenBill } from './RecordPayment'
import ApplyHeld, { type HeldBill } from './ApplyHeld'
import { Pager, moneyCtx, num, pageParam, statusText, statusTone, methodText, str, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Payments: record a confirmed payment (managers), the payments received (read a page at a time in the database), what each payment paid for, and money held back
// for a manager's decision. A resident sees only their own flat (the database decides, not this page). Money never moves from here without a manager-confirmed record.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/payments'
const SIZE = 25

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, get, flats, A, money, today, on } = await moneyCtx()
  const tabs = isManager
    ? [{ id: 'record', label: t('tabRecord') }, { id: 'history', label: t('tabHistory') }, { id: 'settled', label: t('tabSettled') }, { id: 'unapplied', label: t('tabUnapplied') }]
    : [{ id: 'history', label: t('tabMine') }, { id: 'settled', label: t('tabSettled') }]
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month, today)
  const page = pageParam(sp.page), flatId = flats.some((f) => f.id === str(sp.flat)) ? str(sp.flat) : ''
  const flatNo = (id: unknown) => flats.find((f) => f.id === id)?.flat_no ?? ''
  const filters: Record<string, string> = flatId ? { flat_id: flatId } : {}

  let body: React.ReactNode = null
  if (tab === 'record' && isManager) {
    const bills = await get('bills')
    body = bills === null ? <ErrorState title={t('notAvailable')} /> : <RecordPayment today={today} apartmentId={apartment.id} flats={flats} bills={bills as unknown as OpenBill[]} />
  } else if (tab === 'history' || tab === 'settled') {
    const r = tab === 'history'
      ? await readViewPage(supabase, 'paymentHistory', apartment.id, { order: 'paid_date', page, size: SIZE, filters })
      : await readViewPage(supabase, 'paymentSettlements', apartment.id, { order: 'paid_date', page, size: SIZE, filters })
    const rows = r.ok ? (r.value.rows as Row[]) : null
    const allocations = tab === 'history' ? (await get('allocationHistory')) ?? [] : []
    const filter = isManager ? (
      <form className={s.filterBar} method="get" action={BASE} role="search" aria-label={t('search')}>
        <input type="hidden" name="tab" value={tab} />
        <div className={s.field}><label htmlFor="pf-flat">{t('flat')}</label><select id="pf-flat" name="flat" className={s.select} defaultValue={flatId}><option value="">{t('all')}</option>{flats.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}</select></div>
        <button type="submit" className={s.btnQuiet}>{t('apply')}</button>{flatId ? <Link className={s.btnQuiet} href={`${BASE}?tab=${tab}`}>{t('clear')}</Link> : null}
      </form>) : null
    if (rows === null) body = <ErrorState title={t('notAvailable')} />
    else if (tab === 'history') body = <>{filter}
      <DataTable<Row> caption={t('tabHistory')} rows={rows} rowKey={(p) => String(p.payment_id)} empty={<EmptyState title={t('noPayments')} />} columns={[
        { key: 'd', label: t('date'), render: (p) => String(p.paid_date) },
        { key: 'f', label: t('flat'), render: (p) => String(p.flat_no ?? flatNo(p.flat_id)) },
        { key: 'm', label: t('method'), render: (p) => <>{methodText(t, p.method)}{isManager && p.reference ? <div className={s.sub}>{String(p.reference)}</div> : null}</> },
        { key: 'a', label: t('colReceived'), numeric: true, render: (p) => <Money value={p.amount} /> },
        { key: 'al', label: t('colAllocated'), numeric: true, render: (p) => <Money value={p.allocated} /> },
        { key: 'un', label: t('colUnallocated'), numeric: true, render: (p) => <Money value={p.unallocated} /> },
        { key: 's', label: t('status'), render: (p) => { const ev = allocations.filter((e) => e.payment_id === p.payment_id); return <>
          <StatusBadge tone={statusTone(p.status)}>{statusText(t, p.status)}</StatusBadge>
          {ev.length > 0 ? <details><summary>{t('allocHistory', { n: ev.length })}</summary><ul style={{ paddingLeft: '1rem', margin: '0.25rem 0' }}>{ev.map((e, i) => <li key={i}>{on(e.created_at)} · {e.kind === 'release' ? t('released') : t('allocated')} <Money value={e.amount} />{e.reason ? ` · ${String(e.reason)}` : ''}</li>)}</ul></details> : null}
          {isManager && p.status === 'posted' ? <div style={{ marginTop: '0.25rem' }}><Drawer quiet label={t('reverse')} title={`${t('reversePay')} · ${String(p.flat_no ?? '')} · ${money(p.amount)}`}>
            <OpForm compact needsKey path={`${A}/payment/reverse`} submit={t('reversePay')} fixed={{ paymentId: p.payment_id, date: today }} effect={t('reversePayEffect')} fields={[{ name: 'reason', label: t('reverseWhy'), required: true }]} />
          </Drawer></div> : null}</> } },
      ]} />
      <Pager base={BASE} params={{ tab, flat: flatId }} page={page} more={r.ok && r.value.more} t={t} /></>
    else {
      const what = (x: Row) => x.target_kind === 'bill' ? t('tk_bill', { month: String(x.target_month ?? '').slice(0, 7) }) : x.target_kind === 'adjustment' ? t('tk_adjustment') : x.target_kind === 'late_charge' ? t('tk_late_charge') : x.target_kind === 'advance' ? t('tk_advance') : x.target_kind === 'unapplied' ? t('tk_unapplied') : String(x.target_kind ?? '')
      const MODES = { automatic: 'mode_automatic', explicit: 'mode_selected', selected: 'mode_selected', remainder: 'mode_remainder', later: 'mode_later', reallocation: 'mode_reallocation', release: 'mode_release', hold: 'mode_hold', apply: 'mode_apply', to_advance: 'mode_to_advance', unapplied: 'mode_unapplied' } as const
      const modeKey = (m: unknown) => { const k = MODES[String(m) as keyof typeof MODES]; return k ? t(k) : String(m ?? '') }
      body = <>{filter}<p className={s.sub}>{t('setLead')}</p>
        <DataTable<Row> caption={t('setTitle')} rows={rows} rowKey={(x) => `${x.payment_id}-${x.target_kind}-${x.target_id}-${x.batch_key}-${x.at}`} empty={<EmptyState title={t('noSettlements')} />} columns={[
          { key: 'd', label: t('date'), render: (x) => String(x.paid_date) },
          { key: 'f', label: t('flat'), render: (x) => String(x.flat_no ?? '') },
          { key: 'r', label: t('colReceipt'), render: (x) => String(x.receipt_no ?? '—') },
          { key: 'w', label: t('colPaidFor'), render: (x) => <>{what(x)} <span className={s.sub}>({modeKey(x.mode)})</span>{x.payment_status === 'reversed' ? <> <StatusBadge tone="bad">{t('st_reversed')}</StatusBadge></> : null}</> },
          { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
          { key: 'o', label: t('colStillOwed'), numeric: true, render: (x) => x.target_outstanding_now === null || x.target_outstanding_now === undefined ? '—' : <Money value={x.target_outstanding_now} /> },
        ]} />
        <Pager base={BASE} params={{ tab, flat: flatId }} page={page} more={r.ok && r.value.more} t={t} /></>
    }
  } else if (tab === 'unapplied' && isManager) {
    const [rows, bills] = await Promise.all([get('unappliedMoney'), get('bills')])
    const held = (rows ?? []).filter((x) => num(x.held_at_receipt) > 0)
    body = rows === null ? <Notice tone="neutral">{t('notAvailable')}</Notice> : <>
      <p className={s.sub}>{t('unLead')}</p>
      <DataTable<Row> caption={t('unTitle')} rows={held} rowKey={(x) => String(x.payment_id)} empty={<EmptyState title={t('noUnapplied')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => String(x.paid_date) },
        { key: 'f', label: t('flat'), render: (x) => String(x.flat_no ?? '') },
        { key: 'p', label: t('colReceived'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 'h', label: t('colHeldAt'), numeric: true, render: (x) => <Money value={x.held_at_receipt} /> },
        { key: 'td', label: t('colToDues'), numeric: true, render: (x) => <Money value={x.applied_to_dues} /> },
        { key: 'ta', label: t('colToAdvance'), numeric: true, render: (x) => <Money value={x.moved_to_advance} /> },
        { key: 'n', label: t('colHeldNow'), numeric: true, render: (x) => <strong><Money value={x.unapplied_now} /></strong> },
        { key: 'x', label: t('actions'), render: (x) => num(x.unapplied_now) > 0 && x.status === 'posted' ? <Drawer quiet label={t('decideHeld')} title={t('decideHeldTitle', { flat: String(x.flat_no ?? '') })}>
          <ApplyHeld apartmentId={apartment.id} paymentId={String(x.payment_id)} flatNo={String(x.flat_no ?? '')} held={num(x.unapplied_now)} bills={(bills ?? []).filter((b) => b.flat_id === x.flat_id && num(b.outstanding) > 0).sort((p, q) => String(p.month).localeCompare(String(q.month))) as unknown as HeldBill[]} />
        </Drawer> : null },
      ]} /></>
  }

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, isManager ? 'payments' : 'myPayments')} sub={isManager ? t('payLeadM') : t('payLeadR')} />
      <Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} />
      {body}
    </div>
  )
}

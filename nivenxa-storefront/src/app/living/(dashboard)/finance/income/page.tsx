import { readViewPage } from '@/lib/living/api/finance'
import { fundName, incomeCategoryName } from '@/lib/living/messages'
import { ErrorState, Money, PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import { dayText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import Decide from '../_money/Decide'
import Choices from '@/app/living/_ui/Choices'
import l from '@/app/living/_ui/Lists.module.scss'
import { Kind, RowLinks, Two, type KindTone } from '../_money/look'
import { Tabs, monthParam } from '../shared'
import { Pager, moneyCtx, pageParam, statusText, statusTone, accountOptions, accountText, methodOptions, methodText, str, type Row } from '../_money/kit'
import { navTitle } from '@/app/living/_ui/nav'

// Other income (not a flat's bill) and moving money between bank, cash and funds. Entries are read a page at a time in the database. Each action is one database
// operation; the database applies the approval rule (a second person where required), the fund rules and the reversal rule. System names are translated by code;
// names an apartment typed are shown as typed.
// Look (Prompt P, owner design "Payments · Other income and transfers"): the views as a small switch; Record income as the primary button with Move money behind its arrow (Add a
// fund, Add a kind of income on their views); All, Income and Transfers as line tabs with counts; the kind as a coloured label; Reverse as a link and Your decision as a small
// outline button, each opening a side panel. The forms send the same values as before.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/income'
const SIZE = 25

export default async function IncomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, c, get, flats, A, money, today } = await moneyCtx()
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'income')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const tabs = [{ id: 'entries', label: t('tabEntries') }, { id: 'funds', label: t('tabFunds') }, { id: 'categories', label: t('tabCategories') }]
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month, today), page = pageParam(sp.page)
  const kind = ['income', 'transfer'].includes(str(sp.kind)) ? str(sp.kind) : ''
  const [funds, cats] = await Promise.all([get('funds'), get('incomeCategories')])
  const fundOpts = (funds ?? []).map((f) => ({ value: String(f.code), label: fundName(String(f.code), String(f.name), lang) }))
  const catOpts = (cats ?? []).filter((x) => x.choosable !== false && x.active !== false).map((x) => ({ value: String(x.code), label: incomeCategoryName(String(x.code), String(x.name), lang) }))
  const kindText = (k: unknown) => (k === 'income' ? t('k_income') : k === 'transfer' ? t('k_transfer') : k === 'prepaid_release' ? t('k_prepaid_release') : k === 'deposit_received' ? `${t('t_deposit')} · ${t('de_receive')}` : k === 'deposit_refund' ? `${t('t_deposit')} · ${t('de_refund')}` : k === 'deposit_deduction' ? `${t('t_deposit')} · ${t('de_deduct')}` : String(k ?? ''))

  const kindTone = (k: unknown): KindTone => (k === 'income' ? 'tag' : k === 'transfer' ? 'info' : String(k).startsWith('deposit') ? 'have' : 'plain')
  const kindShort = (k: unknown) => (String(k).startsWith('deposit') ? t('t_deposit') : kindText(k))
  const fundAcct = (x: Row) => x.kind === 'transfer' ? `${accountText(t, x.account)} · ${fundName(String(x.fund_code), String(x.fund_name ?? ''), lang)} → ${accountText(t, x.to_account)} · ${fundName(String(x.to_fund_code), String(x.to_fund_name ?? ''), lang)}` : `${accountText(t, x.account)} · ${fundName(String(x.fund_code), String(x.fund_name ?? ''), lang)}`
  const record = <SplitButton actions={[
    { id: 'income', label: t('recIncome'), icon: 'plus', content: <OpForm closeAfter needsKey path={`${A}/income/record`} submit={t('recIncome')} effect={t('incomeEffect', { fund: '{fund}', amount: '{amount}', into: '{into}', date: '{date}' })} fields={[
          { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
          { name: 'category', label: t('category'), type: 'select', required: true, options: catOpts },
          { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' },
          { name: 'into', label: t('receivedInto'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' },
          { name: 'fund', label: t('fund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'payerKind', label: t('payer'), type: 'select', required: true, options: [{ value: 'resident', label: t('py_resident') }, { value: 'outside', label: t('py_outside') }, { value: 'bank', label: t('py_bank') }] },
          { name: 'flatId', label: t('payerFlat'), type: 'select', options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
          { name: 'payerName', label: t('payerName') },
          { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
          { name: 'description', label: t('description'), required: true },
          { name: 'reference', label: t('reference') },
        ]} /> },
    { id: 'transfer', label: t('recTransfer'), content: <OpForm closeAfter needsKey path={`${A}/money/transfer`} submit={t('recTransfer')} effect={t('transferMoneyEffect', { amount: '{amount}', from: '{fromAccount} · {fromFund}', to: '{toAccount} · {toFund}' })} fields={[
          { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
          { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' },
          { name: 'fromAccount', label: t('fromAccount'), type: 'select', required: true, options: accountOptions(t) },
          { name: 'fromFund', label: t('fromFund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'toAccount', label: t('toAccount'), type: 'select', required: true, options: accountOptions(t) },
          { name: 'toFund', label: t('toFund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'description', label: t('description'), required: true },
        ]} /> },
  ]} />

  let body: React.ReactNode = null, actions: React.ReactNode = record
  if (tab === 'entries') {
    const [r, all] = await Promise.all([readViewPage(supabase, 'moneyEntries', apartment.id, { order: 'entry_date', page, size: SIZE, filters: kind ? { kind } : {} }), get('moneyEntries')])
    const rows = r.ok ? (r.value.rows as Row[]) : null
    // the counts of the line tabs: the entries of each kind, as listed
    const count = (k: string) => (all === null ? undefined : all.filter((x) => !k || x.kind === k).length)
    body = <Card>
      <div className={l.cardTabs}><Choices look="tabs" label={t('showType')} caption={t('showType')} active={kind} options={[['', t('all')], ['income', t('k_income')], ['transfer', t('tabTransfersShort')]].map(([k, l]) => ({ id: k, label: l, badge: count(k), href: `${BASE}?tab=entries${k ? `&kind=${k}` : ''}` }))} /></div>
      {rows === null ? <ErrorState title={t('notAvailable')} /> : <Table<Row> plain caption={t('tabEntries')} rows={rows} rowKey={(x) => String(x.entry_id)} empty={<Empty icon="chart" text={t('noEntries')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => dayText(x.entry_date, lang) },
        { key: 'k', label: t('colKindOf'), render: (x) => <Two top={<Kind tone={kindTone(x.kind)}>{kindShort(x.kind)}</Kind>} sub={String(x.kind).startsWith('deposit') ? kindText(x.kind).split(' · ')[1] : x.category_code ? incomeCategoryName(String(x.category_code), String(x.category_name ?? ''), lang) : undefined} /> },
        { key: 'w', label: t('description'), part: 'name', render: (x) => <Two top={<strong>{String(x.description ?? '')}</strong>} sub={[x.flat_no ? `${t('flat')} ${String(x.flat_no)}` : null, x.payer_name, x.method ? methodText(t, x.method) : null, x.reference].filter(Boolean).join(' · ') || undefined} /> },
        { key: 'i', label: t('colFundAcct'), render: (x) => fundAcct(x) },
        { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('status'), part: 'status', render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        { key: 'x', label: t('actions'), render: (x) => { const what = `${kindText(x.kind)} · ${money(x.amount)}`; return <RowLinks>
          {(x.status === 'waiting' || x.status === 'pending') && !x.mine ? <SidePanel kind="secondary" label={t('approveOrReject')} name={`${t('approveOrReject')}: ${what}`} title={t('approveOrReject')} sub={what}>
            <Decide path={`${A}/money/decide`} fixed={{ entryId: x.entry_id }} effect={t('decideEntryEffect')} labels={{ note: t('note'), approve: t('approve'), reject: t('reject') }} /></SidePanel> : null}
          {x.status === 'posted' ? <SidePanel kind="text" label={t('reverse')} name={`${t('reverse')}: ${what}`} title={t('reverse')} sub={what}>
            <OpForm closeAfter path={`${A}/money/reverse`} submit={t('reverse')} fixed={{ entryId: x.entry_id }} effect={t('reverseEntryEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }, { name: 'date', label: t('date'), type: 'date', initial: today }]} /></SidePanel> : null}
        </RowLinks> } },
      ]} />}
      <Pager base={BASE} params={{ tab, kind }} page={page} more={r.ok && r.value.more} t={t} /></Card>
  } else if (tab === 'funds') {
    actions = <SplitButton actions={[{ id: 'fund', label: t('addEventFund'), icon: 'plus', content: <OpForm closeAfter path={`${A}/fund/add-event`} submit={t('addEventFund')} fields={[{ name: 'name', label: t('fundName'), required: true }]} /> }]} />
    body = funds === null ? <ErrorState title={t('notAvailable')} /> : <Card><Table<Row> plain caption={t('tabFunds')} rows={funds} rowKey={(x) => String(x.code)} columns={[
        { key: 'n', label: t('name'), part: 'name', render: (x) => <strong>{fundName(String(x.code), String(x.name), lang)}</strong> },
        { key: 'b', label: t('inBank'), numeric: true, render: (x) => <Money value={x.in_bank} /> },
        { key: 'c', label: t('inCash'), numeric: true, render: (x) => <Money value={x.in_cash} /> },
      ]} /></Card>
  } else {
    actions = <SplitButton actions={[{ id: 'category', label: t('addCategory'), icon: 'plus', content: <OpForm closeAfter path={`${A}/income/add-category`} submit={t('addCategory')} fields={[{ name: 'name', label: t('name'), required: true }, { name: 'code', label: t('code'), required: true }]} /> }]} />
    body = cats === null ? <ErrorState title={t('notAvailable')} /> : <Card><Table<Row> plain caption={t('tabCategories')} rows={cats} rowKey={(x) => String(x.category_id)} columns={[
        { key: 'n', label: t('name'), part: 'name', render: (x) => <strong>{incomeCategoryName(String(x.code), String(x.name), lang)}</strong> },
        { key: 'st', label: t('colStandard'), render: (x) => (x.standard ? c('yes') : c('no')) },
        { key: 'a', label: t('colActive'), part: 'status', render: (x) => <StatusBadge tone={x.active ? 'ok' : 'neutral'}>{x.active ? c('yes') : c('no')}</StatusBadge> },
        { key: 'x', label: t('actions'), render: (x) => <OpForm compact path={`${A}/income/set-category-active`} submit={x.active ? t('stop') : t('start')} fixed={{ categoryId: x.category_id, active: !x.active }} fields={[]} /> },
      ]} /></Card>
  }

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'income')} helpInHead help={<p>{t('inLead')}</p>} />
      <ViewRow actions={actions}><Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} label={t('views')} /></ViewRow>
      {body}
    </Kit>
  )
}

import Link from 'next/link'
import { readViewPage } from '@/lib/living/api/finance'
import { fundName, incomeCategoryName } from '@/lib/living/messages'
import { DataTable, EmptyState, ErrorState, Money, PageHeader, PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { Tabs, monthParam } from '../shared'
import { Pager, moneyCtx, pageParam, statusText, statusTone, accountOptions, accountText, methodOptions, methodText, str, todayIST, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Other income (not a flat's bill) and moving money between bank, cash and funds. Entries are read a page at a time in the database. Each action is one database
// operation; the database applies the approval rule (a second person where required), the fund rules and the reversal rule. System names are translated by code;
// names an apartment typed are shown as typed.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/income'
const SIZE = 25

export default async function IncomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, c, get, flats, A, money } = await moneyCtx()
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('inTitle')} /><PermissionState title={t('managersOnly')} hint="" /></div>
  const tabs = [{ id: 'entries', label: t('tabEntries') }, { id: 'funds', label: t('tabFunds') }, { id: 'categories', label: t('tabCategories') }]
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month), today = todayIST(), page = pageParam(sp.page)
  const kind = ['income', 'transfer'].includes(str(sp.kind)) ? str(sp.kind) : ''
  const [funds, cats] = await Promise.all([get('funds'), get('incomeCategories')])
  const fundOpts = (funds ?? []).map((f) => ({ value: String(f.code), label: fundName(String(f.code), String(f.name), lang) }))
  const catOpts = (cats ?? []).filter((x) => x.choosable !== false && x.active !== false).map((x) => ({ value: String(x.code), label: incomeCategoryName(String(x.code), String(x.name), lang) }))
  const kindText = (k: unknown) => (k === 'income' ? t('k_income') : k === 'transfer' ? t('k_transfer') : k === 'prepaid_release' ? t('k_prepaid_release') : k === 'deposit_received' ? `${t('t_deposit')} · ${t('de_receive')}` : k === 'deposit_refund' ? `${t('t_deposit')} · ${t('de_refund')}` : k === 'deposit_deduction' ? `${t('t_deposit')} · ${t('de_deduct')}` : String(k ?? ''))

  let body: React.ReactNode = null
  if (tab === 'entries') {
    const r = await readViewPage(supabase, 'moneyEntries', apartment.id, { order: 'entry_date', page, size: SIZE, filters: kind ? { kind } : {} })
    const rows = r.ok ? (r.value.rows as Row[]) : null
    body = <>
      <div className={s.toolbar}>
        <Drawer label={t('recIncome')}><OpForm compact needsKey path={`${A}/income/record`} submit={t('recIncome')} effect={t('incomeEffect', { fund: '{fund}', amount: '{amount}', into: '{into}', date: '{date}' })} fields={[
          { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
          { name: 'category', label: t('category'), type: 'select', required: true, options: catOpts },
          { name: 'amount', label: t('amount'), type: 'number', required: true },
          { name: 'into', label: t('receivedInto'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' },
          { name: 'fund', label: t('fund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'payerKind', label: t('payer'), type: 'select', required: true, options: [{ value: 'resident', label: t('py_resident') }, { value: 'outside', label: t('py_outside') }, { value: 'bank', label: t('py_bank') }] },
          { name: 'flatId', label: t('payerFlat'), type: 'select', options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
          { name: 'payerName', label: t('payerName') },
          { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
          { name: 'description', label: t('description'), required: true },
          { name: 'reference', label: t('reference') },
        ]} /></Drawer>
        <Drawer quiet label={t('recTransfer')}><OpForm compact needsKey path={`${A}/money/transfer`} submit={t('recTransfer')} effect={t('transferMoneyEffect', { amount: '{amount}', from: '{fromAccount} · {fromFund}', to: '{toAccount} · {toFund}' })} fields={[
          { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
          { name: 'amount', label: t('amount'), type: 'number', required: true },
          { name: 'fromAccount', label: t('fromAccount'), type: 'select', required: true, options: accountOptions(t) },
          { name: 'fromFund', label: t('fromFund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'toAccount', label: t('toAccount'), type: 'select', required: true, options: accountOptions(t) },
          { name: 'toFund', label: t('toFund'), type: 'select', required: true, options: fundOpts, initial: 'OPERATING' },
          { name: 'description', label: t('description'), required: true },
        ]} /></Drawer>
      </div>
      <nav className={s.toolbar} aria-label={t('showType')}>{[['', t('all')], ['income', t('k_income')], ['transfer', t('k_transfer')]].map(([k, l]) => <Link key={k} href={`${BASE}?tab=entries${k ? `&kind=${k}` : ''}`} aria-current={kind === k ? 'page' : undefined} className={kind === k ? s.btn : s.btnQuiet}>{l}</Link>)}</nav>
      {rows === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('tabEntries')} rows={rows} rowKey={(x) => String(x.entry_id)} empty={<EmptyState title={t('noEntries')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => String(x.entry_date) },
        { key: 'k', label: t('colKindOf'), render: (x) => <>{kindText(x.kind)}{x.category_code ? <div className={s.sub}>{incomeCategoryName(String(x.category_code), String(x.category_name ?? ''), lang)}</div> : null}</> },
        { key: 'w', label: t('description'), render: (x) => <>{String(x.description ?? '')}{x.flat_no || x.payer_name ? <div className={s.sub}>{[x.flat_no, x.payer_name].filter(Boolean).join(' · ')}</div> : null}{x.method ? <div className={s.sub}>{methodText(t, x.method)}{x.reference ? ` · ${String(x.reference)}` : ''}</div> : null}</> },
        { key: 'i', label: t('colFundAcct'), render: (x) => x.kind === 'transfer' ? `${accountText(t, x.account)} · ${fundName(String(x.fund_code), String(x.fund_name ?? ''), lang)} → ${accountText(t, x.to_account)} · ${fundName(String(x.to_fund_code), String(x.to_fund_name ?? ''), lang)}` : `${accountText(t, x.account)} · ${fundName(String(x.fund_code), String(x.fund_name ?? ''), lang)}` },
        { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('status'), render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        { key: 'x', label: t('actions'), render: (x) => <div className={s.actions}>
          {(x.status === 'waiting' || x.status === 'pending') && !x.mine ? <Drawer quiet label={t('approveOrReject')} title={`${kindText(x.kind)} · ${money(x.amount)}`}>
            <OpForm compact path={`${A}/money/decide`} submit={t('approve')} fixed={{ entryId: x.entry_id, approve: true }} effect={t('decideEntryEffect')} fields={[{ name: 'note', label: t('note') }]} />
            <OpForm compact path={`${A}/money/decide`} submit={t('reject')} fixed={{ entryId: x.entry_id, approve: false }} effect={t('decideEntryEffect')} fields={[{ name: 'note', label: t('note') }]} /></Drawer> : null}
          {x.status === 'posted' ? <Drawer quiet label={t('reverse')} title={`${t('reverse')} · ${kindText(x.kind)} · ${money(x.amount)}`}>
            <OpForm compact path={`${A}/money/reverse`} submit={t('reverse')} fixed={{ entryId: x.entry_id }} effect={t('reverseEntryEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }, { name: 'date', label: t('date'), type: 'date', initial: today }]} /></Drawer> : null}
        </div> },
      ]} />}
      <Pager base={BASE} params={{ tab, kind }} page={page} more={r.ok && r.value.more} t={t} /></>
  } else if (tab === 'funds') {
    body = <>
      <div className={s.toolbar}><Drawer label={t('addEventFund')}><OpForm compact path={`${A}/fund/add-event`} submit={t('addEventFund')} fields={[{ name: 'name', label: t('fundName'), required: true }]} /></Drawer></div>
      {funds === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('tabFunds')} rows={funds} rowKey={(x) => String(x.code)} columns={[
        { key: 'n', label: t('name'), render: (x) => fundName(String(x.code), String(x.name), lang) },
        { key: 'b', label: t('inBank'), numeric: true, render: (x) => <Money value={x.in_bank} /> },
        { key: 'c', label: t('inCash'), numeric: true, render: (x) => <Money value={x.in_cash} /> },
      ]} />}</>
  } else {
    body = <>
      <div className={s.toolbar}><Drawer label={t('addCategory')}><OpForm compact path={`${A}/income/add-category`} submit={t('addCategory')} fields={[{ name: 'name', label: t('name'), required: true }, { name: 'code', label: t('code'), required: true }]} /></Drawer></div>
      {cats === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('tabCategories')} rows={cats} rowKey={(x) => String(x.category_id)} columns={[
        { key: 'n', label: t('name'), render: (x) => incomeCategoryName(String(x.code), String(x.name), lang) },
        { key: 'st', label: t('colStandard'), render: (x) => (x.standard ? c('yes') : c('no')) },
        { key: 'a', label: t('colActive'), render: (x) => <StatusBadge tone={x.active ? 'ok' : 'neutral'}>{x.active ? c('yes') : c('no')}</StatusBadge> },
        { key: 'x', label: t('actions'), render: (x) => <OpForm compact path={`${A}/income/set-category-active`} submit={x.active ? t('stop') : t('start')} fixed={{ categoryId: x.category_id, active: !x.active }} fields={[]} /> },
      ]} />}</>
  }

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={t('inTitle')} sub={t('inLead')} />
      <Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} />
      {body}
    </div>
  )
}

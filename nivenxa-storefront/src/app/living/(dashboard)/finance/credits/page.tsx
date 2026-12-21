import { DataTable, EmptyState, ErrorState, Money, Notice, PageHeader, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { Tabs, monthParam } from '../shared'
import TransferAdvance from './TransferAdvance'
import { moneyCtx, num, statusText, statusTone, accountOptions, type Row, type TM } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Advances (money a resident paid ahead) and money owed to residents (for example an expense they paid), kept apart. For each flat the database's credit breakdown
// (biz_v_credit_breakdown, package 7h) separates what was received, transferred, set against bills automatically at publication, settled by a manager, refunded and what remains.
// Where that view is not installed the page shows the remaining balance only and says so. Advance transfers show both flats' balances before and after, from the database's preview.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/credits'

function Breakdown({ rows, head, t }: { rows: Row[]; head: 'advance' | 'reimbursement'; t: TM }) {
  return <DataTable<Row> caption={head === 'advance' ? t('tabAdvances') : t('tabOwedTo')} rows={rows} rowKey={(x) => String(x.flat_id)} empty={<EmptyState title={head === 'advance' ? t('noAdvances') : t('noOwed')} />} columns={[
    { key: 'f', label: t('flat'), render: (x) => String(x.flat_no) },
    { key: 'r', label: t('colPaidIn'), numeric: true, render: (x) => <Money value={x.received} /> },
    ...(head === 'advance' ? [{ key: 'i', label: t('colIn'), numeric: true, render: (x: Row) => <Money value={x.transferred_in} /> }, { key: 'o', label: t('colOut'), numeric: true, render: (x: Row) => <Money value={x.transferred_out} /> }] : []),
    { key: 'a', label: t('colAuto'), numeric: true, render: (x) => <Money value={x.automatic} /> },
    { key: 'h', label: t('colByHand'), numeric: true, render: (x) => <Money value={x.settled_by_hand} /> },
    { key: 'p', label: head === 'advance' ? t('colRefunded') : t('colPaidOut'), numeric: true, render: (x) => <Money value={x.refunded} /> },
    { key: 'v', label: t('colReversals'), numeric: true, render: (x) => <Money value={x.reversals} /> },
    { key: 'l', label: t('colRemaining'), numeric: true, render: (x) => <strong><Money value={x.remaining} /></strong> },
  ]} />
}

export default async function CreditsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { apartment, isManager, lang, t, get, flats, A, money, today } = await moneyCtx()
  const tabs = [{ id: 'advances', label: t('tabAdvances') }, { id: 'owed', label: t('tabOwedTo') }, { id: 'transfers', label: t('tabTransfers') }]
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month, today)
  const flatOpts = flats.map((f) => ({ value: f.id, label: f.flat_no }))
  const breakdown = tab === 'transfers' ? null : await get('creditBreakdown')
  const has = (x: Row) => num(x.received) + num(x.transferred_in) + num(x.remaining) + num(x.automatic) + num(x.settled_by_hand) + num(x.refunded) !== 0

  let body: React.ReactNode = null
  if (tab === 'advances') {
    let table: React.ReactNode
    if (breakdown) table = <Breakdown rows={breakdown.filter((x) => x.head === 'advance' && has(x))} head="advance" t={t} />
    else {
      const adv = await get('advances')
      table = adv === null ? <ErrorState title={t('notAvailable')} /> : <><Notice tone="neutral">{t('breakdownOld')}</Notice>
        <DataTable<Row> caption={t('tabAdvances')} rows={adv.filter((x) => num(x.advance_balance) !== 0)} rowKey={(x) => String(x.flat_id)} empty={<EmptyState title={t('noAdvances')} />} columns={[
          { key: 'f', label: t('flat'), render: (x) => flats.find((f) => f.id === x.flat_id)?.flat_no ?? '' },
          { key: 'l', label: t('colRemaining'), numeric: true, render: (x) => <strong><Money value={x.advance_balance} /></strong> }]} /></>
    }
    body = <>
      {isManager ? <div className={s.toolbar}>
        <Drawer label={t('applyAdv')}><OpForm compact needsKey path={`${A}/advance/apply`} submit={t('applyAdv')} fixed={{ date: today }} effect={t('applyAdvEffect', { flat: '{flatId}', amount: '{amount}' })}
          fields={[{ name: 'flatId', label: t('flat'), type: 'select', required: true, options: flatOpts }, { name: 'amount', label: t('amount'), type: 'number', required: true }]} /></Drawer>
        <Drawer quiet label={t('refundAdv')}><OpForm compact needsKey path={`${A}/advance/refund`} submit={t('refundAdv')} effect={t('refundAdvEffect', { flat: '{flatId}', amount: '{amount}' })}
          fields={[{ name: 'flatId', label: t('flat'), type: 'select', required: true, options: flatOpts }, { name: 'amount', label: t('amount'), type: 'number', required: true }, { name: 'from', label: t('refundFrom'), type: 'select', required: true, options: accountOptions(t) }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today }]} /></Drawer>
      </div> : null}
      {table}</>
  } else if (tab === 'owed') {
    const [reimb, adj] = await Promise.all([get('reimbursements'), get('billAdjustments')])
    const autoBy = (id: unknown) => (adj ?? []).filter((a) => a.expense_id === id && a.source === 'reimbursement').reduce((sum, a) => sum + num(a.amount), 0)
    const open = (reimb ?? []).filter((x) => num(x.amount) > 0)
    body = <>
      {breakdown ? <Breakdown rows={breakdown.filter((x) => x.head === 'reimbursement' && has(x))} head="reimbursement" t={t} /> : <Notice tone="neutral">{t('breakdownOld')}</Notice>}
      <h2 className={s.sectionTitle}>{t('byExpense')}</h2>
      {reimb === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('byExpense')} rows={open} rowKey={(x) => String(x.expense_id)} empty={<EmptyState title={t('noOwed')} />} columns={[
        { key: 'e', label: t('expense'), render: (x) => <>{String(x.description)}<div className={s.sub}>{String(x.recognition_date ?? '')}</div></> },
        { key: 'f', label: t('flat'), render: (x) => flats.find((f) => f.id === x.flat_id)?.flat_no ?? '' },
        { key: 'o', label: t('colOriginal'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('colSettledAll'), numeric: true, render: (x) => <><Money value={x.reimbursed} />{autoBy(x.expense_id) > 0 ? <div className={s.sub}>{t('ofWhichAuto')} {money(autoBy(x.expense_id))}</div> : null}</> },
        { key: 'l', label: t('colRemaining'), numeric: true, render: (x) => <strong><Money value={x.outstanding} /></strong> },
        ...(isManager ? [{ key: 'x', label: t('actions'), render: (x: Row) => num(x.outstanding) > 0 ? <div className={s.actions}>
          <Drawer quiet label={t('settleReimb')} title={`${t('settleReimb')} · ${String(x.description)}`}><p>{t('colRemaining')}: <strong><Money value={x.outstanding} /></strong></p>
            <OpForm compact needsKey path={`${A}/reimbursement/apply-to-bill`} submit={t('settleReimb')} fixed={{ expenseId: x.expense_id, date: today }} effect={t('settleReimbEffect', { amount: '{amount}' })} fields={[{ name: 'amount', label: t('amount'), type: 'number', required: true }]} /></Drawer>
          <Drawer quiet label={t('setMode')} title={`${t('setMode')} · ${String(x.description)}`}>
            <OpForm compact path={`${A}/adjustment/reimbursement-mode`} submit={t('setMode')} fixed={{ expenseId: x.expense_id }} effect={t('setModeEffect')} fields={[{ name: 'mode', label: t('howSettle'), type: 'select', required: true, options: [{ value: 'direct_payment', label: t('modeDirect') }, { value: 'bill_adjustment', label: t('modeBill') }] }, { name: 'reason', label: t('reason'), required: true }]} />
            <p className={s.sub}>{t('payDirectHint')}</p></Drawer>
        </div> : null }] : []),
      ]} />}</>
  } else {
    const tr = await get('advanceTransfers')
    body = <>
      {isManager ? <div className={s.toolbar}><Drawer label={t('newTransfer')}><TransferAdvance apartmentId={apartment.id} flats={flats} today={today} /></Drawer></div> : <p className={s.sub}>{t('trLead')}</p>}
      {tr === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('tabTransfers')} rows={tr} rowKey={(x) => String(x.transfer_id)} empty={<EmptyState title={t('noTransfers')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => String(x.transfer_date) },
        { key: 'ft', label: t('colFromTo'), render: (x) => `${String(x.from_flat_no)} → ${String(x.to_flat_no)}` },
        { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 'r', label: t('reason'), render: (x) => <>{String(x.reason ?? '')}{x.consent ? <div className={s.sub}>{t('consent')}: {t(`cs_${String(x.consent) as 'written'}`)}{x.consent_reference ? ` · ${String(x.consent_reference)}` : ''}</div> : null}</> },
        { key: 's', label: t('status'), render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        ...(isManager ? [{ key: 'x', label: t('actions'), render: (x: Row) => <div className={s.actions}>
          {x.i_can_decide ? <Drawer quiet label={t('approveOrReject')} title={`${String(x.from_flat_no)} → ${String(x.to_flat_no)} · ${money(x.amount)}`}>
            <OpForm compact path={`${A}/advance/transfer-decide`} submit={t('approve')} fixed={{ transferId: x.transfer_id, approve: true }} effect={t('decideTransferEffect')} fields={[{ name: 'note', label: t('note') }]} />
            <OpForm compact path={`${A}/advance/transfer-decide`} submit={t('reject')} fixed={{ transferId: x.transfer_id, approve: false }} effect={t('decideTransferEffect')} fields={[{ name: 'note', label: t('note') }]} />
          </Drawer> : null}
          {x.status === 'posted' ? <Drawer quiet label={t('reverse')} title={`${t('reverse')} · ${String(x.from_flat_no)} → ${String(x.to_flat_no)}`}>
            <OpForm compact path={`${A}/advance/transfer-reverse`} submit={t('reverse')} fixed={{ transferId: x.transfer_id, date: today }} effect={t('reverseTransferEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }]} />
          </Drawer> : null}
        </div> }] : []),
      ]} />}</>
  }

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'credits')} sub={t('crLead')} />
      <Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} />
      {body}
    </div>
  )
}

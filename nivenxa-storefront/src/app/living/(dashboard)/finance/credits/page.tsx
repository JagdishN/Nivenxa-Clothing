import { ErrorState, Money, Notice, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table, { type Column } from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import { dayText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import Decide from '../_money/Decide'
import { Tabs, monthParam } from '../shared'
import TransferAdvance from './TransferAdvance'
import { Figure, Figures } from '../reports/Figure'
import { moneyCtx, num, statusText, statusTone, accountOptions, type Row, type TM } from '../_money/kit'
import { Amount, FlatName, RowLinks, Two, payStyles as p } from '../_money/look'
import { navTitle } from '@/app/living/_ui/nav'

// Advances (money a resident paid ahead) and money owed to residents (for example an expense they paid), kept apart. For each flat the database's credit breakdown
// (biz_v_credit_breakdown, package 7h) separates what was received, transferred, set against bills automatically at publication, settled by a manager, refunded and what remains.
// Where that view is not installed the page shows the remaining balance only and says so. Advance transfers show both flats' balances before and after, from the database's preview.
// Look (Prompt P, owner designs "Payments · Advances" and "Owed to residents, settle panel"): the views as a small switch, Use an advance for bills as the primary button (Refund and
// Transfer behind its arrow), three figure cards, tables with only the columns that hold a figure (zeros as grey dashes) and the row actions as links opening side panels.
// The figure cards add up the rows shown below them; the forms send the same values as before.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/credits'
const BREAKDOWN_COLS = ['received', 'transferred_in', 'transferred_out', 'automatic', 'settled_by_hand', 'refunded', 'reversals'] as const

function Breakdown({ rows, head, t, action }: { rows: Row[]; head: 'advance' | 'reimbursement'; t: TM; action?: (x: Row) => React.ReactNode }) {
  const label: Record<(typeof BREAKDOWN_COLS)[number], string> = { received: t('colPaidIn'), transferred_in: t('colIn'), transferred_out: t('colOut'), automatic: t('colAuto'), settled_by_hand: t('colByHand'), refunded: head === 'advance' ? t('colRefunded') : t('colPaidOut'), reversals: t('colReversals') }
  // a column is shown when any row has a figure in it (received always); no column with a figure is ever left out
  const shown = BREAKDOWN_COLS.filter((k) => (head === 'advance' || (k !== 'transferred_in' && k !== 'transferred_out')) && (k === 'received' || rows.some((x) => num(x[k]) !== 0)))
  return <Table<Row> plain caption={head === 'advance' ? t('tabAdvances') : t('tabOwedTo')} rows={rows} rowKey={(x) => String(x.flat_id)} empty={<Empty icon="wallet" text={head === 'advance' ? t('noAdvances') : t('noOwed')} />} columns={[
    { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={x.flat_no} /> },
    ...shown.map((k): Column<Row> => ({ key: k, label: label[k], numeric: true, render: (x) => <Amount value={x[k]} /> })),
    { key: 'l', label: t('colRemaining'), numeric: true, part: 'amount', render: (x) => <Amount value={x.remaining} tone={head === 'advance' ? 'advance' : 'due'} strong /> },
    ...(action ? [{ key: 'x', label: t('actions'), render: action }] : []),
  ]} />
}

export default async function CreditsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { apartment, isManager, lang, t, get, flats, A, money, today } = await moneyCtx()
  const tabs = [{ id: 'advances', label: t('tabAdvances') }, { id: 'owed', label: t('tabOwedTo') }, { id: 'transfers', label: t('tabTransfers') }]
  const tab = tabs.some((x) => x.id === sp.tab) ? String(sp.tab) : tabs[0].id
  const month = monthParam(sp.month, today)
  const flatOpts = flats.map((f) => ({ value: f.id, label: f.flat_no }))
  const flatNo = (id: unknown) => flats.find((f) => f.id === id)?.flat_no ?? ''
  const day = (v: unknown) => dayText(v, lang)
  const [breakdown, reimb, tr] = await Promise.all([get('creditBreakdown'), get('reimbursements'), get('advanceTransfers')])
  const has = (x: Row) => num(x.received) + num(x.transferred_in) + num(x.remaining) + num(x.automatic) + num(x.settled_by_hand) + num(x.refunded) !== 0
  const adv = breakdown ? null : await get('advances')
  // the figures: the remaining advances and the remaining amounts owed shown below, and the advances moved between flats this month
  const advRows = breakdown ? breakdown.filter((x) => x.head === 'advance' && has(x)) : (adv ?? []).filter((x) => num(x.advance_balance) !== 0)
  const advHeld = breakdown ? advRows.reduce((a, x) => a + num(x.remaining), 0) : advRows.reduce((a, x) => a + num(x.advance_balance), 0)
  const advFlats = advRows.filter((x) => num(breakdown ? x.remaining : x.advance_balance) > 0).length
  const open = (reimb ?? []).filter((x) => num(x.amount) > 0), owing = open.filter((x) => num(x.outstanding) > 0)
  const owed = owing.reduce((a, x) => a + num(x.outstanding), 0)
  const monthStart = `${today.slice(0, 8)}01`, moved = (tr ?? []).filter((x) => x.status === 'posted' && String(x.transfer_date ?? '') >= monthStart).reduce((a, x) => a + num(x.amount), 0)

  // the forms, the same as before: Use an advance for bills (any flat, or the flat of a row), Refund an advance, Transfer an advance
  const applyForm = (flat?: Row) => <OpForm closeAfter needsKey path={`${A}/advance/apply`} submit={t('applyAdv')} fixed={{ date: today, ...(flat ? { flatId: flat.flat_id } : {}) }}
    effect={t('applyAdvEffect', { flat: flat ? String(flat.flat_no ?? flatNo(flat.flat_id)) : '{flatId}', amount: '{amount}' })}
    fields={[...(flat ? [] : [{ name: 'flatId', label: t('flat'), type: 'select' as const, required: true, options: flatOpts }]), { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' }]} />
  const actions = isManager ? <SplitButton actions={[
    { id: 'apply', label: t('applyAdvShort'), title: t('applyAdv'), icon: 'wallet', content: applyForm() },
    { id: 'refund', label: t('refundAdv'), content: <OpForm closeAfter needsKey path={`${A}/advance/refund`} submit={t('refundAdv')} effect={t('refundAdvEffect', { flat: '{flatId}', amount: '{amount}' })}
      fields={[{ name: 'flatId', label: t('flat'), type: 'select', required: true, options: flatOpts }, { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' }, { name: 'from', label: t('refundFrom'), type: 'select', required: true, options: accountOptions(t) }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today }]} /> },
    { id: 'transfer', label: t('newTransfer'), content: <TransferAdvance apartmentId={apartment.id} flats={flats} today={today} /> },
  ]} /> : null

  let body: React.ReactNode = null
  if (tab === 'advances') {
    const useLink = isManager ? (x: Row) => num(breakdown ? x.remaining : x.advance_balance) > 0 ? <SidePanel kind="text" label={t('useForBills')} name={`${t('useForBills')}: ${t('flat')} ${String(x.flat_no ?? flatNo(x.flat_id))}`} title={t('applyAdv')} sub={`${t('flat')} ${String(x.flat_no ?? flatNo(x.flat_id))} · ${money(breakdown ? x.remaining : x.advance_balance)}`}>{applyForm(x)}</SidePanel> : null : undefined
    body = <Card title={t('advCard')} icon={['money', 'wallet']} line={t('advCardLine')}>
      {breakdown ? <Breakdown rows={advRows} head="advance" t={t} action={useLink} /> : adv === null ? <ErrorState title={t('notAvailable')} /> : <><Notice tone="neutral">{t('breakdownOld')}</Notice>
        <Table<Row> plain caption={t('tabAdvances')} rows={advRows} rowKey={(x) => String(x.flat_id)} empty={<Empty icon="wallet" text={t('noAdvances')} />} columns={[
          { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={flatNo(x.flat_id)} /> },
          { key: 'l', label: t('colRemaining'), numeric: true, part: 'amount', render: (x) => <Amount value={x.advance_balance} tone="advance" strong /> },
          ...(useLink ? [{ key: 'x', label: t('actions'), render: useLink }] : [])]} /></>}
    </Card>
  } else if (tab === 'owed') {
    const adj = await get('billAdjustments')
    const autoBy = (id: unknown) => (adj ?? []).filter((a) => a.expense_id === id && a.source === 'reimbursement').reduce((sum, a) => sum + num(a.amount), 0)
    body = <>
      <Card title={t('tabOwedTo')} icon={['attention', 'alert']} line={t('owedCardLine')}>
        {reimb === null ? <ErrorState title={t('notAvailable')} /> : <Table<Row> plain caption={t('byExpense')} rows={open} rowKey={(x) => String(x.expense_id)} empty={<Empty icon="wallet" text={t('noOwed')} />} columns={[
          { key: 'e', label: t('expense'), part: 'name', render: (x) => <Two top={<strong>{String(x.description)}</strong>} sub={x.recognition_date ? day(x.recognition_date) : undefined} /> },
          { key: 'f', label: t('flat'), render: (x) => `${t('flat')} ${flatNo(x.flat_id)}` },
          { key: 'o', label: t('colOriginal'), numeric: true, render: (x) => <Money value={x.amount} /> },
          { key: 's', label: t('colSettledAll'), numeric: true, render: (x) => <Two top={<Amount value={x.reimbursed} />} sub={autoBy(x.expense_id) > 0 ? `${t('ofWhichAuto')} ${money(autoBy(x.expense_id))}` : undefined} /> },
          { key: 'l', label: t('colRemaining'), numeric: true, part: 'amount', render: (x) => <Amount value={x.outstanding} tone="due" strong /> },
          ...(isManager ? [{ key: 'x', label: t('actions'), render: (x: Row) => { if (num(x.outstanding) <= 0) return null; const sub = t('remainingSub', { what: String(x.description), flat: flatNo(x.flat_id), amount: money(x.outstanding) }); return <RowLinks>
            <SidePanel kind="text" label={t('setAgainst')} name={`${t('setAgainst')}: ${String(x.description)}`} title={t('settleReimb')} sub={sub}>
              <OpForm closeAfter needsKey path={`${A}/reimbursement/apply-to-bill`} submit={t('settleReimb')} fixed={{ expenseId: x.expense_id, date: today }} effect={t('settleReimbEffect', { amount: '{amount}' })} fields={[{ name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' }]} /></SidePanel>
            <SidePanel kind="text" label={t('settleOther')} name={`${t('settleOther')}: ${String(x.description)}`} title={t('settleOther')} sub={sub}>
              <p className={p.lead}>{t('payDirectHint')}</p>
              <OpForm closeAfter path={`${A}/adjustment/reimbursement-mode`} submit={t('setMode')} fixed={{ expenseId: x.expense_id }} effect={t('setModeEffect')} fields={[{ name: 'mode', label: t('howSettle'), type: 'select', required: true, options: [{ value: 'direct_payment', label: t('modeDirect') }, { value: 'bill_adjustment', label: t('modeBill') }] }, { name: 'reason', label: t('reason'), required: true }]} /></SidePanel>
          </RowLinks> } }] : []),
        ]} />}
      </Card>
      <Card title={t('owedByFlat')} icon={['other', 'users']}>
        {breakdown ? <Breakdown rows={breakdown.filter((x) => x.head === 'reimbursement' && has(x))} head="reimbursement" t={t} /> : <Notice tone="neutral">{t('breakdownOld')}</Notice>}
      </Card></>
  } else {
    body = <Card title={t('tabTransfers')} icon={['money', 'history']} line={isManager ? undefined : t('trLead')}>
      {tr === null ? <ErrorState title={t('notAvailable')} /> : <Table<Row> plain caption={t('tabTransfers')} rows={tr} rowKey={(x) => String(x.transfer_id)} empty={<Empty icon="history" text={t('noTransfers')} />} columns={[
        { key: 'd', label: t('date'), render: (x) => day(x.transfer_date) },
        { key: 'ft', label: t('colFromTo'), part: 'name', render: (x) => <strong className={p.flat}>{t('flat')} {String(x.from_flat_no)} → {t('flat')} {String(x.to_flat_no)}</strong> },
        { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
        { key: 'r', label: t('reason'), render: (x) => <Two top={String(x.reason ?? '')} sub={x.consent ? `${t('consent')}: ${t(`cs_${String(x.consent) as 'written'}`)}${x.consent_reference ? ` · ${String(x.consent_reference)}` : ''}` : undefined} /> },
        { key: 's', label: t('status'), part: 'status', render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
        ...(isManager ? [{ key: 'x', label: t('actions'), render: (x: Row) => { const what = `${t('flat')} ${String(x.from_flat_no)} → ${t('flat')} ${String(x.to_flat_no)} · ${money(x.amount)}`; return <RowLinks>
          {x.i_can_decide ? <SidePanel kind="secondary" label={t('approveOrReject')} name={`${t('approveOrReject')}: ${what}`} title={t('approveOrReject')} sub={what}>
            <Decide path={`${A}/advance/transfer-decide`} fixed={{ transferId: x.transfer_id }} effect={t('decideTransferEffect')} labels={{ note: t('note'), approve: t('approve'), reject: t('reject') }} /></SidePanel> : null}
          {x.status === 'posted' ? <SidePanel kind="text" label={t('reverse')} name={`${t('reverse')}: ${what}`} title={t('reverse')} sub={what}>
            <OpForm closeAfter path={`${A}/advance/transfer-reverse`} submit={t('reverse')} fixed={{ transferId: x.transfer_id, date: today }} effect={t('reverseTransferEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }]} />
          </SidePanel> : null}
        </RowLinks> } }] : []),
      ]} />}
    </Card>
  }

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'credits')} helpInHead help={<p>{t('crLead')}</p>} />
      <ViewRow actions={actions}><Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} label={t('views')} /></ViewRow>
      <Figures three pairs label={t('figuresLabel')}>
        <Figure icon="wallet" tone="neutral" label={t('figAdvHeld')} value={advHeld} line={advFlats === 1 ? t('nFlats1') : t('nFlats', { n: advFlats })} />
        <Figure icon="alert" tone="due" label={t('tabOwedTo')} value={owed} line={owing.length === 0 ? t('nothingOwed') : owing.length === 1 ? t('nOwedExp1') : t('nOwedExp', { n: owing.length })} />
        <Figure icon="history" tone="neutral" label={t('figMoved')} value={moved} line={t('thisMonth')} />
      </Figures>
      {body}
    </Kit>
  )
}

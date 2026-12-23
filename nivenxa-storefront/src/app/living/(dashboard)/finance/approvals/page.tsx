import { ErrorState, Money, PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card, CardGrid } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import { dayText } from '@/app/living/_ui/dates'
import Decide from '../_money/Decide'
import { moneyCtx, statusText, statusTone, type Row, type TM } from '../_money/kit'
import Link from 'next/link'
import { LinkTile, LinkTiles, RowLinks, Two, payStyles as p } from '../_money/look'
import { MONEY } from '@/app/living/_ui/text/money'
import { navTitle } from '@/app/living/_ui/nav'

// Money actions waiting for a second person (biz_v_financial_requests, package 7d), plus counts of the other queues that wait for a second person, with links.
// The database decides who may decide (never the person who asked) and carries out the action exactly as requested when approved. Nothing here bypasses it.
// Look (Prompt P, owner design "Payments · Approvals"): Your decision opens one panel with Reject and Approve side by side; Waiting for you and Your requests waiting for someone else as two cards side by side, the decided ones below,
// and the other queues as four tiles that open the same pages the links opened.
export const dynamic = 'force-dynamic'
const opText = (t: TM, op: unknown) => { const k = `op_${String(op)}` as keyof typeof MONEY; return k in MONEY ? t(k) : t('op_other') }

export default async function ApprovalsPage() {
  const { isManager, lang, t, get, A, money, on } = await moneyCtx()
  const title = navTitle(lang, 'approvals')
  if (!isManager) return <Kit><PageTop title={title} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const [reqs, expenses, entries, transfers] = await Promise.all([get('financialRequests'), get('expenseManagement'), get('moneyEntries', { status: 'waiting' }), get('advanceTransfers', { status: 'waiting' })])
  const all = reqs ?? []
  const forMe = all.filter((x) => x.status === 'waiting' && x.i_can_decide), mine = all.filter((x) => x.status === 'waiting' && x.mine), done = all.filter((x) => x.status !== 'waiting').slice(0, 50)
  const reason = (x: Row) => x.details && typeof x.details === 'object' && (x.details as Record<string, unknown>).reason ? String((x.details as Record<string, unknown>).reason) : undefined
  // the item's own detail, where the app already has one (the expense's panel opens from its address; an advance refund and a payment reversal open the flat's account and payments).
  // A charge adjustment does not exist until it is approved, so it has none.
  const ID = /^[0-9a-f-]{36}$/i
  const detail = (x: Row): string | null => { const id = String(x.subject_id ?? ''); if (!ID.test(id)) return null
    if (x.operation === 'expense_payment_reversal' || x.operation === 'reimbursement_bill_adjustment') return `/living/finance/expenses?open=${id}`
    if (x.operation === 'advance_refund') return `/living/finance/ledger?flat=${id}`
    if (x.operation === 'payment_reversal') return `/living/finance/payments?flat=${id}`
    return null }
  const what = (x: Row) => { const href = detail(x); return href ? <Link className={p.link} href={href}>{opText(t, x.operation)}</Link> : opText(t, x.operation) }
  const view = (x: Row) => { const href = detail(x); return href ? <Link className={p.link} href={href} aria-label={`${t('view')}: ${opText(t, x.operation)} · ${money(x.amount)}`}>{t('view')}</Link> : null }
  const cols = (decide: boolean) => [
    { key: 'w', label: t('colWhat'), part: 'name' as const, render: (x: Row) => <Two top={what(x)} sub={reason(x)} /> },
    { key: 'a', label: t('amount'), numeric: true, part: 'amount' as const, render: (x: Row) => <Money value={x.amount} /> },
    { key: 'b', label: t('colAsked'), render: (x: Row) => <Two top={String(x.requested_by_name ?? '')} sub={dayText(on(x.requested_at), lang)} /> },
    { key: 's', label: t('status'), part: 'status' as const, render: (x: Row) => <Two top={<StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge>} sub={x.decided_by_name ? `${t('colDecidedBy')}: ${String(x.decided_by_name)}${x.decision_note ? ` · ${String(x.decision_note)}` : ''}` : undefined} /> },
    // Your decision: one panel with Reject and Approve side by side, sending what the two forms sent
    { key: 'x', label: t('actions'), render: (x: Row) => { const label = `${opText(t, x.operation)} · ${money(x.amount)}`; return <RowLinks>
      {view(x)}
      {decide ? <SidePanel kind="secondary" label={t('approveOrReject')} name={`${t('approveOrReject')}: ${label}`} title={t('approveOrReject')} sub={label}>
        <Decide path={`${A}/financial-request/decide`} fixed={{ requestId: x.request_id }} effect={t('decideReqEffect', { what: opText(t, x.operation), amount: money(x.amount) })} labels={{ note: t('note'), approve: t('approve'), reject: t('reject') }} /></SidePanel> : null}
    </RowLinks> } },
  ]
  const waitingExpenses = (expenses ?? []).filter((e) => e.status === 'submitted' || e.status === 'approved').length
  const waiting = (n: number) => (n === 0 ? t('noneWaiting') : n === 1 ? t('nWaiting1') : t('nWaiting', { n }))
  return (
    <Kit>
      <PageTop title={title} helpInHead help={<p>{t('apLead')}</p>} />
      {reqs === null ? <ErrorState title={t('notAvailable')} /> : <>
        {/* side by side while both lists are empty (the owner design); full width as soon as one has rows, so What, the amount and the actions fit on one line (owner, 23 Dec) */}
        {(() => { const cards = <>
          <Card title={t('waitingYou')} icon={['attention', 'bell']} line={t('apCardLine')}>
            {forMe.length === 0 ? <Empty icon="check" title={t('nothingWaiting')} text={t('notOwnRequests')} /> : <Table<Row> plain caption={t('waitingYou')} rows={forMe} rowKey={(x) => String(x.request_id)} columns={cols(true)} />}
          </Card>
          <Card title={t('waitingOthers')} icon={['approval', 'history']}>
            <Table<Row> plain caption={t('waitingOthers')} rows={mine} rowKey={(x) => String(x.request_id)} empty={<Empty icon="clock" text={t('noneOfYours')} />} columns={cols(false)} />
          </Card>
        </>; return forMe.length || mine.length ? cards : <CardGrid>{cards}</CardGrid> })()}
        {done.length ? <Card title={t('decided')} icon={['approval', 'checklist']}><Table<Row> plain caption={t('decided')} rows={done} rowKey={(x) => String(x.request_id)} columns={cols(false)} /></Card> : null}
      </>}
      <Card title={t('otherQueues')} icon={['other', 'more']}>
        <LinkTiles label={t('otherQueues')}>
          <LinkTile href="/living/finance/expenses" icon="wallet" title={t('tileExpenses')} line={waiting(waitingExpenses)} />
          <LinkTile href="/living/finance/income" icon="chart" title={t('tileEntries')} line={waiting((entries ?? []).length)} />
          <LinkTile href="/living/finance/credits?tab=transfers" icon="history" title={t('tileTransfers')} line={waiting((transfers ?? []).length)} />
          <LinkTile href="/living/finance/setup" icon="settings" title={t('tileChanges')} line={t('inConfig')} />
        </LinkTiles>
      </Card>
    </Kit>
  )
}

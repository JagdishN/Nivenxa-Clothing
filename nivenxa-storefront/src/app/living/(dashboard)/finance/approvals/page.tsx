import Link from 'next/link'
import { DataTable, EmptyState, ErrorState, Money, PageHeader, PermissionState, Section, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { moneyCtx, statusText, statusTone, type Row, type TM } from '../_money/kit'
import { MONEY } from '@/app/living/_ui/text/money'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Money actions waiting for a second person (biz_v_financial_requests, package 7d), plus counts of the other queues that wait for a second person, with links.
// The database decides who may decide (never the person who asked) and carries out the action exactly as requested when approved. Nothing here bypasses it.
export const dynamic = 'force-dynamic'
const opText = (t: TM, op: unknown) => { const k = `op_${String(op)}` as keyof typeof MONEY; return k in MONEY ? t(k) : t('op_other') }

export default async function ApprovalsPage() {
  const { isManager, lang, t, get, A, money, on } = await moneyCtx()
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'approvals')} /><PermissionState title={t('managersOnly')} hint="" /></div>
  const [reqs, expenses, entries, transfers] = await Promise.all([get('financialRequests'), get('expenseManagement'), get('moneyEntries', { status: 'waiting' }), get('advanceTransfers', { status: 'waiting' })])
  const all = reqs ?? []
  const forMe = all.filter((x) => x.status === 'waiting' && x.i_can_decide), mine = all.filter((x) => x.status === 'waiting' && x.mine), done = all.filter((x) => x.status !== 'waiting').slice(0, 50)
  const cols = (decide: boolean) => [
    { key: 'w', label: t('colWhat'), render: (x: Row) => <>{opText(t, x.operation)}{x.details && typeof x.details === 'object' && (x.details as Record<string, unknown>).reason ? <div className={s.sub}>{String((x.details as Record<string, unknown>).reason)}</div> : null}</> },
    { key: 'a', label: t('amount'), numeric: true, render: (x: Row) => <Money value={x.amount} /> },
    { key: 'b', label: t('colAsked'), render: (x: Row) => <>{String(x.requested_by_name ?? '')}<div className={s.sub}>{on(x.requested_at)}</div></> },
    { key: 's', label: t('status'), render: (x: Row) => <><StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge>{x.decided_by_name ? <div className={s.sub}>{t('colDecidedBy')}: {String(x.decided_by_name)}{x.decision_note ? ` · ${String(x.decision_note)}` : ''}</div> : null}</> },
    ...(decide ? [{ key: 'x', label: t('actions'), render: (x: Row) => <Drawer label={t('approveOrReject')} title={`${opText(t, x.operation)} · ${money(x.amount)}`}>
      <OpForm compact path={`${A}/financial-request/decide`} submit={t('approve')} fixed={{ requestId: x.request_id, approve: true }} effect={t('decideReqEffect', { what: opText(t, x.operation), amount: money(x.amount) })} fields={[{ name: 'note', label: t('note') }]} />
      <OpForm compact path={`${A}/financial-request/decide`} submit={t('reject')} fixed={{ requestId: x.request_id, approve: false }} effect={t('decideReqEffect', { what: opText(t, x.operation), amount: money(x.amount) })} fields={[{ name: 'note', label: t('note') }]} />
    </Drawer> }] : []),
  ]
  const waitingExpenses = (expenses ?? []).filter((e) => e.status === 'submitted' || e.status === 'approved').length
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'approvals')} sub={t('apLead')} />
      {reqs === null ? <ErrorState title={t('notAvailable')} /> : <>
        <Section title={t('waitingYou')}><DataTable<Row> caption={t('waitingYou')} rows={forMe} rowKey={(x) => String(x.request_id)} empty={<EmptyState title={t('nothingWaiting')} />} columns={cols(true)} /></Section>
        {mine.length ? <Section title={t('waitingOthers')}><DataTable<Row> caption={t('waitingOthers')} rows={mine} rowKey={(x) => String(x.request_id)} columns={cols(false)} /></Section> : null}
        {done.length ? <Section title={t('decided')}><DataTable<Row> caption={t('decided')} rows={done} rowKey={(x) => String(x.request_id)} columns={cols(false)} /></Section> : null}
      </>}
      <Section title={t('otherQueues')}>
        <ul className={s.plainList}>
          <li><Link href="/living/finance/expenses">{t('qExpenses', { n: waitingExpenses })}</Link></li>
          <li><Link href="/living/finance/income">{t('qEntries', { n: (entries ?? []).length })}</Link></li>
          <li><Link href="/living/finance/credits?tab=transfers">{t('qTransfers', { n: (transfers ?? []).length })}</Link></li>
          <li><Link href="/living/finance/setup">{t('qChanges')}</Link></li>
        </ul>
      </Section>
    </div>
  )
}

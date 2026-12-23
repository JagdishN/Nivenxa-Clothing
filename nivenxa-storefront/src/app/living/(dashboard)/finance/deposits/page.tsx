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
import { Figure, Figures } from '../reports/Figure'
import { Amount, RowLinks, Two, payStyles as p } from '../_money/look'
import { moneyCtx, num, statusText, statusTone, accountOptions, accountText, methodOptions, methodText, type Row } from '../_money/kit'
import { navTitle } from '@/app/living/_ui/nav'

// Refundable deposits: money held for someone is a liability, not income. Only a deduction (keeping part of a deposit, with a reason) is recognised as income.
// The totals are the sums of the database's own per-deposit figures (biz_v_deposits); every action is one database operation.
// Look (Prompt P, owner design "Payments · Refundable deposits"): three figure cards, Collect a deposit as the primary button, Add a purpose in the card's header, the status as a
// label, Refund and "2 entries" as row links opening side panels; Keep part of it is in the entries panel of a deposit that still holds money. The forms send the same values.
export const dynamic = 'force-dynamic'

export default async function DepositsPage() {
  const { isManager, lang, t, get, flats, A, money, today } = await moneyCtx()
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'deposits')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const [deposits, entries, purposes] = await Promise.all([get('deposits'), get('depositEntries'), get('depositPurposes')])
  const sum = (k: string) => (deposits ?? []).reduce((a, x) => a + num(x[k]), 0)
  const purposeOpts = (purposes ?? []).filter((p) => p.active !== false).map((p) => ({ value: String(p.code), label: String(p.name) }))
  const entryKind = (k: unknown) => (['receive', 'collect', 'deposit_received'].includes(String(k)) ? t('de_receive') : ['refund', 'deposit_refund'].includes(String(k)) ? t('de_refund') : ['deduct', 'deposit_deduction'].includes(String(k)) ? t('de_deduct') : String(k ?? ''))

  const day = (v: unknown) => dayText(v, lang)
  const collect = <SplitButton actions={[{ id: 'collect', label: t('collect'), icon: 'plus', content: <OpForm closeAfter needsKey path={`${A}/deposit/collect`} submit={t('collect')} effect={t('collectEffect', { amount: '{amount}', into: '{into}', payer: '{payerName}' })} fields={[
    { name: 'purpose', label: t('purpose'), type: 'select', required: true, options: purposeOpts },
    { name: 'payerName', label: t('payerName'), required: true },
    { name: 'flatId', label: t('payerFlat'), type: 'select', options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
    { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' },
    { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
    { name: 'into', label: t('receivedInto'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' },
    { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
    { name: 'description', label: t('description'), required: true },
    { name: 'reference', label: t('reference') },
  ]} /> }]} />
  const addPurpose = <SidePanel kind="secondary" icon="plus" label={t('addPurpose')}><OpForm closeAfter path={`${A}/deposit/add-purpose`} submit={t('addPurpose')} fields={[{ name: 'name', label: t('name'), required: true }, { name: 'code', label: t('code'), required: true }]} /></SidePanel>
  const tone = (st: unknown) => (st === 'held' ? 'ok' as const : st === 'not_collected' ? 'neutral' as const : statusTone(st))

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'deposits')} helpInHead help={<p>{t('dpLead')}</p>} />
      <ViewRow actions={collect}><p className={p.lead} style={{ margin: 0 }}>{t('dpRowLine')}</p></ViewRow>
      {deposits === null ? <ErrorState title={t('notAvailable')} /> : <>
        <Figures three pairs label={t('figuresLabel')}>
          <Figure icon="bank" tone="held" label={t('heldNow')} value={sum('held')} line={t('heldNowLine')} />
          <Figure icon="chart" tone="neutral" label={t('keptAsIncome')} value={sum('deducted')} line={t('keptLine')} />
          <Figure icon="history" tone="neutral" label={t('refundedTotal')} value={sum('refunded')} />
        </Figures>
        <Card title={t('dpCard')} icon={['money', 'bank']} line={t('dpCardLine')} actions={addPurpose}>
          <Table<Row> plain caption={t('dpTitle')} rows={deposits} rowKey={(x) => String(x.deposit_id)} empty={<Empty icon="bank" text={t('noDeposits')} />} columns={[
            { key: 'p', label: t('purpose'), part: 'name', render: (x) => <Two top={<strong>{String(x.purpose_name ?? '')}</strong>} sub={x.description ? String(x.description) : undefined} /> },
            { key: 'w', label: t('payer'), render: (x) => <Two top={<strong>{String(x.payer_name ?? '')}</strong>} sub={x.flat_no ? `${t('flat')} ${String(x.flat_no)}` : undefined} /> },
            { key: 'r', label: t('colReceived'), numeric: true, render: (x) => <Amount value={x.received} /> },
            { key: 'f', label: t('colRefunded'), numeric: true, render: (x) => <Amount value={x.refunded} /> },
            { key: 'k', label: t('colDeducted'), numeric: true, render: (x) => <Amount value={x.deducted} /> },
            { key: 'h', label: t('colHeld'), numeric: true, part: 'amount', render: (x) => num(x.held) === 0 ? <strong><Money value={x.held} /></strong> : <Amount value={x.held} tone="have" strong /> },
            { key: 's', label: t('status'), part: 'status', render: (x) => <StatusBadge tone={tone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
            { key: 'x', label: t('actions'), render: (x) => { const own = (entries ?? []).filter((e) => e.deposit_id === x.deposit_id), who = `${String(x.payer_name ?? '')} · ${t('colHeld')} ${money(x.held)}`; return <RowLinks>
              {num(x.held) > 0 ? <SidePanel kind="text" label={t('refund')} name={`${t('refund')}: ${who}`} title={t('refund')} sub={who}>
                <OpForm closeAfter needsKey path={`${A}/deposit/refund`} submit={t('refund')} fixed={{ depositId: x.deposit_id }} effect={t('refundEffect', { amount: '{amount}' })} fields={[
                  { name: 'amount', label: t('amount'), type: 'number', required: true, initial: String(num(x.held)), prefix: '₹' }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
                  { name: 'from', label: t('refundFrom'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' }, { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
                  { name: 'note', label: t('note'), required: true }, { name: 'reference', label: t('reference') }]} /></SidePanel> : null}
              {own.length || num(x.held) > 0 ? <SidePanel kind="text" label={own.length === 0 ? t('deduct') : own.length === 1 ? t('nEntries1') : t('nEntries', { n: own.length })} name={`${t('entries')}: ${who}`} title={t('entries')} sub={who}>
                {own.length ? <ul className={p.lines}>{own.map((e) => <li key={String(e.entry_id)}>{day(e.entry_date)} · {entryKind(e.kind)} <Money value={e.amount} />{e.account ? ` · ${accountText(t, e.account)}` : ''}{e.method ? ` · ${methodText(t, e.method)}` : ''}{e.receipt_no ? ` · ${t('receiptNo')} ${String(e.receipt_no)}` : ''}{e.status === 'reversed' ? ` · ${t('st_reversed')}` : ''}</li>)}</ul> : null}
                {num(x.held) > 0 ? <><h3 className={p.panelHead}>{t('deduct')}</h3>
                  <OpForm closeAfter needsKey path={`${A}/deposit/deduct`} submit={t('deduct')} fixed={{ depositId: x.deposit_id }} effect={t('deductEffect', { amount: '{amount}' })} fields={[
                    { name: 'amount', label: t('amount'), type: 'number', required: true, prefix: '₹' }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('reason'), required: true }]} /></> : null}
              </SidePanel> : null}
            </RowLinks> } },
          ]} />
        </Card>
      </>}
    </Kit>
  )
}

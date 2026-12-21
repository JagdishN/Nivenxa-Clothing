import { DataTable, EmptyState, ErrorState, Money, PageHeader, PermissionState, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { moneyCtx, num, statusText, statusTone, accountOptions, accountText, methodOptions, methodText, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Refundable deposits: money held for someone is a liability, not income. Only a deduction (keeping part of a deposit, with a reason) is recognised as income.
// The totals are the sums of the database's own per-deposit figures (biz_v_deposits); every action is one database operation.
export const dynamic = 'force-dynamic'

export default async function DepositsPage() {
  const { isManager, lang, t, get, flats, A, money, today } = await moneyCtx()
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'deposits')} /><PermissionState title={t('managersOnly')} hint="" /></div>
  const [deposits, entries, purposes] = await Promise.all([get('deposits'), get('depositEntries'), get('depositPurposes')])
  const sum = (k: string) => (deposits ?? []).reduce((a, x) => a + num(x[k]), 0)
  const purposeOpts = (purposes ?? []).filter((p) => p.active !== false).map((p) => ({ value: String(p.code), label: String(p.name) }))
  const entryKind = (k: unknown) => (['receive', 'collect', 'deposit_received'].includes(String(k)) ? t('de_receive') : ['refund', 'deposit_refund'].includes(String(k)) ? t('de_refund') : ['deduct', 'deposit_deduction'].includes(String(k)) ? t('de_deduct') : String(k ?? ''))

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'deposits')} sub={t('dpLead')} />
      {deposits === null ? <ErrorState title={t('notAvailable')} /> : <>
        <div className={s.cards}><StatCard label={t('heldNow')} value={<Money value={sum('held')} />} /><StatCard label={t('keptAsIncome')} value={<Money value={sum('deducted')} />} /><StatCard label={t('refundedTotal')} value={<Money value={sum('refunded')} />} /></div>
        <div className={s.toolbar}>
          <Drawer label={t('collect')}><OpForm compact needsKey path={`${A}/deposit/collect`} submit={t('collect')} effect={t('collectEffect', { amount: '{amount}', into: '{into}', payer: '{payerName}' })} fields={[
            { name: 'purpose', label: t('purpose'), type: 'select', required: true, options: purposeOpts },
            { name: 'payerName', label: t('payerName'), required: true },
            { name: 'flatId', label: t('payerFlat'), type: 'select', options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
            { name: 'amount', label: t('amount'), type: 'number', required: true },
            { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
            { name: 'into', label: t('receivedInto'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' },
            { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
            { name: 'description', label: t('description'), required: true },
            { name: 'reference', label: t('reference') },
          ]} /></Drawer>
          <Drawer quiet label={t('addPurpose')}><OpForm compact path={`${A}/deposit/add-purpose`} submit={t('addPurpose')} fields={[{ name: 'name', label: t('name'), required: true }, { name: 'code', label: t('code'), required: true }]} /></Drawer>
        </div>
        <DataTable<Row> caption={t('dpTitle')} rows={deposits} rowKey={(x) => String(x.deposit_id)} empty={<EmptyState title={t('noDeposits')} />} columns={[
          { key: 'p', label: t('purpose'), render: (x) => <>{String(x.purpose_name ?? '')}<div className={s.sub}>{String(x.description ?? '')}</div></> },
          { key: 'w', label: t('payer'), render: (x) => <>{String(x.payer_name ?? '')}{x.flat_no ? <div className={s.sub}>{t('flat')} {String(x.flat_no)}</div> : null}</> },
          { key: 'r', label: t('colReceived'), numeric: true, render: (x) => <Money value={x.received} /> },
          { key: 'f', label: t('colRefunded'), numeric: true, render: (x) => <Money value={x.refunded} /> },
          { key: 'k', label: t('colDeducted'), numeric: true, render: (x) => <Money value={x.deducted} /> },
          { key: 'h', label: t('colHeld'), numeric: true, render: (x) => <strong><Money value={x.held} /></strong> },
          { key: 's', label: t('status'), render: (x) => <StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge> },
          { key: 'x', label: t('actions'), render: (x) => { const own = (entries ?? []).filter((e) => e.deposit_id === x.deposit_id); return <div className={s.actions}>
            {num(x.held) > 0 ? <Drawer quiet label={t('refund')} title={`${t('refund')} · ${String(x.payer_name ?? '')} · ${t('colHeld')} ${money(x.held)}`}>
              <OpForm compact needsKey path={`${A}/deposit/refund`} submit={t('refund')} fixed={{ depositId: x.deposit_id }} effect={t('refundEffect', { amount: '{amount}' })} fields={[
                { name: 'amount', label: t('amount'), type: 'number', required: true, initial: String(num(x.held)) }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today },
                { name: 'from', label: t('refundFrom'), type: 'select', required: true, options: accountOptions(t), initial: 'BANK' }, { name: 'method', label: t('method'), type: 'select', required: true, options: methodOptions(t), initial: 'bank_transfer' },
                { name: 'note', label: t('note'), required: true }, { name: 'reference', label: t('reference') }]} /></Drawer> : null}
            {num(x.held) > 0 ? <Drawer quiet label={t('deduct')} title={`${t('deduct')} · ${String(x.payer_name ?? '')} · ${t('colHeld')} ${money(x.held)}`}>
              <OpForm compact needsKey path={`${A}/deposit/deduct`} submit={t('deduct')} fixed={{ depositId: x.deposit_id }} effect={t('deductEffect', { amount: '{amount}' })} fields={[
                { name: 'amount', label: t('amount'), type: 'number', required: true }, { name: 'date', label: t('date'), type: 'date', required: true, initial: today }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer> : null}
            {own.length ? <details><summary>{t('entries')} ({own.length})</summary><ul style={{ paddingLeft: '1rem', margin: '0.25rem 0' }}>{own.map((e) => <li key={String(e.entry_id)}>{String(e.entry_date)} · {entryKind(e.kind)} <Money value={e.amount} />{e.account ? ` · ${accountText(t, e.account)}` : ''}{e.method ? ` · ${methodText(t, e.method)}` : ''}{e.receipt_no ? ` · ${t('receiptNo')} ${String(e.receipt_no)}` : ''}{e.status === 'reversed' ? ` · ${t('st_reversed')}` : ''}</li>)}</ul></details> : null}
          </div> } },
        ]} />
      </>}
    </div>
  )
}

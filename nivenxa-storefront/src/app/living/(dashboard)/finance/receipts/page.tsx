import { readViewPage } from '@/lib/living/api/finance'
import { DataTable, EmptyState, ErrorState, Money, PageHeader, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import { Pager, moneyCtx, pageParam, statusText, statusTone, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Receipts, newest first, read a page at a time in the database. A receipt is never edited; a reversed payment's receipt is cancelled and stays listed.
// A resident sees only their own flat's receipts (the database decides).
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/receipts'

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, A } = await moneyCtx()
  const page = pageParam(sp.page)
  const r = await readViewPage(supabase, 'receipts', apartment.id, { order: 'seq', page, size: 25 })
  const rows = r.ok ? (r.value.rows as Row[]) : null
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'receipts')} sub={t('rcLead')} />
      {isManager ? <div className={s.toolbar}><Drawer quiet label={t('issueMissing')}><OpForm compact path={`${A}/receipt/issue-missing`} submit={t('issueMissing')} effect={t('issueMissingEffect')} fields={[]} /></Drawer></div> : null}
      {rows === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('rcTitle')} rows={rows} rowKey={(x) => String(x.receipt_id)} empty={<EmptyState title={t('noReceipts')} />} columns={[
        { key: 'n', label: t('receiptNo'), render: (x) => <strong>{String(x.receipt_no)}</strong> },
        { key: 'd', label: t('date'), render: (x) => String(x.received_on ?? '') },
        { key: 'w', label: t('receivedFrom'), render: (x) => [x.flat_no ? `${t('flat')} ${String(x.flat_no)}` : null, x.payer_name].filter(Boolean).join(' · ') },
        { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('status'), render: (x) => <><StatusBadge tone={statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge>
          {x.cancelled_on ? <div className={s.sub}>{t('cancelledOn', { date: String(x.cancelled_on) })}{x.cancel_reason ? ` · ${String(x.cancel_reason)}` : ''}</div> : null}
          {x.reallocated ? <div className={s.sub}>{t('reallocatedNote')}</div> : null}</> },
      ]} />}
      <Pager base={BASE} params={{}} page={page} more={r.ok && r.value.more} t={t} />
    </div>
  )
}

import { readViewPage } from '@/lib/living/api/finance'
import { ErrorState, Money, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SidePanel from '@/app/living/_ui/SidePanel'
import { dayText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import { Pager, moneyCtx, pageParam, statusText, statusTone, type Row } from '../_money/kit'
import { Two, payStyles as p } from '../_money/look'
import { navTitle } from '@/app/living/_ui/nav'

// Receipts, newest first, read a page at a time in the database. A receipt is never edited; a reversed payment's receipt is cancelled and stays listed.
// A resident sees only their own flat's receipts (the database decides).
// Look (Prompt P, no board of its own; it follows the Payments boards): Issue missing receipts as a secondary button at the right of the row below the tabs, opening the same
// confirm panel; a receipt in force as a green "Valid" label with a tick; dates in words.
export const dynamic = 'force-dynamic'
const BASE = '/living/finance/receipts'

export default async function ReceiptsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, isManager, lang, t, A } = await moneyCtx()
  const page = pageParam(sp.page)
  const r = await readViewPage(supabase, 'receipts', apartment.id, { order: 'seq', page, size: 25 })
  const rows = r.ok ? (r.value.rows as Row[]) : null
  const day = (v: unknown) => dayText(v, lang)
  const issue = isManager ? <SidePanel kind="secondary" label={t('issueMissing')} title={t('issueMissing')}><OpForm closeAfter path={`${A}/receipt/issue-missing`} submit={t('issueMissing')} effect={t('issueMissingEffect')} fields={[]} /></SidePanel> : null
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'receipts')} helpInHead help={<p>{t('rcLead')}</p>} />
      {issue ? <ViewRow actions={issue}><span /></ViewRow> : null}
      {rows === null ? <ErrorState title={t('notAvailable')} /> : <Card>
        <Table<Row> plain caption={t('rcTitle')} rows={rows} rowKey={(x) => String(x.receipt_id)} empty={<Empty icon="receipt" text={t('noReceipts')} />} columns={[
          { key: 'n', label: t('receiptNo'), part: 'name', render: (x) => <strong className={p.flat}>{String(x.receipt_no)}</strong> },
          { key: 'd', label: t('date'), render: (x) => day(x.received_on) },
          { key: 'w', label: t('receivedFrom'), render: (x) => [x.flat_no ? `${t('flat')} ${String(x.flat_no)}` : null, x.payer_name].filter(Boolean).join(' · ') },
          { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
          { key: 's', label: t('status'), part: 'status', render: (x) => <Two top={<StatusBadge tone={x.status === 'valid' || x.status === 'issued' ? 'ok' : statusTone(x.status)}>{statusText(t, x.status)}</StatusBadge>}
            sub={x.cancelled_on || x.reallocated ? <>{x.cancelled_on ? <span>{t('cancelledOn', { date: day(x.cancelled_on) })}{x.cancel_reason ? ` · ${String(x.cancel_reason)}` : ''}</span> : null}{x.reallocated ? <span>{x.cancelled_on ? ' · ' : ''}{t('reallocatedNote')}</span> : null}</> : undefined} /> },
        ]} />
        <Pager base={BASE} params={{}} page={page} more={r.ok && r.value.more} t={t} />
      </Card>}
    </Kit>
  )
}

import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { LEDGER } from '@/app/living/_ui/text/ledger'
import { readView } from '@/lib/living/api/finance'
import { systemLabel } from '@/lib/living/systemText'
import { ErrorState, Money } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card, CardGrid } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import PickField from '@/app/living/_ui/PickField'
import SplitButton from '@/app/living/_ui/SplitButton'
import { dayText } from '@/app/living/_ui/dates'
import { navTitle } from '@/app/living/_ui/nav'
import { Figure, Figures } from '../reports/Figure'
import { Amount, Two, payStyles as p } from '../_money/look'

// Flat financial ledger. Managers choose a flat; a resident sees only their own (the database decides, the page never filters by role). Shows far more than billed and paid: charges by kind, payments,
// advances paid, used and refunded, what the resident spent for the apartment, reimbursements received or applied to bills, adjustments and reversals, with running balances.
// Look (Prompt P, owner design "Payments · Flat accounts"): Flat as a list that opens the flat at once, Download statement (Excel, PDF behind the arrow) on the right, three figure cards,
// the twelve summary lines in three cards (every line and amount as before), then the three ledgers. The page has no year filter, so there is no Year list.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
/** Ledger line types the database writes; anything new falls back to its code. */
const lineType = (code: string): `lt_${string}` => `lt_${code}`
const SECTIONS = [
  { head: 'receivable', title: 'secReceivable', up: 'secReceivableUp', down: 'secReceivableDown', bal: 'secReceivableBal', icon: 'receipt' },
  { head: 'advance', title: 'secAdvance', up: 'secAdvanceUp', down: 'secAdvanceDown', bal: 'secAdvanceBal', icon: 'history' },
  { head: 'reimbursement', title: 'secReimb', up: 'secReimbUp', down: 'secReimbDown', bal: 'secReimbBal', icon: 'wallet' },
] as const

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const [{ supabase, apartment, membership }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(LEDGER, lang)
  const typeText = (code: string) => { const k = lineType(code); return k in LEDGER ? t(k as keyof typeof LEDGER) : code.replace(/_/g, ' ') }
  const manager = membership.role === 'admin' || membership.role === 'treasurer'
  const title = navTitle(lang, manager ? 'ledgers' : 'accountHistory')
  const pv = await readView(supabase, 'flatPosition', apartment.id, {}, { all: true, order: 'flat_no' })
  if (!pv.ok) return <Kit><PageTop title={title} /><ErrorState title={t('ledgerUnavailable')} hint={t('ledgerUnavailableHint')} /></Kit>
  const positions = pv.value as Row[]
  const want = typeof sp.flat === 'string' && /^[0-9a-f-]{36}$/i.test(sp.flat) ? sp.flat : null
  const pos = positions.find((x) => String(x.flat_id) === want) ?? positions[0]
  if (!pos) return <Kit><PageTop title={title} /><Card><Empty icon="users" title={t('noFlat')} text={manager ? t('noFlatManager') : t('noFlatResident')} /></Card></Kit>
  const lv = await readView(supabase, 'flatLedger', apartment.id, { flat_id: String(pos.flat_id) }, { all: true, order: 'entry_id' })
  const lines = ((lv.ok ? lv.value : []) as Row[]).sort((a, b) => String(a.txn_date).localeCompare(String(b.txn_date)) || String(a.posted_at).localeCompare(String(b.posted_at)) || num(a.entry_id) - num(b.entry_id))
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export/flat-ledger?flat=${pos.flat_id}`
  const flat = String(pos.flat_no)
  const sums = (keys: readonly (readonly [Parameters<typeof t>[0], unknown])[]) => <dl className={p.sumList}>{keys.map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd><Amount value={v} strong /></dd></div>)}</dl>
  return (
    <Kit>
      <PageTop title={title} helpInHead help={<><p>{t('flatLedgerOf', { flat })}. {t('ledgerIntro')}</p><p>{t('ledgerFootnote')}</p></>} />
      <div className={p.filterRow}>
        <div className={p.filters}>{manager && positions.length > 1 ? <PickField fit label={t('flatPick')} value={String(pos.flat_id)} options={positions.map((x) => ({ id: String(x.flat_id), label: t('flat', { flat: String(x.flat_no) }), href: `/living/finance/ledger?flat=${x.flat_id}` }))} /> : <strong className={p.flat}>{t('flat', { flat })}</strong>}</div>
        <SplitButton kind="secondary" actions={[{ id: 'xlsx', label: t('downloadStatement'), icon: 'download', href: `${exportBase}&format=xlsx`, file: true }, { id: 'pdf', label: t('downloadStatementPdf'), href: `${exportBase}&format=pdf`, file: true }]} />
      </div>
      <Figures three pairs label={t('summaryFor', { flat })}>
        <Figure icon="clock" tone="due" label={t('stillOwed')} value={num(pos.outstanding)} line={num(pos.outstanding) === 0 ? t('nothingDue') : undefined} />
        <Figure icon="wallet" tone="neutral" label={t('advanceHeld')} value={num(pos.advance_balance)} />
        <Figure icon="alert" tone="due" label={t('toBeRepaid')} value={num(pos.pending_reimbursement)} />
      </Figures>
      <CardGrid>
        <Card title={t('cardCharged')} icon={['billing', 'file']}>{sums([['sumMaintenance', pos.maintenance_charged], ['sumWater', pos.water_charged], ['sumRecovery', pos.recovery_charged], ['sumOther', pos.other_charges]] as const)}</Card>
        <Card title={t('cardPaid')} icon={['payment', 'wallet']}>{sums([['sumPayments', pos.payments_received], ['sumAdvanceApplied', pos.advance_applied_to_bills], ['sumReimbApplied', pos.reimbursement_applied_to_bills], ['sumSpent', pos.spent_on_behalf]] as const)}</Card>
        <Card title={t('cardAdvances')} icon={['money', 'history']}>{sums([['sumAdvancesPaid', pos.advances_paid], ['sumAdvancesUsed', pos.advances_utilised], ['sumAdvancesRefunded', pos.advances_refunded], ['sumReimbReceived', pos.reimbursements_received]] as const)}</Card>
      </CardGrid>
      {SECTIONS.map((sec) => { const rows = lines.filter((l) => l.head === sec.head); return (
        <Card key={sec.head} title={t(sec.title)} icon={['other', sec.icon]}>
          <Table<Row> plain caption={t(sec.title)} rows={rows} rowKey={(l) => String(l.entry_id)} empty={<Empty icon="folder" text={t('nothingRecorded')} />} columns={[
            { key: 'd', label: t('date'), render: (l) => dayText(String(l.txn_date).slice(0, 10), lang) },
            { key: 'w', label: t('what'), part: 'name', render: (l) => <Two top={typeText(String(l.line_type))} sub={l.description ? systemLabel(String(l.description), lang) : undefined} /> },
            { key: 'u', label: t(sec.up), numeric: true, render: (l) => (sec.head === 'receivable' ? l.side === 'debit' : l.side === 'credit') ? <Money value={l.amount} /> : null },
            { key: 'o', label: t(sec.down), numeric: true, render: (l) => (sec.head === 'receivable' ? l.side === 'debit' : l.side === 'credit') ? null : <Money value={l.amount} /> },
            { key: 'b', label: t(sec.bal), numeric: true, part: 'amount', render: (l) => <Money value={l.running_balance} /> },
          ]} />
        </Card>) })}
    </Kit>
  )
}

import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { LEDGER } from '@/app/living/_ui/text/ledger'
import { readView } from '@/lib/living/api/finance'
import { systemLabel } from '@/lib/living/systemText'
import { EmptyState, ErrorState, Money, PageHeader, StatCard } from '@/app/living/_ui/ui'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'
import Choices from '@/app/living/_ui/Choices'

// Flat financial ledger. Managers choose a flat; a resident sees only their own (the database decides, the page never filters by role). Shows far more than billed and paid: charges by kind, payments,
// advances paid, used and refunded, what the resident spent for the apartment, reimbursements received or applied to bills, adjustments and reversals, with running balances.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
/** Ledger line types the database writes; anything new falls back to its code. */
const lineType = (code: string): `lt_${string}` => `lt_${code}`
const SECTIONS = [
  { head: 'receivable', title: 'secReceivable', up: 'secReceivableUp', down: 'secReceivableDown', bal: 'secReceivableBal' },
  { head: 'advance', title: 'secAdvance', up: 'secAdvanceUp', down: 'secAdvanceDown', bal: 'secAdvanceBal' },
  { head: 'reimbursement', title: 'secReimb', up: 'secReimbUp', down: 'secReimbDown', bal: 'secReimbBal' },
] as const

export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const [{ supabase, apartment, membership }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(LEDGER, lang)
  const typeText = (code: string) => { const k = lineType(code); return k in LEDGER ? t(k as keyof typeof LEDGER) : code }
  const manager = membership.role === 'admin' || membership.role === 'treasurer'
  const pv = await readView(supabase, 'flatPosition', apartment.id, {}, { all: true, order: 'flat_no' })
  if (!pv.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, manager ? 'ledgers' : 'accountHistory')} /><ErrorState title={t('ledgerUnavailable')} hint={t('ledgerUnavailableHint')} /></div>
  const positions = pv.value as Row[]
  const want = typeof sp.flat === 'string' && /^[0-9a-f-]{36}$/i.test(sp.flat) ? sp.flat : null
  const pos = positions.find((p) => String(p.flat_id) === want) ?? positions[0]
  if (!pos) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, manager ? 'ledgers' : 'accountHistory')} /><EmptyState title={t('noFlat')} hint={manager ? t('noFlatManager') : t('noFlatResident')} /></div>
  const lv = await readView(supabase, 'flatLedger', apartment.id, { flat_id: String(pos.flat_id) }, { all: true, order: 'entry_id' })
  const lines = ((lv.ok ? lv.value : []) as Row[]).sort((a, b) => String(a.txn_date).localeCompare(String(b.txn_date)) || String(a.posted_at).localeCompare(String(b.posted_at)) || num(a.entry_id) - num(b.entry_id))
  const exportBase = `/api/v1/living/finance/apartments/${apartment.id}/export/flat-ledger?flat=${pos.flat_id}`
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, manager ? 'ledgers' : 'accountHistory')} sub={`${t('flatLedgerOf', { flat: String(pos.flat_no) })}. ${t('ledgerIntro')}`}>
        <div className={s.actions}><a className={s.btnQuiet} href={`${exportBase}&format=xlsx`} download>{t('downloadExcel')}</a><a className={s.btnQuiet} href={`${exportBase}&format=pdf`} download>{t('downloadPdf')}</a></div>
      </PageHeader>
      {manager && positions.length > 1 ? <Choices label={t('flats')} caption={t('flats')} prefetch={false} active={String(pos.flat_id)} options={positions.map((p) => ({ id: String(p.flat_id), label: String(p.flat_no), href: `/living/finance/ledger?flat=${p.flat_id}` }))} /> : null}
      <div className={s.cards}>
        <StatCard label={t('stillOwed')} value={<Money value={pos.outstanding} />} />
        <StatCard label={t('advanceHeld')} value={<Money value={pos.advance_balance} />} />
        <StatCard label={t('toBeReimbursed')} value={<Money value={pos.pending_reimbursement} />} />
      </div>
      <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>{t('summaryFor', { flat: String(pos.flat_no) })}</caption><thead><tr><th scope="col">{t('summary')}</th><th className={s.num} scope="col">{t('amount')}</th></tr></thead><tbody>
        {([['sumMaintenance', pos.maintenance_charged], ['sumWater', pos.water_charged], ['sumRecovery', pos.recovery_charged], ['sumOther', pos.other_charges], ['sumPayments', pos.payments_received], ['sumAdvanceApplied', pos.advance_applied_to_bills], ['sumReimbApplied', pos.reimbursement_applied_to_bills],
          ['sumSpent', pos.spent_on_behalf], ['sumReimbReceived', pos.reimbursements_received], ['sumAdvancesPaid', pos.advances_paid], ['sumAdvancesUsed', pos.advances_utilised], ['sumAdvancesRefunded', pos.advances_refunded]] as const).map(([k, v]) => <tr key={k}><th scope="row">{t(k)}</th><td className={s.num}><Money value={v} /></td></tr>)}</tbody></table></div>
      {SECTIONS.map((sec) => { const rows = lines.filter((l) => l.head === sec.head); return (
        <section key={sec.head} aria-label={t(sec.title)}><h2>{t(sec.title)}</h2>
          {rows.length === 0 ? <EmptyState title={t('nothingRecorded')} /> : (
            <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>{t(sec.title)}</caption><thead><tr><th>{t('date')}</th><th>{t('what')}</th><th className={s.num}>{t(sec.up)}</th><th className={s.num}>{t(sec.down)}</th><th className={s.num}>{t(sec.bal)}</th></tr></thead>
              <tbody>{rows.map((l) => { const up = sec.head === 'receivable' ? l.side === 'debit' : l.side === 'credit'; return <tr key={String(l.entry_id)}><td>{String(l.txn_date).slice(0, 10)}</td><td>{typeText(String(l.line_type))}{l.description ? <div className={s.sub}>{systemLabel(String(l.description), lang)}</div> : null}</td><td className={s.num}>{up ? <Money value={l.amount} /> : ''}</td><td className={s.num}>{up ? '' : <Money value={l.amount} />}</td><td className={s.num}><Money value={l.running_balance} /></td></tr> })}</tbody></table></div>)}
        </section>) })}
      <p className={s.sub}>{t('ledgerFootnote')}</p>
    </div>
  )
}

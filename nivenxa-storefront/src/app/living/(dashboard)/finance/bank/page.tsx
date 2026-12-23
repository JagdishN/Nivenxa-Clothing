import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import type { Lang } from '@/lib/living/i18n-shared'
import { formatCurrency } from '@/lib/living/format'
import { systemLabel } from '@/lib/living/systemText'
import { translator } from '@/app/living/_ui/i18n'
import { BANK } from '@/app/living/_ui/text/bank'
import { ErrorState, Money, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import PickField from '@/app/living/_ui/PickField'
import Choices from '@/app/living/_ui/Choices'
import l from '@/app/living/_ui/Lists.module.scss'
import { dayText } from '@/app/living/_ui/dates'
import { Figure, Figures } from '../reports/Figure'
import { Amount, Kind, RowLinks, Two, payStyles as p } from '../_money/look'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ImportPanel from '../ImportPanel'
import BankLineActions from '../BankLineActions'
import s from '@/app/living/_ui/ui.module.scss'
import { getApartmentRegion } from '@/lib/living/region'
import { dayOf } from '@/lib/living/zoneDates'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Bank reconciliation. Every statement line is in one of the states the database decides (biz_v_bank_lines.match_status): matched, partly matched or not matched.
// "Needs review" collects what is waiting for a person: an imported statement not yet confirmed (with its errors and duplicates) and recorded payments a statement only partly supports.
// Matches are made, undone (with a reason, kept in the history) and signed off through the database; a payment screenshot or UPI reference is never proof of settlement.
// Look (Prompt P, owner design "Payments · Bank matching"): four figure cards; Import a bank statement as the primary button with Sign off behind its arrow; one Download Excel button
// with PDF behind its arrow; line tabs with counts in place of the Show list (the same show values, and "books" for what is in the books but not on a statement, which was always
// shown below); Find matches and Undo as row links opening side panels.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const rd = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); return r.ok ? (r.value as Row[]) : [] }
const num = (x: unknown) => Number(x ?? 0)
const STATES = ['unmatched', 'matched', 'partly_matched', 'books', 'review', 'all'] as const
const TONE: Record<string, Tone> = { matched: 'ok', partly_matched: 'warn', unmatched: 'bad' }
const BASE = '/living/finance/bank'

export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership } = await requireMembership()
  const today = await getApartmentToday(supabase, apartment.id)
  const { zone } = await getApartmentRegion(supabase, apartment.id, today)
  const lang = await getLang(); const t = translator(BANK, lang)
  const admin = membership.role === 'admin'
  const shell = (body: React.ReactNode) => <Kit><PageTop title={navTitle(lang, 'bank')} />{body}</Kit>
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return shell(<ErrorState title={t('managersOnly')} />)
  const av = await readView(supabase, 'moneyAccounts', apartment.id, {}, { all: true, order: 'name' })
  if (!av.ok) return shell(<ErrorState title={t('managersOnly')} />)
  const accounts = (av.value as Row[]).filter((a) => a.kind === 'bank')
  if (accounts.length === 0) return shell(<Card><Empty icon="bank" title={t('noAccount')} text={t('noAccountHint')} /></Card>)
  const want = typeof sp.account === 'string' && /^[0-9a-f-]{36}$/i.test(sp.account) ? sp.account : null
  const acct = accounts.find((a) => String(a.money_account_id) === want) ?? accounts[0]
  const aid = String(acct.money_account_id)
  const state = (STATES as readonly string[]).includes(String(sp.show)) ? String(sp.show) : 'unmatched'
  const [lines, bookAll, statements, recs, flatRows, matches] = await Promise.all([
    rd(supabase, 'bankLines', apartment.id, { money_account_id: aid }, { all: true, order: 'txn_date' }),
    rd(supabase, 'bankBookItems', apartment.id, { money_account_id: aid }, { all: true, order: 'txn_date' }),
    rd(supabase, 'bankStatements', apartment.id, { money_account_id: aid }, { all: true, order: 'created_at' }),
    rd(supabase, 'bankReconciliations', apartment.id, { money_account_id: aid }, { all: true, order: 'signed_at' }),
    rd(supabase, 'flatDirectory', apartment.id, {}, { all: true, order: 'flat_no' }),
    rd(supabase, 'bankMatches', apartment.id, {}, { all: true, order: 'created_at' }),
  ])
  const book = bookAll.filter((b) => b.statement_status !== 'seen')
  const stagedSt = statements.filter((x) => x.status === 'staged')
  const staged = await Promise.all(stagedSt.map(async (x) => ({ x, rows: await rd(supabase, 'bankStageRows', apartment.id, { statement_id: String(x.statement_id) }, { all: true, order: 'row_no' }) })))
  const flats = flatRows.map((f) => ({ value: String(f.flat_id), label: `${f.flat_no}` }))
  const by = (st: string) => lines.filter((l) => l.match_status === st)
  const sum = (xs: Row[], k: string) => xs.reduce((a, x) => a + num(x[k]), 0)
  const partlySeen = book.filter((b) => b.statement_status === 'partly_seen')
  const reviewCount = stagedSt.length + partlySeen.length
  const shown = state === 'all' ? lines : state === 'review' || state === 'books' ? [] : by(state)
  const matchesOf = (lid: unknown) => matches.filter((m) => String(m.line_id) === String(lid))
  const href = (st: string) => `${BASE}?${new URLSearchParams({ ...(want ? { account: want } : {}), show: st }).toString()}`
  const stText = (st: unknown) => (st === 'matched' || st === 'partly_matched' || st === 'unmatched' ? t(`s_${st}`) : String(st))
  const rowStatus = (st: unknown) => (st === 'error' || st === 'duplicate' || st === 'new' || st === 'ok' ? t(`r_${st}`) : String(st))
  const day = (v: unknown) => dayText(String(v ?? '').slice(0, 10), lang)
  const lineCount = (n: number) => (n === 0 ? t('noLinesFig') : n === 1 ? t('nStatementLines1') : t('nStatementLines', { n }))
  const counts: Record<string, number> = { unmatched: by('unmatched').length, matched: by('matched').length, partly_matched: by('partly_matched').length, books: book.length, review: reviewCount, all: lines.length }
  const exportHref = (f: string) => `/api/v1/living/finance/apartments/${apartment.id}/export/bank-reconciliation?format=${f}&account=${aid}`
  const downloads = <SplitButton kind="secondary" actions={[{ id: 'xlsx', label: t('downloadExcel'), href: exportHref('xlsx'), file: true }, { id: 'pdf', label: t('downloadPdf'), href: exportHref('pdf'), file: true }]} />
  const importBtn = <SplitButton actions={[
    { id: 'import', label: t('importStatement'), icon: 'upload', content: <ImportPanel apartmentId={apartment.id} kind="bank" accountId={aid} label={t('importStatement')} /> },
    { id: 'sign', label: t('signOpen'), content: <><p className={p.lead}>{t('signLead')}</p><OpForm closeAfter path={`apartments/${apartment.id}/ops/bank/signoff`} needsKey submit={t('signBtn')} fixed={{ accountId: aid }} effect={t('signEffect')} fields={[
      { name: 'asOf', label: t('asOf'), type: 'date', required: true, initial: today }, { name: 'closing', label: t('bankClosing'), type: 'number', required: true, prefix: '₹' }, { name: 'note', label: t('signNote') },
      ...(admin ? [{ name: 'acceptVariance', label: t('acceptVar'), type: 'checkbox' as const }] : [])]} /></> },
  ]} />
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'bank')} helpInHead help={<p>{t('lead')}</p>} />
      <ViewRow actions={<span className={p.filters}>{downloads}{importBtn}</span>}>{accounts.length > 1
        ? <PickField fit label={t('accounts')} value={String(acct.money_account_id)} options={accounts.map((a) => ({ id: String(a.money_account_id), label: String(a.name), href: `${BASE}?account=${a.money_account_id}` }))} />
        : <p className={p.lead} style={{ margin: 0 }}>{t('rowLine')}</p>}</ViewRow>
      <Figures pairs label={t('linesTitle')}>
        <Figure icon="check" tone="held" label={t('s_matched')} value={sum(by('matched'), 'amount')} line={lineCount(by('matched').length)} />
        <Figure icon="history" tone="neutral" label={t('s_partly_matched')} value={sum(by('partly_matched'), 'unmatched')} line={lineCount(by('partly_matched').length)} />
        <Figure icon="alert" tone="due" label={t('s_unmatched')} value={sum(by('unmatched'), 'amount')} line={lineCount(by('unmatched').length)} />
        <Figure icon="bell" tone={reviewCount ? 'wait' : 'neutral'} count label={t('s_review')} value={reviewCount} line={reviewCount === 0 ? t('nothingToReview') : reviewCount === 1 ? t('nToReview1') : t('nToReview', { n: reviewCount })} />
      </Figures>

      <Card>
        <div className={l.cardTabs}><Choices look="tabs" max={6} label={t('showState')} caption={t('showState')} active={state} options={STATES.map((st) => ({ id: st, label: t(`s_${st}`), badge: counts[st], href: href(st) }))} /></div>
        {state === 'review' ? <>
          <p className={p.lead}>{t('reviewLead')}</p>
          {reviewCount === 0 ? <Empty icon="check" text={t('nothingWaiting')} /> : null}
          {staged.map(({ x, rows }) => (
            <section key={String(x.statement_id)} aria-label={t('awaiting', { name: String(x.source_name) })}><h3 className={p.panelHead}>{t('awaiting', { name: String(x.source_name) })}</h3>
              <p className={p.lead}>{t('stagedCounts', { a: num(x.new_count), b: num(x.duplicate_count), c: num(x.error_count) })}</p>
              <Table<Row> plain caption={t('awaiting', { name: String(x.source_name) })} rows={rows.slice(0, 300)} rowKey={(r) => String(r.row_no)} columns={[
                { key: 'n', label: t('row'), render: (r) => String(r.row_no) },
                { key: 's', label: t('status'), part: 'status', render: (r) => <StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'duplicate' ? 'warn' : 'ok'}>{rowStatus(r.status)}</StatusBadge> },
                { key: 'l', label: t('line'), part: 'name', render: (r) => Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ') },
                { key: 'm', label: t('messages'), render: (r) => (Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : String(r.messages ?? '')) },
              ]} />
              <div className={s.actions}>{num(x.error_count) === 0 ? <ActionButton path={`apartments/${apartment.id}/ops/bank/import-confirm`} label={t('confirmImport')} body={{ statementId: x.statement_id }} needsKey /> : null}<ActionButton path={`apartments/${apartment.id}/ops/bank/import-discard`} label={t('discard')} quiet body={{ statementId: x.statement_id }} /></div>
            </section>))}
          {partlySeen.length ? <><h3 className={p.panelHead}>{t('bookTitle')}</h3><BookTable rows={partlySeen} t={t} lang={lang} /></> : null}
        </> : state === 'books' ? <><p className={p.lead}>{t('bookLead')}</p><BookTable rows={book} t={t} lang={lang} /></> : (
          <Table<Row> plain caption={t('linesTitle')} rows={shown} rowKey={(x) => String(x.line_id)} empty={<Empty icon="check" text={state === 'unmatched' && lines.length > 0 ? t('allMatched') : t('noLines')} />} columns={[
            { key: 'd', label: t('date'), render: (x) => day(x.txn_date) },
            { key: 'w', label: t('statementLine'), part: 'name', render: (x) => <Two top={String(x.description ?? '')} sub={`${t('reference')}: ${x.reference ? String(x.reference) : '—'}`} /> },
            { key: 'io', label: t('inOut'), render: (x) => <Kind tone={x.direction === 'credit' ? 'have' : 'due'}>{x.direction === 'credit' ? t('in') : t('out')}</Kind> },
            { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
            { key: 'u', label: t('stillToMatch'), numeric: true, part: 'amount', render: (x) => <Amount value={x.unmatched} strong /> },
            { key: 's', label: t('status'), part: 'status', render: (x) => { const ms = matchesOf(x.line_id); return <Two top={<StatusBadge tone={TONE[String(x.match_status)] ?? 'neutral'}>{stText(x.match_status)}</StatusBadge>}
              sub={ms.length ? <>{t('matchedTo')}: {ms.map((m, i) => <span key={String(m.match_id)}>{i ? '; ' : ''}{day(m.txn_date)} {systemLabel(String(m.txn_description ?? ''), lang)}{m.flat_no ? ` (${t('flatN', { n: String(m.flat_no) })})` : ''} · <Money value={m.amount} />{m.undone_at ? <> · {t('undone')} {t('undoneWhy', { d: dayText(dayOf(m.undone_at, zone), lang), r: String(m.undo_reason ?? '') })}</> : null}</span>)}</> : undefined} /> } },
            { key: 'x', label: t('action'), render: (x) => { const ms = matchesOf(x.line_id).filter((m) => !m.undone_at), what = `${day(x.txn_date)} · ${String(x.description ?? '')} · ${formatCurrency(num(x.amount))}`; return <RowLinks>
              {ms.map((m) => <SidePanel key={String(m.match_id)} kind="text" label={t('undo')} name={`${t('undo')}: ${systemLabel(String(m.txn_description ?? ''), lang)}`} title={t('undo')} sub={what}>
                <OpForm closeAfter path={`apartments/${apartment.id}/ops/bank/unmatch`} submit={t('undo')} fixed={{ matchId: String(m.match_id) }} effect={t('undoEffect')} fields={[{ name: 'reason', label: t('undoWhy'), required: true }]} /></SidePanel>)}
              {num(x.unmatched) > 0 ? <BankLineActions apartmentId={apartment.id} lineId={String(x.line_id)} remaining={num(x.unmatched)} direction={String(x.direction)} flats={flats} sub={what} /> : null}
            </RowLinks> } },
          ]} />)}
      </Card>

      <Card title={t('signed')} icon={['approval', 'checklist']}>
        <Table<Row> plain caption={t('signed')} rows={recs} rowKey={(r) => String(r.reconciliation_id)} empty={<Empty icon="checklist" text={t('nothingSigned')} />} columns={[
          { key: 'd', label: t('asOf'), render: (r) => day(r.as_of) },
          { key: 'b', label: t('bankClosing'), numeric: true, render: (r) => <Money value={r.bank_closing} /> },
          { key: 'k', label: t('books'), numeric: true, render: (r) => <Money value={r.book_balance} /> },
          { key: 'u', label: t('unexplained'), numeric: true, part: 'amount', render: (r) => <Two top={<Amount value={r.unexplained} />} sub={r.variance_accepted ? <StatusBadge tone="warn">{t('accepted')}</StatusBadge> : undefined} /> },
          { key: 'n', label: t('note'), render: (r) => String(r.note ?? '') },
        ]} />
      </Card>
    </Kit>
  )
}

function BookTable({ rows, t, lang }: { rows: Row[]; t: ReturnType<typeof translator<typeof BANK>>; lang: Lang }) {
  return <Table<Row> plain caption={t('bookTitle')} rows={rows} rowKey={(b) => String(b.txn_id)} empty={<Empty icon="check" text={t('nothingWaiting')} />} columns={[
    { key: 'd', label: t('date'), render: (b) => dayText(String(b.txn_date).slice(0, 10), lang) },
    { key: 'w', label: t('what'), part: 'name', render: (b) => systemLabel(String(b.description ?? b.kind), lang) },
    { key: 'f', label: t('flat'), render: (b) => (b.flat_no ? String(b.flat_no) : <span className={p.dash}>—</span>) },
    { key: 'io', label: t('inOut'), render: (b) => <Kind tone={b.direction === 'in' ? 'have' : 'due'}>{b.direction === 'in' ? t('in') : t('out')}</Kind> },
    { key: 's', label: t('state'), part: 'status', render: (b) => <StatusBadge tone={b.statement_status === 'partly_seen' ? 'warn' : 'bad'}>{b.statement_status === 'partly_seen' ? t('bs_partly_seen') : t('bs_not_seen')}</StatusBadge> },
    { key: 'n', label: t('notSeen'), numeric: true, part: 'amount', render: (b) => <Money value={b.not_seen_on_statement} /> },
  ]} />
}

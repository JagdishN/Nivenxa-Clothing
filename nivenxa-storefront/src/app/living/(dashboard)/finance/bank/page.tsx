import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import type { Lang } from '@/lib/living/i18n-shared'
import { formatCurrency } from '@/lib/living/format'
import { systemLabel } from '@/lib/living/systemText'
import { translator } from '@/app/living/_ui/i18n'
import { BANK } from '@/app/living/_ui/text/bank'
import { EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ImportPanel from '../ImportPanel'
import BankLineActions from '../BankLineActions'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { getApartmentRegion } from '@/lib/living/region'
import { dayOf } from '@/lib/living/zoneDates'
import { getApartmentToday } from '@/lib/living/today'

// Bank reconciliation. Every statement line is in one of the states the database decides (biz_v_bank_lines.match_status): matched, partly matched or not matched.
// "Needs review" collects what is waiting for a person: an imported statement not yet confirmed (with its errors and duplicates) and recorded payments a statement only partly supports.
// Matches are made, undone (with a reason, kept in the history) and signed off through the database; a payment screenshot or UPI reference is never proof of settlement.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const rd = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); return r.ok ? (r.value as Row[]) : [] }
const num = (x: unknown) => Number(x ?? 0)
const STATES = ['unmatched', 'partly_matched', 'matched', 'review', 'all'] as const
const TONE: Record<string, Tone> = { matched: 'ok', partly_matched: 'warn', unmatched: 'bad' }
const BASE = '/living/finance/bank'

export default async function BankPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, membership } = await requireMembership()
  const today = await getApartmentToday(supabase, apartment.id)
  const { zone } = await getApartmentRegion(supabase, apartment.id, today)
  const lang = await getLang(); const t = translator(BANK, lang)
  const admin = membership.role === 'admin'
  const shell = (body: React.ReactNode) => <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('title')} />{body}</div>
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return shell(<ErrorState title={t('managersOnly')} />)
  const av = await readView(supabase, 'moneyAccounts', apartment.id, {}, { all: true, order: 'name' })
  if (!av.ok) return shell(<ErrorState title={t('managersOnly')} />)
  const accounts = (av.value as Row[]).filter((a) => a.kind === 'bank')
  if (accounts.length === 0) return shell(<EmptyState title={t('noAccount')} hint={t('noAccountHint')} />)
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
  const shown = state === 'all' ? lines : state === 'review' ? [] : by(state)
  const matchesOf = (lid: unknown) => matches.filter((m) => String(m.line_id) === String(lid))
  const href = (st: string) => `${BASE}?${new URLSearchParams({ ...(want ? { account: want } : {}), show: st }).toString()}`
  const stText = (st: unknown) => (st === 'matched' || st === 'partly_matched' || st === 'unmatched' ? t(`s_${st}`) : String(st))
  const rowStatus = (st: unknown) => (st === 'error' || st === 'duplicate' || st === 'new' || st === 'ok' ? t(`r_${st}`) : String(st))
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={t('title')} sub={t('lead')} />
      {accounts.length > 1 ? <nav aria-label={t('accounts')} className={s.toolbar}>{accounts.map((a) => <Link key={String(a.money_account_id)} className={a.money_account_id === acct.money_account_id ? s.btn : s.btnQuiet} href={`${BASE}?account=${a.money_account_id}`} aria-current={a.money_account_id === acct.money_account_id ? 'page' : undefined}>{String(a.name)}</Link>)}</nav> : null}
      <div className={s.cards}>
        <StatCard label={t('s_matched')} value={t('nLines', { n: by('matched').length, amt: formatCurrency(sum(by('matched'), 'amount')) })} />
        <StatCard label={t('s_partly_matched')} value={t('nLines', { n: by('partly_matched').length, amt: formatCurrency(sum(by('partly_matched'), 'unmatched')) })} />
        <StatCard label={t('s_unmatched')} value={t('nLines', { n: by('unmatched').length, amt: formatCurrency(sum(by('unmatched'), 'amount')) })} />
        <StatCard label={t('s_review')} value={t('reviewCount', { n: reviewCount })} />
      </div>
      <div className={s.toolbar}>
        <Drawer quiet label={t('importStatement')}><ImportPanel apartmentId={apartment.id} kind="bank" accountId={aid} label={t('importStatement')} /></Drawer>
        <Drawer quiet label={t('signOpen')}>
          <p className={s.sub}>{t('signLead')}</p>
          <OpForm path={`apartments/${apartment.id}/ops/bank/signoff`} needsKey submit={t('signBtn')} fixed={{ accountId: aid }} effect={t('signEffect')} fields={[
            { name: 'asOf', label: t('asOf'), type: 'date', required: true, initial: today }, { name: 'closing', label: t('bankClosing'), type: 'number', required: true }, { name: 'note', label: t('signNote') },
            ...(admin ? [{ name: 'acceptVariance', label: t('acceptVar'), type: 'checkbox' as const }] : [])]} />
        </Drawer>
        {['xlsx', 'pdf'].map((f) => <a key={f} className={s.btnQuiet} href={`/api/v1/living/finance/apartments/${apartment.id}/export/bank-reconciliation?format=${f}&account=${aid}`}>{t('download', { f: f.toUpperCase() })}</a>)}
      </div>
      <nav className={s.toolbar} aria-label={t('showState')}>{STATES.map((st) => <Link key={st} href={href(st)} aria-current={state === st ? 'page' : undefined} className={state === st ? s.btn : s.btnQuiet}>{t(`s_${st}`)}</Link>)}</nav>

      {state === 'review' ? <section aria-label={t('s_review')}>
        <p className={s.sub}>{t('reviewLead')}</p>
        {reviewCount === 0 ? <EmptyState title={t('nothingWaiting')} /> : null}
        {staged.map(({ x, rows }) => (
          <div key={String(x.statement_id)} className={s.panel}><h3 style={{ marginTop: 0 }}>{t('awaiting', { name: String(x.source_name) })}</h3>
            <p>{t('stagedCounts', { a: num(x.new_count), b: num(x.duplicate_count), c: num(x.error_count) })}</p>
            <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('awaiting', { name: String(x.source_name) })}</caption><thead><tr><th scope="col">{t('row')}</th><th scope="col">{t('status')}</th><th scope="col">{t('line')}</th><th scope="col">{t('messages')}</th></tr></thead>
              <tbody>{rows.slice(0, 300).map((r) => <tr key={String(r.row_no)}><td data-label={t('row')}>{String(r.row_no)}</td><td data-label={t('status')}><StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'duplicate' ? 'warn' : 'ok'}>{rowStatus(r.status)}</StatusBadge></td><td data-label={t('line')}>{Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ')}</td><td data-label={t('messages')}>{Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : String(r.messages ?? '')}</td></tr>)}</tbody></table></div>
            <div className={s.actions}>{num(x.error_count) === 0 ? <ActionButton path={`apartments/${apartment.id}/ops/bank/import-confirm`} label={t('confirmImport')} body={{ statementId: x.statement_id }} needsKey /> : null}<ActionButton path={`apartments/${apartment.id}/ops/bank/import-discard`} label={t('discard')} quiet body={{ statementId: x.statement_id }} /></div>
          </div>))}
        {partlySeen.length ? <BookTable rows={partlySeen} t={t} lang={lang} /> : null}
      </section> : <section aria-label={t('linesTitle')}>
        <h2>{t('linesTitle')} · {t(`s_${state}` as 's_all')}</h2>
        {shown.length === 0 ? <EmptyState title={state === 'unmatched' && lines.length > 0 ? t('allMatched') : t('noLines')} /> : (
          <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('linesTitle')}</caption><thead><tr><th scope="col">{t('date')}</th><th scope="col">{t('description')}</th><th scope="col">{t('inOut')}</th><th className={s.num} scope="col">{t('amount')}</th><th className={s.num} scope="col">{t('stillToMatch')}</th><th scope="col">{t('state')}</th><th scope="col">{t('action')}</th></tr></thead>
            <tbody>{shown.map((l) => { const ms = matchesOf(l.line_id); return <tr key={String(l.line_id)}>
              <td data-label={t('date')}>{String(l.txn_date).slice(0, 10)}</td>
              <td data-label={t('description')}>{String(l.description ?? '')}{l.reference ? <div className={s.sub}>{t('reference')}: {String(l.reference)}</div> : null}</td>
              <td data-label={t('inOut')}>{l.direction === 'credit' ? t('in') : t('out')}</td>
              <td data-label={t('amount')} className={s.num}><Money value={l.amount} /></td>
              <td data-label={t('stillToMatch')} className={s.num}><Money value={l.unmatched} /></td>
              <td data-label={t('state')}><StatusBadge tone={TONE[String(l.match_status)] ?? 'neutral'}>{stText(l.match_status)}</StatusBadge></td>
              <td data-label={t('action')}>
                {ms.length ? <div><span className={s.sub}>{t('matchedTo')}:</span><ul className={s.plainList}>{ms.map((m) => <li key={String(m.match_id)}>{String(m.txn_date ?? '').slice(0, 10)} {systemLabel(String(m.txn_description ?? ''), lang)}{m.flat_no ? ` (${t('flatN', { n: String(m.flat_no) })})` : ''} · <Money value={m.amount} />{' '}
                  {m.undone_at ? <><StatusBadge tone="neutral">{t('undone')}</StatusBadge> <span className={s.sub}>{t('undoneWhy', { d: dayOf(m.undone_at, zone), r: String(m.undo_reason ?? '') })}</span></> : <Drawer quiet label={t('undo')}><OpForm path={`apartments/${apartment.id}/ops/bank/unmatch`} submit={t('undo')} fixed={{ matchId: String(m.match_id) }} effect={t('undoEffect')} fields={[{ name: 'reason', label: t('undoWhy'), required: true }]} /></Drawer>}</li>)}</ul></div> : null}
                {num(l.unmatched) > 0 ? <BankLineActions apartmentId={apartment.id} lineId={String(l.line_id)} remaining={num(l.unmatched)} direction={String(l.direction)} flats={flats} /> : null}
              </td></tr> })}</tbody></table></div>)}
      </section>}

      <BookTable rows={book} t={t} lang={lang} title />

      <section aria-label={t('signed')}><h2>{t('signed')}</h2>
        {recs.length ? <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('signed')}</caption><thead><tr><th scope="col">{t('asOf')}</th><th className={s.num} scope="col">{t('bankClosing')}</th><th className={s.num} scope="col">{t('books')}</th><th className={s.num} scope="col">{t('unexplained')}</th><th scope="col">{t('note')}</th></tr></thead>
          <tbody>{recs.map((r) => <tr key={String(r.reconciliation_id)}><td data-label={t('asOf')}>{String(r.as_of).slice(0, 10)}</td><td data-label={t('bankClosing')} className={s.num}><Money value={r.bank_closing} /></td><td data-label={t('books')} className={s.num}><Money value={r.book_balance} /></td><td data-label={t('unexplained')} className={s.num}><Money value={r.unexplained} /> {r.variance_accepted ? <StatusBadge tone="warn">{t('accepted')}</StatusBadge> : null}</td><td data-label={t('note')}>{String(r.note ?? '')}</td></tr>)}</tbody></table></div> : <EmptyState title={t('nothingWaiting')} />}
      </section>
    </div>
  )
}

function BookTable({ rows, t, lang, title = false }: { rows: Row[]; t: ReturnType<typeof translator<typeof BANK>>; lang: Lang; title?: boolean }) {
  return (
    <section aria-label={t('bookTitle')}>{title ? <><h2>{t('bookTitle')}</h2><p className={s.sub}>{t('bookLead')}</p></> : <h3>{t('bookTitle')}</h3>}
      {rows.length === 0 ? <EmptyState title={t('nothingWaiting')} /> : (
        <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('bookTitle')}</caption><thead><tr><th scope="col">{t('date')}</th><th scope="col">{t('what')}</th><th scope="col">{t('flat')}</th><th scope="col">{t('inOut')}</th><th scope="col">{t('state')}</th><th className={s.num} scope="col">{t('notSeen')}</th></tr></thead>
          <tbody>{rows.map((b) => <tr key={String(b.txn_id)}><td data-label={t('date')}>{String(b.txn_date).slice(0, 10)}</td><td data-label={t('what')}>{systemLabel(String(b.description ?? b.kind), lang)}</td><td data-label={t('flat')}>{String(b.flat_no ?? '')}</td><td data-label={t('inOut')}>{b.direction === 'in' ? t('in') : t('out')}</td><td data-label={t('state')}><StatusBadge tone={b.statement_status === 'partly_seen' ? 'warn' : 'bad'}>{b.statement_status === 'partly_seen' ? t('bs_partly_seen') : t('bs_not_seen')}</StatusBadge></td><td data-label={t('notSeen')} className={s.num}><Money value={b.not_seen_on_statement} /></td></tr>)}</tbody></table></div>)}
    </section>
  )
}

import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Lang } from '@/lib/living/i18n-shared'
import { readView } from '@/lib/living/api/finance'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { DataTable, EmptyState, ErrorState, Money, PageHeader, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { MonthPicker } from '../finance/shared'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../LivingTheme.module.scss'
import { FILTERS, keepBill, type Filter } from '@/lib/living/billsView'
import { navTitle } from '@/app/living/_ui/nav'

// Bills list (finance module): every published bill of a month, flat by flat, from biz_v_bill_dues (amounts, due date, due status, days overdue are the database's).
// Filtering happens on the server from the query string, so the page works without scripts and a filtered view can be bookmarked.
type Row = Record<string, string | number | boolean | null>
const num = (x: unknown) => Number(x ?? 0)
export default async function BillsList({ supabase, apartmentId, month, filter, q, lang }: { supabase: SupabaseClient; apartmentId: string; month: string; filter: Filter; q: string; lang: Lang }) {
  const t = translator(MAINT, lang), m7 = month.slice(0, 7)
  const [dv, kv] = await Promise.all([
    readView(supabase, 'billDues', apartmentId, {}, { all: true, order: 'flat_no' }),
    readView(supabase, 'bills', apartmentId, {}, { all: true }),
  ])
  const header = <PageHeader title={navTitle(lang, 'bills')} sub={t('billsSub')}><Link className={s.btnQuiet} href={`/living/billing?month=${m7}`}>{t('sumTitle')}</Link></PageHeader>
  if (!dv.ok) return <div className={`${theme.pageShell} ${s.root}`}>{header}<ErrorState title={t('unavailable')} hint={t('unavailableHint')} /></div>
  const kind = new Map((kv.ok ? (kv.value as Row[]) : []).map((b) => [String(b.bill_id), String(b.period_kind)]))
  const month_ = (dv.value as Row[]).filter((r) => String(r.billing_month ?? '').slice(0, 7) === m7)
  const rows = month_.filter((r) => keepBill(r, filter, q))
  const date = (x: unknown) => (x ? new Date(String(x).slice(0, 10) + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—')
  const state = (r: Row): [Tone, string] => num(r.outstanding) <= 0 ? ['ok', t('paid')] : r.due_status === 'overdue' ? ['bad', `${t('overdue')} · ${t('daysLate', { n: num(r.days_overdue) })}`] : r.due_status === 'not_yet_due' ? ['info', t('notDue')] : num(r.paid) > 0 ? ['warn', t('partPaid')] : ['warn', t('unpaid')]
  const qs = (f: Filter) => `/living/bills?month=${m7}&show=${f}${q ? `&q=${encodeURIComponent(q)}` : ''}`

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      {header}
      <MonthPicker base="/living/bills" tab={filter} param="tab" month={month} lang={lang} />
      <form method="get" action="/living/bills" className={s.toolbar} role="search" aria-label={t('filter')}>
        <input type="hidden" name="month" value={m7} />
        <nav aria-label={t('filter')} className={s.toolbar}>{FILTERS.map((f) => <Link key={f} href={qs(f)} aria-current={f === filter ? 'page' : undefined} className={f === filter ? s.btn : s.btnQuiet}>{t(`f_${f}`)}</Link>)}</nav>
        <input type="hidden" name="show" value={filter} />
        <label className={s.field} style={{ margin: 0 }}><span className={s.sr}>{t('findFlat')}</span><input className={s.input} name="q" defaultValue={q} placeholder={t('findFlat')} inputMode="search" style={{ width: '9rem' }} /></label>
        <button className={s.btnQuiet} type="submit">{t('apply')}</button>
        {q ? <Link className={s.linkBtn} href={qs(filter).replace(/&q=[^&]*/, '')}>{t('clear')}</Link> : null}
      </form>
      <p className={s.sub} aria-live="polite">{t('shownN', { n: rows.length, total: month_.length })}</p>
      {rows.length > 0 ? <div className={s.cards} aria-label={t('totals')}>
        <StatCard label={t('colBilled')} value={<Money value={rows.reduce((a, r) => a + num(r.total), 0)} />} />
        <StatCard label={t('colPaid')} value={<Money value={rows.reduce((a, r) => a + num(r.paid), 0)} />} />
        <StatCard label={t('colOutstanding')} value={<Money value={rows.reduce((a, r) => a + num(r.outstanding), 0)} />} />
      </div> : null}
      <DataTable caption={t('billsTitle')} rows={rows} rowKey={(r) => String(r.bill_id)} empty={<EmptyState title={month_.length ? t('noMatch') : t('noBillsMonth')} hint={month_.length ? t('noMatchHint') : undefined} />} columns={[
        { key: 'f', label: t('colFlat'), render: (r) => <Link href={`/living/finance/ledger?flat=${String(r.flat_id)}`}>{String(r.flat_no)}</Link> },
        { key: 'k', label: t('colKind'), render: (r) => <>{kind.get(String(r.bill_id)) === 'water' ? t('water') : t('maintenance')}{num(r.seq) > 1 ? <span className={s.sub}> · {t('supp')}</span> : null}</> },
        { key: 'b', label: t('colBilled'), numeric: true, render: (r) => <Money value={r.total} /> },
        { key: 'p', label: t('colPaid'), numeric: true, render: (r) => <Money value={r.paid} /> },
        { key: 'o', label: t('colOutstanding'), numeric: true, render: (r) => <Money value={r.outstanding} /> },
        { key: 'd', label: t('colDue'), render: (r) => <>{date(r.due_date)}{r.flat_extended ? <span className={s.sub}> ({t('extended')})</span> : null}</> },
        { key: 's', label: t('status'), render: (r) => { const [tone, l] = state(r); return <StatusBadge tone={tone}>{l}</StatusBadge> } },
      ]} />
    </div>
  )
}

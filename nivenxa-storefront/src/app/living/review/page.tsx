import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getLivingSession } from '@/lib/living/auth'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { readView } from '@/lib/living/api/finance'
import { dayOf } from '@/lib/living/zoneDates'
import { getLang } from '@/lib/living/i18n'
import { translator, type T } from '@/app/living/_ui/i18n'
import { GOV } from '@/app/living/_ui/text/govern'
import { LangProvider } from '@/app/living/_ui/LangContext'
import { ToastProvider } from '@/app/living/_ui/Toast'
import { DataTable, EmptyState, Money, PageHeader, Section, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../(dashboard)/finance/OpForm'
import AcceptReview from './AcceptReview'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../LivingTheme.module.scss'

// The independent reviewer's page (package 6y-r). A reviewer is usually not a member of the apartment, so this page needs only a signed-in
// account; every read goes through views that show a reviewer only the batches they accepted, and every action is checked again by the database.
// The reviewer can comment, approve or return. There is no way to change an amount here.
export const metadata: Metadata = { robots: { index: false, follow: false } }
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
type TG = T<typeof GOV>
const k = (t: TG, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof GOV; return key in GOV ? t(key) : String(v ?? '') }
const day = (v: unknown) => String(v ?? '').slice(0, 10)
const UUID = /^[0-9a-f-]{36}$/i

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ a?: string }> }) {
  const { a } = await searchParams
  const session = await getLivingSession()
  if (!session) redirect(`/living/login?redirect=${encodeURIComponent('/living/review' + (a && UUID.test(a) ? `?a=${a}` : ''))}`)
  const lang = await getLang(); const t = translator(GOV, lang)
  const supabase = await createLivingServerClient()
  const mine = await readView(supabase, 'myReviews', null, {}, { all: true })
  const reviews = (mine.ok ? (mine.value as Row[]) : []).filter((r) => r.batch_status !== 'cancelled')
  const details = await Promise.all(reviews.map(async (r) => {
    const [items, earlier] = await Promise.all([readView(supabase, 'reviewItems', String(r.apartment_id), { batch_id: String(r.batch_id) }, { all: true }), readView(supabase, 'reviewEarlierRecords', String(r.apartment_id), { batch_id: String(r.batch_id) }, { all: true })])
    return { r, items: items.ok ? (items.value as Row[]) : [], earlier: earlier.ok ? (earlier.value as Row[]) : [] }
  }))
  return (
    <LangProvider lang={lang}><ToastProvider>
      <main className={`${theme.pageShell} ${s.root}`} style={{ maxWidth: 1100, margin: '0 auto', padding: '1.5rem 1rem' }}>
        <PageHeader title={t('rvTitle')} sub={t('rvLead')} />
        {a && UUID.test(a) ? <Section title={t('rvAccept')}><p className={s.sub}>{t('rvSignIn')}</p><AcceptReview apartmentId={a} /></Section> : null}
        {details.length === 0 ? <EmptyState title={t('rvNone')} /> : details.map(({ r, items, earlier }) => {
          const A = `apartments/${String(r.apartment_id)}/ops`, B = { batchId: r.batch_id }
          return <Section key={String(r.reviewer_id)} title={t('rvFor', { apartment: String(r.apartment_name ?? ''), date: day(r.cutover_date) })} actions={r.batch_status === 'submitted' ? <div className={s.actions}>
            <Drawer label={t('rvComment')}><OpForm compact path={`${A}/review/comment`} submit={t('rvComment')} fixed={B} effect={t('rvCommentEffect')} fields={[
              { name: 'itemId', label: t('rvItem'), type: 'select', options: items.map((x) => ({ value: String(x.item_id), label: String(x.label ?? '') })) }, { name: 'note', label: t('note'), required: true }]} /></Drawer>
            <Drawer label={t('rvDecide')}>
              <OpForm compact path={`${A}/review/decide`} submit={t('approve')} needsKey fixed={{ ...B, approve: true }} effect={t('rvDecideEffect')} fields={[{ name: 'note', label: t('rvDecisionNote'), required: true }, { name: 'confirm', label: t('checkedAll'), type: 'checkbox' }]} />
              <OpForm compact path={`${A}/review/decide`} submit={t('returnO')} needsKey fixed={{ ...B, approve: false }} effect={t('rvDecideEffect')} fields={[{ name: 'note', label: t('rvDecisionNote'), required: true }, { name: 'confirm', label: t('checkedAll'), type: 'checkbox' }]} />
            </Drawer>
          </div> : undefined}>
            <p><StatusBadge tone={r.batch_status === 'submitted' ? 'warn' : 'neutral'}>{k(t, 'st_', r.batch_status)}</StatusBadge> <span className={s.sub}>{k(t, 'cap_', r.capacity)} · {t('expires', { date: dayOf(r.expires_at, null) })}</span></p>
            {r.batch_status !== 'submitted' ? <p className={s.sub}>{t('rvWaiting')}</p> : null}
            <DataTable<Row> caption={t('oTitle')} rows={items} rowKey={(x) => String(x.item_id)} columns={[
              { key: 'i', label: t('colItem'), render: (x) => <>{String(x.label ?? '')}<div className={s.sub}>{[x.flat_no ? `${t('colFlat')} ${String(x.flat_no)}` : '', String(x.party_name ?? '')].filter(Boolean).join(' · ')}</div></> },
              { key: 'k', label: t('colKind'), render: (x) => <>{k(t, 'k_', x.kind)}<div className={s.sub}>{k(t, 'b_', x.basis)}</div></> },
              { key: 'p', label: t('colProposed'), numeric: true, render: (x) => (x.proposed_amount == null ? '—' : <Money value={Number(x.proposed_amount)} />) },
              { key: 'c', label: t('colChecked'), numeric: true, render: (x) => (x.decision === 'none' ? t('st_none') : x.decision === 'pending' ? '—' : <Money value={Number(x.amount ?? 0)} />) },
              { key: 'e', label: t('colEvidence'), render: (x) => String(x.evidence ?? '') || <span className={s.sub}>{t('noEvidence')}</span> },
            ]} />
            {earlier.length ? <><h3>{t('earlierTitle')}</h3><p className={s.sub}>{t('earlierLead')}</p>
              <DataTable<Row> caption={t('earlierTitle')} rows={earlier.slice(0, 200)} rowKey={(x) => String(x.id)} columns={[
                { key: 'm', label: t('colMonth'), render: (x) => day(x.month ?? x.occurred_on).slice(0, 7) },
                { key: 'ty', label: t('colType'), render: (x) => <>{k(t, 'rt_', x.record_type)}<div className={s.sub}>{String(x.label ?? '')}</div></> },
                { key: 'a', label: t('amount'), numeric: true, render: (x) => (x.amount == null ? '—' : <Money value={Number(x.amount)} />) },
                { key: 'b', label: t('colBasis'), render: (x) => k(t, 'ab_', x.amount_basis) },
              ]} /></> : null}
          </Section>
        })}
      </main>
    </ToastProvider></LangProvider>
  )
}

import Link from 'next/link'
import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { managerModel, type Row, type Workspace } from '@/lib/living/dashboard'
import { readSetup, setupChecks } from '@/lib/living/onboarding'
import { formatCurrency } from '@/lib/living/format'
import type { requireMembership } from '@/lib/living/auth'
import type { Lang } from '@/lib/living/i18n-shared'
import { DateText, ErrorState, Meter, Money, StatusBadge } from '../../_ui/ui'
import { HOME } from '../../_ui/text/home'
import { LOCALE, translator } from '../../_ui/i18n'
import { monthParam } from '../finance/shared'
import s from '../../_ui/ui.module.scss'
import d from './Dashboard.module.scss'
import { getApartmentToday } from '@/lib/living/today'

// The administrator's and treasurer's overview when the financial module is on. It answers four questions in order: what needs attention, what to do next,
// how this month's collection is going, and where the money stands. Every amount comes from biz_v_apartment_dashboard, the billing workspace and
// biz_v_resident_payments; managerModel() only chooses and orders. The full set of figures stays on the financial dashboard (Reports).
type Supabase = Awaited<ReturnType<typeof requireMembership>>['supabase']
type Apartment = Awaited<ReturnType<typeof requireMembership>>['apartment']

export default async function ManagerHome({ supabase, apartment, lang }: { supabase: Supabase; apartment: Apartment; lang: Lang }) {
  const t = translator(HOME, lang), loc = LOCALE[lang]
  const month = monthParam(undefined, await getApartmentToday(supabase, apartment.id))
  const [dv, wsr, setup, recent] = await Promise.all([
    readView(supabase, 'apartmentDashboard', apartment.id),
    runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null),
    readSetup(supabase, apartment.id),
    supabase.from('biz_v_resident_payments').select('payment_id, flat_no, amount, paid_date, method, status').eq('apartment_id', apartment.id).order('paid_date', { ascending: false }).order('payment_id').limit(6),
  ])
  const checks = setupChecks(setup.st, setup.bills, apartment.flat_split)
  const row = dv.ok ? ((dv.value as Row[])[0] ?? null) : null
  const monthName = new Date(`${month}T00:00:00`).toLocaleDateString(loc, { month: 'long', year: 'numeric' })

  if (!row) {
    // A new apartment whose records are not open yet: send the manager to Getting started instead of showing empty figures.
    return (
      <div className={s.root}>
        <h1 className={s.title}>{t('overview')}</h1>
        <div style={{ marginTop: '1rem' }}><ErrorState title={t('notReady')} hint={t('notReadyHint')} /></div>
        <p><Link className={s.btn} href="/living/start">{t('nextSetup')}</Link></p>
      </div>
    )
  }
  const m = managerModel(row, wsr.ok ? (wsr.value as Workspace) : null, checks, month)
  const payments = ((recent.data ?? []) as Row[]).filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment').slice(0, 5)

  return (
    <div className={s.root}>
      <div className={s.header}>
        <div><h1 className={s.title}>{t('overview')}</h1><p className={s.sub}>{t('asOf', { date: new Date(`${String(row.today).slice(0, 10)}T00:00:00`).toLocaleDateString(loc, { day: 'numeric', month: 'long', year: 'numeric' }) })}</p></div>
        <Link className={s.btnQuiet} href="/living/finance/dashboard">{t('fullDashboard')}</Link>
      </div>

      <section className={s.section} aria-labelledby="attn-h" style={{ marginTop: 0 }}>
        <div className={s.sectionHead}><h2 className={s.sectionTitle} id="attn-h">{t('attention')}</h2></div>
        {m.attention.length === 0 ? <p className={d.note} style={{ marginTop: 0 }}><StatusBadge tone="ok">{t('allClear')}</StatusBadge></p> : (
          <ul className={d.attn}>
            {m.attention.map((a) => (
              <li key={a.key} data-tone={a.tone}>
                <span id={`attn-${a.key}`}>{t(a.text, { ...a.vars, month: monthName, amount: a.key === 'overdue' ? formatCurrency(Number(row.overdue_outstanding ?? 0)) : '' })}</span>
                <Link href={a.href} aria-describedby={`attn-${a.key}`}>{t('open')}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${d.card} ${d.next}`} aria-labelledby="next-h">
        <div><h2 id="next-h" style={{ marginBottom: '0.25rem' }}>{t('nextStep')}</h2><p>{t(m.next.text, { month: monthName })}</p></div>
        {m.next.href ? <Link className={s.btn} href={m.next.href}>{t('open')}</Link> : null}
      </section>

      <div className={d.grid2} style={{ marginTop: '1.5rem' }}>
        <section className={d.card} aria-labelledby="col-h">
          <h2 id="col-h">{t('collection', { month: monthName })}</h2>
          {m.collection.pct === null ? <p className={d.note} style={{ marginTop: 0 }}>{t('noBilledYet')}</p> : (
            <Meter pct={m.collection.pct} label={<>{t('collectedPct', { pct: m.collection.pct })} · {t('collectedOf', { collected: formatCurrency(m.collection.collected), billed: formatCurrency(m.collection.billed) })}</>} />
          )}
          <div className={d.figures} style={{ marginTop: '0.75rem' }}>
            <div className={d.figure}><span>{t('stillToCollect')}</span><strong><Money value={m.collection.toCollect} /></strong></div>
            <div className={d.figure}><span>{t('earlierDues')}</span><strong><Money value={m.collection.earlier} /></strong></div>
          </div>
        </section>

        <section className={d.card} aria-labelledby="pos-h">
          <h2 id="pos-h">{t('position')}</h2>
          <h3 className={d.groupTitle}>{t('moneyHeld')}</h3>
          <div className={d.figures}>
            <div className={d.figure}><span>{t('bank')}</span><strong><Money value={m.money.bank} /></strong></div>
            <div className={d.figure}><span>{t('cash')}</span><strong><Money value={m.money.cash} /></strong></div>
          </div>
          <h3 className={d.groupTitle}>{t('aptOwes')}</h3>
          <div className={d.figures}>
            <div className={d.figure}><span>{t('vendors')}</span><strong><Money value={m.owes.vendors} /></strong></div>
            <div className={d.figure}><span>{t('reimbursements')}</span><strong><Money value={m.owes.reimbursements} /></strong></div>
            <div className={d.figure}><span>{t('advancesHeld')}</span><strong><Money value={m.owes.advances} /></strong></div>
          </div>
          <p className={d.note}>{t('positionNote')}</p>
        </section>
      </div>

      <section className={s.section} aria-labelledby="recent-h">
        <div className={s.sectionHead}><h2 className={s.sectionTitle} id="recent-h">{t('recent')}</h2><Link className={d.more} href="/living/finance/payments">{t('allPayments')}</Link></div>
        {payments.length === 0 ? <p className={d.note}>{t('noRecent')}</p> : (
          <ul className={`${d.list} ${d.card}`}>
            {payments.map((p) => (
              <li key={String(p.payment_id)}>
                <span>{t('flatNo', { no: String(p.flat_no ?? '') })} · <DateText value={String(p.paid_date).slice(0, 10)} locale={loc} />{p.status !== 'posted' ? <> <StatusBadge tone="neutral">{t('paymentReversed')}</StatusBadge></> : null}</span>
                <strong><Money value={p.amount} /></strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

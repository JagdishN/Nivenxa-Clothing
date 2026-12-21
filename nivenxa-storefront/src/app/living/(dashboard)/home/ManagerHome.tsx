import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { managerModel, type Row, type Workspace } from '@/lib/living/dashboard'
import { readSetup, setupChecks } from '@/lib/living/onboarding'
import { formatCurrency } from '@/lib/living/format'
import type { requireMembership } from '@/lib/living/auth'
import type { Lang } from '@/lib/living/i18n-shared'
import Link from 'next/link'
import { Card, ErrorState, Meter, Money, StatusBadge } from '../../_ui/ui'
import { ButtonLink } from '../../_ui/Button'
import type { IconName } from '../../_ui/Icon'
import Kit from '../../_ui/Kit'
import { PageTop, Stack } from '../../_ui/PageTop'
import SubjectIcon, { type Subject } from '../../_ui/SubjectIcon'
import { dayText, monthName, monthText } from '../../_ui/dates'
import { HOME } from '../../_ui/text/home'
import { translator } from '../../_ui/i18n'
import { monthParam } from '../finance/shared'
import { attentionRows, type AttentionRow } from './attention'
import s from './Overview.module.scss'
import { getApartmentToday } from '@/lib/living/today'

// The administrator's and treasurer's overview when the financial module is on. Four cards: where the money stands, how this month's collection
// is going, what needs attention (the next step first) and the latest payments. Every amount comes from biz_v_apartment_dashboard, the billing workspace and
// biz_v_resident_payments; managerModel() only chooses and orders. The full set of figures stays on the financial dashboard (Reports).
type Supabase = Awaited<ReturnType<typeof requireMembership>>['supabase']
type Apartment = Awaited<ReturnType<typeof requireMembership>>['apartment']

type Word = keyof typeof HOME
/** How an open item is shown: the icon of its subject, its subject, what is open (`one`: when it is a single one), its label and what its link does. */
const ITEM: Record<AttentionRow['text'], { subject: Subject; icon: IconName; title: Word; one?: Word; detail: Word; label: Word; action: Word }> = {
  aSetup: { subject: 'money', icon: 'home', title: 'sSetup', detail: 'dSetup', label: 'lToDo', action: 'doSetup' },
  aBillingFix: { subject: 'billing', icon: 'receipt', title: 'sBilling', one: 'dFixOne', detail: 'dFix', label: 'lToFix', action: 'doFix' },
  aBillingReady: { subject: 'billing', icon: 'receipt', title: 'sBilling', detail: 'dReady', label: 'lToDo', action: 'doPublish' },
  aBillingPrep: { subject: 'billing', icon: 'receipt', title: 'sBilling', detail: 'dPrep', label: 'lToDo', action: 'doPrepare' },
  aDecisions: { subject: 'approval', icon: 'clipboard', title: 'sApprovals', one: 'dDecisionOne', detail: 'dDecision', label: 'lWaiting', action: 'doReview' },
  aOverdue: { subject: 'billing', icon: 'receipt', title: 'sOverdue', one: 'dOverdueOne', detail: 'dOverdue', label: 'lOverdue', action: 'doAccounts' },
  aMeters: { subject: 'water', icon: 'drop', title: 'sMeters', one: 'dMeterOne', detail: 'dMeter', label: 'lToFix', action: 'doResolve' },
  collect: { subject: 'billing', icon: 'wallet', title: 'sCollect', detail: 'dCollect', label: 'lToDo', action: 'doCollect' },
}

export default async function ManagerHome({ supabase, apartment, lang }: { supabase: Supabase; apartment: Apartment; lang: Lang }) {
  const t = translator(HOME, lang)
  const month = monthParam(undefined, await getApartmentToday(supabase, apartment.id))
  const [dv, wsr, setup, recent] = await Promise.all([
    readView(supabase, 'apartmentDashboard', apartment.id),
    runOperation(supabase, 'apartment', apartment.id, 'billing/workspace', { month }, null),
    readSetup(supabase, apartment.id),
    supabase.from('biz_v_resident_payments').select('payment_id, flat_no, amount, paid_date, method, status').eq('apartment_id', apartment.id).order('paid_date', { ascending: false }).order('payment_id').limit(6),
  ])
  const checks = setupChecks(setup.st, setup.bills, apartment.flat_split)
  const row = dv.ok ? ((dv.value as Row[])[0] ?? null) : null
  const thisMonth = monthName(Number(month.slice(5, 7)), lang)

  if (!row) {
    // A new apartment whose records are not open yet: send the manager to Getting started instead of showing empty figures.
    return (
      <Kit>
        <PageTop title={t('overview')} />
        <Stack>
          <ErrorState title={t('notReady')} hint={t('notReadyHint')} />
          <div><ButtonLink kind="primary" href="/living/start">{t('doSetup')}</ButtonLink></div>
        </Stack>
      </Kit>
    )
  }
  const m = managerModel(row, wsr.ok ? (wsr.value as Workspace) : null, checks, month)
  const payments = ((recent.data ?? []) as Row[]).filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment').slice(0, 5)
  const open = attentionRows(m)
  const item = (a: AttentionRow) => {
    const x = ITEM[a.text], due = m.collection.toCollect > 0 // both amounts are the view's own
    const vars = { ...a.vars, month: thisMonth, amount: formatCurrency(a.text === 'collect' && due ? m.collection.toCollect : Number(row.overdue_outstanding ?? 0)) }
    const detail = a.text === 'collect' && !due ? 'dCollectOverdue' : x.one && a.vars.n === 1 ? x.one : x.detail
    return (
      <li key={a.text}><Link href={a.href} className={s.item}>
        <SubjectIcon subject={x.subject} name={x.icon} />
        <span><strong>{t(x.title, vars)}</strong> <small>{t(detail, vars)}</small></span>{' '}
        <span className={s.label}><StatusBadge tone="warn" plain>{t(x.label)}</StatusBadge></span>{' '}
        <span className={s.action}>{t(x.action)}</span>
      </Link></li>
    )
  }

  // the link of a heading: shorter on a phone, with the full wording as its name
  const more = (href: string, full: Word, short: Word, style = '') => <Link href={href} className={`${s.link} ${style}`} aria-label={t(full)}><span className={s.long}>{t(full)}</span><span className={s.short}>{t(short)}</span> →</Link>

  return (
    <Kit>
      <PageTop title={t('overview')} />

      <div className={s.cards}>
        <Card title={t('position')} line={t('todayIs', { date: dayText(row.today, lang) })} icon={['money', 'bank']} help={t('positionNote')} helpTitle={t('aboutFigures')}
          actions={more('/living/finance/dashboard', 'fullDashboard', 'dashboardShort')}>
          <div className={s.body}><dl className={s.figures}>
            <div><dt>{t('bank')}</dt><dd><Money value={m.money.bank} /></dd></div>
            <div><dt>{t('cash')}</dt><dd><Money value={m.money.cash} /></dd></div>
          </dl>
          <div className={s.below}>
            <h3>{t('aptOwes')}</h3>
            <dl className={s.small}>
              <div><dt>{t('vendors')}</dt><dd><Money value={m.owes.vendors} /></dd></div>
              <div><dt>{t('toRepay')}</dt><dd><Money value={m.owes.reimbursements} /></dd></div>
              <div><dt>{t('resAdvances')}</dt><dd><Money value={m.owes.advances} /></dd></div>
            </dl>
          </div></div>
        </Card>

        <Card title={t('collection', { month: monthText(month, lang, true) })} icon={['billing', 'wallet']}>
          <div className={s.body}><dl className={s.figures}>
            <div><dt>{t('stillToCollect')}</dt><dd><Money value={m.collection.toCollect} /></dd></div>
            <div><dt>{t('earlierDues')}</dt><dd><Money value={m.collection.earlier} /></dd></div>
          </dl>
          <div className={s.below}>
            {m.collection.pct !== null ? <Meter pct={m.collection.pct} label={<>{t('collectedPct', { pct: m.collection.pct })} · {t('collectedOf', { collected: formatCurrency(m.collection.collected), billed: formatCurrency(m.collection.billed) })}</>} />
              : m.billingState === 'published' ? <p>{t('noBilledYet')}</p>
              : <><h3>{t('noBills', { month: thisMonth })}</h3><p>{t('noBillsHint')}</p></>}
          </div></div>
        </Card>

        {open.length === 0 ? <Card title={t('attention')} icon={['attention', 'bell']}><p className={s.quiet}>{t('allClear')}</p></Card> : (
          <Card title={t('attention')} icon={['attention', 'bell']} actions={<span className={s.count}>{t('openN', { n: open.length })}</span>}>
            <ul className={s.rows}>{open.slice(0, 4).map(item)}</ul>
            {open.length > 4 ? <details className={s.more}><summary><span className={s.closed}>{t('showAll')}</span><span className={s.opened}>{t('showFewer')}</span></summary><ul className={s.rows}>{open.slice(4).map(item)}</ul></details> : null}
          </Card>
        )}

        <Card title={t('recent')} icon={['payment', 'card']} actions={more('/living/finance/payments', 'allPayments', 'viewAll', s.key)}>
          {payments.length === 0 ? <p className={s.quiet}>{t('noRecent')}</p> : (
            <ul className={`${s.rows} ${s.payments}`}>
              {payments.map((p) => (
                <li key={String(p.payment_id)}><div className={s.payment}>
                  <span className={s.flat}>{t('flatNo', { no: String(p.flat_no ?? '') })}</span>
                  <span className={s.day}>{dayText(p.paid_date, lang)}</span>
                  {p.status !== 'posted' ? <StatusBadge tone="neutral">{t('paymentReversed')}</StatusBadge> : null}
                  <strong><Money value={p.amount} /></strong>
                </div></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </Kit>
  )
}

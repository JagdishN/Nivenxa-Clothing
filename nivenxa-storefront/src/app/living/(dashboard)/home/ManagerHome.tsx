import { readView } from '@/lib/living/api/finance'
import { runOperation } from '@/lib/living/api/operations'
import { managerModel, type Row, type Workspace } from '@/lib/living/dashboard'
import { readSetup, setupChecks } from '@/lib/living/onboarding'
import { formatCurrency } from '@/lib/living/format'
import type { requireMembership } from '@/lib/living/auth'
import type { Lang } from '@/lib/living/i18n-shared'
import { Card, CardGrid, ErrorState, Meter, Money, Section, StatusBadge } from '../../_ui/ui'
import { ButtonLink } from '../../_ui/Button'
import Kit from '../../_ui/Kit'
import { Empty, PageTop, Stack } from '../../_ui/PageTop'
import { dayText, monthText } from '../../_ui/dates'
import { HOME } from '../../_ui/text/home'
import { translator } from '../../_ui/i18n'
import { monthParam } from '../finance/shared'
import d from './Dashboard.module.scss'
import { getApartmentToday } from '@/lib/living/today'

// The administrator's and treasurer's overview when the financial module is on. It answers four questions in order: what needs attention, what to do next,
// how this month's collection is going, and where the money stands. Every amount comes from biz_v_apartment_dashboard, the billing workspace and
// biz_v_resident_payments; managerModel() only chooses and orders. The full set of figures stays on the financial dashboard (Reports).
type Supabase = Awaited<ReturnType<typeof requireMembership>>['supabase']
type Apartment = Awaited<ReturnType<typeof requireMembership>>['apartment']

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
  const monthName = monthText(month, lang, true)

  if (!row) {
    // A new apartment whose records are not open yet: send the manager to Getting started instead of showing empty figures.
    return (
      <Kit>
        <PageTop title={t('overview')} />
        <Stack>
          <ErrorState title={t('notReady')} hint={t('notReadyHint')} />
          <div><ButtonLink kind="primary" href="/living/start">{t('nextSetup')}</ButtonLink></div>
        </Stack>
      </Kit>
    )
  }
  const m = managerModel(row, wsr.ok ? (wsr.value as Workspace) : null, checks, month)
  const payments = ((recent.data ?? []) as Row[]).filter((p) => p.method !== 'advance' && p.method !== 'reimbursement_adjustment').slice(0, 5)

  return (
    <Kit>
      <PageTop title={t('overview')} line={t('asOf', { date: dayText(row.today, lang) })}><ButtonLink href="/living/finance/dashboard">{t('fullDashboard')}</ButtonLink></PageTop>

      <Section title={t('attention')}>
        {m.attention.length === 0 ? <Card><p><StatusBadge tone="ok">{t('allClear')}</StatusBadge></p></Card> : (
          <ul className={d.attn}>
            {m.attention.map((a) => (
              <li key={a.key} data-tone={a.tone}>
                <span id={`attn-${a.key}`}>{t(a.text, { ...a.vars, month: monthName, amount: a.key === 'overdue' ? formatCurrency(Number(row.overdue_outstanding ?? 0)) : '' })}</span>
                <ButtonLink kind="text" href={a.href} aria-describedby={`attn-${a.key}`}>{t('open')}</ButtonLink>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Stack>
        <Card title={t('nextStep')} actions={m.next.href ? <ButtonLink kind="primary" href={m.next.href}>{t('open')}</ButtonLink> : null}><p>{t(m.next.text, { month: monthName })}</p></Card>

        <CardGrid>
          <Card title={t('collection', { month: monthName })}>
            {m.collection.pct === null ? <p className={d.note}>{t('noBilledYet')}</p> : (
              <Meter pct={m.collection.pct} label={<>{t('collectedPct', { pct: m.collection.pct })} · {t('collectedOf', { collected: formatCurrency(m.collection.collected), billed: formatCurrency(m.collection.billed) })}</>} />
            )}
            <div className={d.figures}>
            <div className={d.figure}><span>{t('stillToCollect')}</span><strong><Money value={m.collection.toCollect} /></strong></div>
            <div className={d.figure}><span>{t('earlierDues')}</span><strong><Money value={m.collection.earlier} /></strong></div>
            </div>
          </Card>

          <Card title={t('position')}>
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
          </Card>
        </CardGrid>

        <Section title={t('recent')} actions={<ButtonLink kind="text" href="/living/finance/payments">{t('allPayments')}</ButtonLink>}>
          {payments.length === 0 ? <Empty icon="wallet" text={t('noRecent')} /> : (
            <Card><ul className={d.list}>
              {payments.map((p) => (
                <li key={String(p.payment_id)}>
                  <span>{t('flatNo', { no: String(p.flat_no ?? '') })} · {dayText(p.paid_date, lang)}{p.status !== 'posted' ? <> <StatusBadge tone="neutral">{t('paymentReversed')}</StatusBadge></> : null}</span>
                  <strong><Money value={p.amount} /></strong>
                </li>
              ))}
            </ul></Card>
          )}
        </Section>
      </Stack>
    </Kit>
  )
}

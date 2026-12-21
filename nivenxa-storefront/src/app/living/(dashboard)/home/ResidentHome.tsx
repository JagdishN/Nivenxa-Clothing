import { readView } from '@/lib/living/api/finance'
import { residentModel, type AdjustmentLine, type Row } from '@/lib/living/dashboard'
import { formatCurrency } from '@/lib/living/format'
import type { requireMembership } from '@/lib/living/auth'
import type { Lang } from '@/lib/living/i18n-shared'
import { Card, CardGrid, ErrorState, Meter, Money, Section, StatusBadge } from '../../_ui/ui'
import { ButtonLink, Buttons } from '../../_ui/Button'
import Kit from '../../_ui/Kit'
import { Empty, PageTop, Stack } from '../../_ui/PageTop'
import { HowItWorks } from '../../_ui/SidePanel'
import Table from '../../_ui/Table'
import { dayText, monthText } from '../../_ui/dates'
import { HOME } from '../../_ui/text/home'
import { LOCALE, translator } from '../../_ui/i18n'
import s from '../../_ui/ui.module.scss'
import d from './Dashboard.module.scss'

// The resident's home when the financial module is on. Every amount is read from the authoritative views: biz_v_flat_money_summary (what is owed and held),
// biz_v_bill_adjustments (automatic advance and reimbursement adjustments, with the balance before and after each), biz_v_resident_payments and
// biz_v_my_notifications. The page adds nothing up; residentModel() only chooses lines. The apartment's name is already in the top bar, so it is not repeated.
type Supabase = Awaited<ReturnType<typeof requireMembership>>['supabase']

export default async function ResidentHome({ supabase, apartmentId, flatId, lang }: { supabase: Supabase; apartmentId: string; flatId: string; lang: Lang }) {
  const t = translator(HOME, lang)
  const [sv, av, pv, nv] = await Promise.all([
    readView(supabase, 'flatMoneySummary', apartmentId, { flat_id: flatId }),
    readView(supabase, 'billAdjustments', apartmentId, { flat_id: flatId }, { order: 'created_at' }),
    readView(supabase, 'paymentHistory', apartmentId, { flat_id: flatId }, { order: 'paid_date' }),
    readView(supabase, 'myNotifications', apartmentId, {}, { order: 'created_at' }),
  ])
  const sum = sv.ok ? ((sv.value as Row[])[0] ?? null) : null
  if (!sum) return <ErrorState title={t('notAvailable')} />
  const m = residentModel(sum, av.ok ? (av.value as Row[]) : [], pv.ok ? (pv.value as Row[]) : [])
  const notices = (nv.ok ? (nv.value as Row[]) : [])
    .filter((x) => !x.read_at || (x.needs_acknowledgement && !x.acknowledged_at))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 3)
  const dateStr = (x: string) => dayText(x, lang)
  const monthName = (k: string) => monthText(k, lang, true)
  const receiptHref = m.receipt ? `/api/v1/living/finance/apartments/${apartmentId}/export/receipt?receipt=${m.receipt.id}&format=pdf` : null
  const heldText = { advanceLeft: ['advanceLeft', 'advanceLeftHint'], reimbLeft: ['reimbLeft', 'reimbLeftHint'], deposits: ['deposits', 'depositsHint'], unapplied: ['unapplied', 'unappliedHint'] } as const
  const cur = m.current
  // The share of this bill already settled, for the bar's length only; the amounts beside it are the view's own.
  const settledPct = cur && cur.billed > 0 ? Math.max(0, Math.min(100, Math.round((cur.paidOrAdjusted / cur.billed) * 100))) : null

  return (
    <Kit>
      <PageTop title={t('flatTitle', { no: m.flatNo })} />

      <section className={d.hero} aria-labelledby="pay-h">
        <div>
          <p className={d.payLabel} id="pay-h">{t('payable')}</p>
          <p className={d.payAmount}><Money value={m.payable} /></p>
          <div className={d.payMeta}>
            {m.status.kind === 'overdue' ? <StatusBadge tone="warn">{t('overdueN', { n: m.status.n })}</StatusBadge>
              : m.status.kind === 'due' ? <StatusBadge tone="info">{t('dueBy', { date: dateStr(m.status.date) })}</StatusBadge>
              : <StatusBadge tone="ok">{t('nothingPayable')}</StatusBadge>}
            {m.lastPayment ? <span>{t('lastPayment', { amount: formatCurrency(m.lastPayment.amount), date: dateStr(m.lastPayment.date) })}</span> : null}
          </div>
          <Buttons>
            <ButtonLink kind="primary" href="/living/finance/my-bills">{t('myBills')}</ButtonLink>
            <ButtonLink href="/living/finance/payments">{t('myPayments')}</ButtonLink>
            <ButtonLink href="/living/finance/ledger">{t('accountHistory')}</ButtonLink>
          </Buttons>
        </div>

        <div>
          <h2>{t('breakdown')}</h2>
          {cur ? null : <p className={d.note}>{t('noBillYet')}</p>}
          <dl className={d.lines}>
            {cur ? (
              <>
                <div className={d.line}><dt>{t('monthBill', { month: monthName(cur.month) })}</dt><dd><Money value={cur.billed} /></dd></div>
                {cur.paidOrAdjusted !== 0 ? <div className={d.line}><dt>{t('paidForBill')}</dt><dd>−<Money value={cur.paidOrAdjusted} /></dd></div> : null}
                {cur.adjustments.map((a) => (
                  <div key={a.id} className={`${d.line} ${d.sub}`}><dt>{a.source === 'advance' ? t('ofWhichAdvance') : t('ofWhichReimb')}</dt><dd><Money value={a.amount} /></dd></div>
                ))}
                <div className={d.line}><dt>{t('stillOwedBill')}</dt><dd><Money value={cur.stillDue} /></dd></div>
              </>
            ) : null}
            {m.previous ? <div className={d.line}><dt>{t('earlierUnpaid', { n: m.previous.bills })}</dt><dd><Money value={m.previous.amount} /></dd></div> : null}
            {m.other !== null ? <div className={d.line}><dt>{m.other < 0 ? t('otherCredited') : t('otherOwed')}</dt><dd><Money value={m.other} /></dd></div> : null}
            <div className={d.total}><dt>{t('payable')}</dt><dd><Money value={m.payable} /></dd></div>
          </dl>
          {m.late !== null ? <p className={d.note}>{t('ofWhichLate')}: <Money value={m.late} /></p> : null}
          {cur && settledPct !== null ? <div style={{ marginTop: '0.75rem' }}><Meter pct={settledPct} label={<><Money value={cur.paidOrAdjusted} /> / <Money value={cur.billed} /> · {monthName(cur.month)}</>} /></div> : null}
        </div>
      </section>

      <Stack>
        <CardGrid>
          <Card title={t('balancesTitle')}>
            {m.held.length === 0 ? <p className={d.note}>{t('nothingHeld')}</p> : (
              <dl className={d.held}>
                {m.held.map((h) => <div key={h.key}><dt>{t(heldText[h.key][0])}<small>{t(heldText[h.key][1])}</small></dt><dd><Money value={h.amount} /></dd></div>)}
              </dl>
            )}
          </Card>
          <Card title={t('noticesTitle')} actions={<ButtonLink kind="text" href="/living/finance/notifications">{t('allNotifications')}</ButtonLink>}>
            {notices.length === 0 ? <p className={d.note}>{t('noNotices')}</p> : (
              <ul className={d.list}>
                {notices.map((x) => <li key={`${x.source}-${x.id}`}><span><strong>{String(x.title ?? '')}</strong>{x.needs_acknowledgement && !x.acknowledged_at ? <><br /><small>{t('needsAck')}</small></> : null}</span><small>{x.created_at ? new Date(String(x.created_at)).toLocaleDateString(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</small></li>)}
              </ul>
            )}
          </Card>
        </CardGrid>

        <Section title={t('adjTitle')} actions={<HowItWorks title={t('adjTitle')}><p>{t('adjHint')}</p></HowItWorks>}>
          <Table<AdjustmentLine>
            caption={t('adjTitle')}
            rows={m.adjustments}
            rowKey={(a) => a.id}
            empty={<Empty icon="wallet" text={t('noAdj')} />}
            columns={[
              { key: 'm', label: t('colMonth'), render: (a) => monthName(a.month) },
              { key: 'f', label: t('colFrom'), render: (a) => (a.source === 'advance' ? t('srcAdvance') : t('srcReimb')) },
              { key: 'o', label: t('colOpening'), numeric: true, render: (a) => <Money value={a.opening} /> },
              { key: 'a', label: t('colAdjusted'), numeric: true, part: 'amount', render: (a) => <Money value={a.amount} /> },
              { key: 'c', label: t('colClosing'), numeric: true, render: (a) => <Money value={a.closing} /> },
              { key: 'd', label: t('colDetail'), part: 'status', render: (a) => <>{a.reversed ? <StatusBadge tone="neutral">{t('reversed')}</StatusBadge> : <StatusBadge tone="ok">{t('applied')}</StatusBadge>}{a.detail ? <div className={s.sub}>{a.detail}</div> : null}</> },
            ]}
          />
        </Section>

        <Section title={t('paymentsTitle')} actions={receiptHref && m.receipt ? <ButtonLink file href={receiptHref}>{t('receipt', { no: m.receipt.no })}</ButtonLink> : null}>
          {m.payments.length === 0 ? <Empty icon="wallet" text={t('noPayments')} /> : (
            <Card><ul className={d.list}>
              {m.payments.map((p) => <li key={p.id}><span>{p.reversed ? t('paymentReversed') : t('paymentReceived')} · {dateStr(p.date)}</span><strong><Money value={p.amount} /></strong></li>)}
            </ul></Card>
          )}
          <p className={d.note}>{t('totalConfirmed', { amount: formatCurrency(m.totalConfirmed) })}</p>
        </Section>
      </Stack>
    </Kit>
  )
}

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { formatCurrency } from '@/lib/living/format'
import { getLang, makeT, LOCALE, type Key } from '@/lib/living/i18n'
import LanguagePicker from '../../LanguagePicker'
import { EmptyState, ErrorState, Money, PageHeader, StatusBadge, type Tone } from '../ui'
import s from '../ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// A resident's bills, month by month, from the published bills only: what each month charged (maintenance share, water, expense instalments, adjustments),
// what has been paid or credited against it, what is still owed and by when, and the meter readings behind the water charge. Nothing is worked out here;
// the database decides which flat a person may see. Managers have Monthly Billing instead.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const n = (x: unknown) => Number(x ?? 0)
const day = (x: unknown) => (x ? String(x).slice(0, 10) : '')
const STATUS: Record<string, [Tone, Key]> = { settled: ['ok', 'statusPaid'], overdue: ['bad', 'statusOverdue'], not_yet_due: ['info', 'statusNotDue'], no_due_date: ['neutral', 'statusUnpaid'] }
const KIND: Record<string, Key> = { recovery: 'kindRecovery', adjustment: 'kindAdjustment', water: 'kindWater' }

export default async function MyBillsPage() {
  const { supabase, apartment, membership } = await requireMembership()
  if (membership.role === 'admin' || membership.role === 'treasurer') redirect('/living/finance/billing')
  const lang = await getLang(), t = makeT(lang)
  const monthName = (x: unknown) => (x ? new Date(String(x).slice(0, 10) + 'T00:00:00').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' }) : '')
  const flatId = membership.flat_id
  if (!flatId) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('myBills')} /><EmptyState title={t('notLinked')} hint={t('askAdminLink')} /></div>
  const [dv, lv, rv] = await Promise.all([
    readView(supabase, 'billDues', apartment.id, { flat_id: flatId }, { all: true, order: 'billing_month' }),
    readView(supabase, 'billLines', apartment.id, { flat_id: flatId }, { all: true, order: 'billing_month' }),
    readView(supabase, 'waterReadings', apartment.id, { flat_id: flatId }, { all: true, order: 'month' }),
  ])
  if (!dv.ok || !lv.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('myBills')} /><ErrorState title={t('billsUnavailable')} hint={t('billsUnavailableHint')} /></div>
  const dues = dv.value as Row[], lines = lv.value as Row[], readings = (rv.ok ? rv.value : []) as Row[]
  const months = [...new Set(dues.map((d) => day(d.billing_month)))].sort().reverse()
  if (months.length === 0) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={t('myBills')} /><EmptyState title={t('noBillYet')} /></div>
  const owed = dues.reduce((a, d) => a + n(d.outstanding), 0)

  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <LanguagePicker current={lang} label={t('language')} />
      <PageHeader title={t('myBills')} sub={owed > 0 ? undefined : t('allPaid')}>
        <Link className={s.btnQuiet} href="/living/finance/ledger">{t('accountHistory')}</Link>
      </PageHeader>
      {owed > 0 ? <p><strong>{t('stillOwedOnBills', { amount: formatCurrency(owed) })}</strong></p> : null}
      {months.map((m, i) => {
        const md = dues.filter((d) => day(d.billing_month) === m)
        const ml = lines.filter((l) => day(l.billing_month) === m)
        const total = md.reduce((a, d) => a + n(d.total), 0), paid = md.reduce((a, d) => a + n(d.paid), 0), out = md.reduce((a, d) => a + n(d.outstanding), 0)
        const worst = md.find((d) => d.due_status === 'overdue') ?? md.find((d) => n(d.outstanding) > 0) ?? md[0]
        const [tone, lk] = STATUS[String(worst?.due_status)] ?? ['neutral', 'statusUnpaid']; const label = t(lk)
        const due = md.map((d) => day(d.due_date)).filter(Boolean).sort().pop()
        // the water charge of this bill is for its water period's month; its meter readings are for that same month
        const wm = ml.find((l) => l.period_kind === 'water')?.period_month
        const rd = wm ? readings.filter((r) => day(r.month) === day(wm)) : []
        return (
          <details key={m} open={i === 0} className={s.panel} style={{ marginBottom: '0.75rem' }}>
            <summary style={{ cursor: 'pointer', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
              <strong>{monthName(m)}</strong> <Money value={total} /> <StatusBadge tone={tone}>{label}</StatusBadge>
              {out > 0 && due ? <span className={s.sub}>{t('dueByShort', { date: due })}</span> : null}
            </summary>
            <div className={s.tableWrap} style={{ marginTop: '0.75rem' }}>
              <table className={s.table}>
                <caption className={s.sr}>{t('monthBill', { month: monthName(m) })}</caption>
                <thead><tr><th>{t('charge')}</th><th className={s.num}>{t('amount')}</th></tr></thead>
                <tbody>
                  {ml.map((l) => <tr key={String(l.item_id)}><td>{String(l.description)}{KIND[String(l.item_kind)] ? <div className={s.sub}>{t(KIND[String(l.item_kind)])}</div> : null}</td><td className={s.num}><Money value={l.amount} /></td></tr>)}
                  <tr><td><strong>{t('total')}</strong></td><td className={s.num}><strong><Money value={total} /></strong></td></tr>
                  {paid > 0 ? <tr><td>{t('paidOrCredited')}</td><td className={s.num}>−<Money value={paid} /></td></tr> : null}
                  <tr><td>{t('stillOwed')}</td><td className={s.num}><Money value={out} /></td></tr>
                </tbody>
              </table>
            </div>
            {rd.length > 0 ? (
              <p className={s.sub}>{t('waterMeters')}: {rd.map((r) => `${r.serial ? String(r.serial) + ': ' : ''}${n(r.opening)} → ${n(r.closing)}, ${n(r.consumption)} ${t('units')}${r.estimated ? ` (${t('estimated')})` : ''}`).join('; ')}</p>
            ) : null}
          </details>
        )
      })}
    </div>
  )
}

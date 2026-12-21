import { DataTable, EmptyState, ErrorState, Money, PageHeader, PermissionState } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import ChargeAdjust from './ChargeAdjust'
import { moneyCtx, type Row } from '../_money/kit'
import { LOCALE } from '@/app/living/_ui/i18n'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Charge adjustments: an extra charge or a credit for one flat in one published month, with a reason (biz_v_manual_adjustments shows what is paid and still owed on each).
export const dynamic = 'force-dynamic'

export default async function ChargesPage() {
  const { isManager, lang, t, get, flats } = await moneyCtx()
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'charges')} /><PermissionState title={t('managersOnly')} hint="" /></div>
  const [rows, periods] = await Promise.all([get('manualAdjustments'), get('periods')])
  const label = (m: unknown) => new Date(String(m).slice(0, 10) + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const open = (periods ?? []).filter((p) => p.status === 'published' || p.status === 'collection').sort((a, b) => String(b.month).localeCompare(String(a.month))).map((p) => ({ id: String(p.period_id), label: label(p.month) + (Number(p.seq ?? 1) > 1 ? ` (${String(p.seq)})` : '') }))
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'charges')} sub={t('chLead')} />
      <div className={s.toolbar}><Drawer label={t('newCharge')}><ChargeAdjust periods={open} flats={flats} /></Drawer></div>
      {rows === null ? <ErrorState title={t('notAvailable')} /> : <DataTable<Row> caption={t('chTitle')} rows={rows} rowKey={(x) => String(x.adjustment_id)} empty={<EmptyState title={t('noCharges')} />} columns={[
        { key: 'm', label: t('colMonth'), render: (x) => label(x.month) },
        { key: 'f', label: t('flat'), render: (x) => String(x.flat_no ?? '') },
        { key: 'k', label: t('colKind'), render: (x) => (x.direction === 'charge' ? t('dir_charge') : t('dir_credit')) },
        { key: 'r', label: t('reason'), render: (x) => String(x.reason ?? '') },
        { key: 'a', label: t('amount'), numeric: true, render: (x) => <Money value={x.amount} /> },
        { key: 's', label: t('colSettled'), numeric: true, render: (x) => (x.direction === 'charge' ? <Money value={x.settled} /> : '—') },
        { key: 'o', label: t('colOutstanding'), numeric: true, render: (x) => (x.direction === 'charge' ? <strong><Money value={x.outstanding} /></strong> : '—') },
      ]} />}
    </div>
  )
}

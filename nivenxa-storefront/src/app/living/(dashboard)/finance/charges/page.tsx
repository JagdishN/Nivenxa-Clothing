import { ErrorState, Money, PermissionState } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { ViewRow } from '@/app/living/_ui/Views'
import SplitButton from '@/app/living/_ui/SplitButton'
import ChargeAdjust from './ChargeAdjust'
import { moneyCtx, type Row } from '../_money/kit'
import { LOCALE } from '@/app/living/_ui/i18n'
import { Amount, FlatName, Kind, Two } from '../_money/look'
import { navTitle } from '@/app/living/_ui/nav'

// Charge adjustments: an extra charge or a credit for one flat in one published month, with a reason (biz_v_manual_adjustments shows what is paid and still owed on each).
// Look (Prompt P, no board of its own; it follows the Payments boards): with none yet, the shared empty state with Add a charge or credit as its button; otherwise that button at the
// right of the row below the tabs and the list in a card. The form opens in a side panel with Charge and Credit as radio cards.
export const dynamic = 'force-dynamic'

export default async function ChargesPage() {
  const { isManager, lang, t, get, flats } = await moneyCtx()
  const title = navTitle(lang, 'charges')
  if (!isManager) return <Kit><PageTop title={title} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const [rows, periods] = await Promise.all([get('manualAdjustments'), get('periods')])
  const label = (m: unknown) => new Date(String(m).slice(0, 10) + 'T00:00:00Z').toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const open = (periods ?? []).filter((p) => p.status === 'published' || p.status === 'collection').sort((a, b) => String(b.month).localeCompare(String(a.month))).map((p) => ({ id: String(p.period_id), label: label(p.month) + (Number(p.seq ?? 1) > 1 ? ` (${String(p.seq)})` : '') }))
  const add = <SplitButton actions={[{ id: 'add', label: t('newCharge'), icon: 'plus', sub: t('chSub'), content: <ChargeAdjust periods={open} flats={flats} /> }]} />
  const none = rows !== null && rows.length === 0
  return (
    <Kit>
      <PageTop title={title} helpInHead help={<p>{t('chLead')}</p>} />
      {none ? null : <ViewRow actions={add}><span /></ViewRow>}
      {rows === null ? <ErrorState title={t('notAvailable')} /> : none ? <Card><Empty icon="sliders" title={t('noCharges')} text={t('chLead')} action={add} /></Card> : <Card>
        <Table<Row> plain caption={t('chTitle')} rows={rows} rowKey={(x) => String(x.adjustment_id)} columns={[
          { key: 'm', label: t('colMonth'), render: (x) => label(x.month) },
          { key: 'f', label: t('flat'), part: 'name', render: (x) => <FlatName label={t('flat')} no={x.flat_no} /> },
          { key: 'k', label: t('colKind'), render: (x) => <Kind tone={x.direction === 'charge' ? 'tag' : 'have'}>{x.direction === 'charge' ? t('dir_charge') : t('dir_credit')}</Kind> },
          { key: 'r', label: t('reason'), render: (x) => <Two top={String(x.reason ?? '')} /> },
          { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
          { key: 's', label: t('colSettled'), numeric: true, render: (x) => (x.direction === 'charge' ? <Amount value={x.settled} /> : <Amount value={null} />) },
          { key: 'o', label: t('colOutstanding'), numeric: true, render: (x) => (x.direction === 'charge' ? <Amount value={x.outstanding} tone="due" strong /> : <Amount value={null} />) },
        ]} />
      </Card>}
    </Kit>
  )
}

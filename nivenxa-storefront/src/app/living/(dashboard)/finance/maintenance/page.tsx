import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness } from '@/lib/living/api/operations'
import { getLang } from '@/lib/living/i18n'
import { formatCurrency } from '@/lib/living/format'
import { getFlatNumbers } from '@/lib/living/queries'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { BILLING } from '@/app/living/_ui/text/billing'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import { Card, ErrorState, Money, Notice, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import HeaderMonth from '@/app/living/_ui/HeaderMonth'
import Choices from '@/app/living/_ui/Choices'
import DetailsCard, { DetailsItem, DetailsRows } from '@/app/living/_ui/DetailsCard'
import Table from '@/app/living/_ui/Table'
import { CheckList, Due, FitPage, Grow, StepCard, StepCards, ViewRow } from '@/app/living/_ui/Views'
import { monthText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import MoreActions, { type MoreAction } from '../MoreActions'
import { explainInputs, monthKey, monthParam, readinessItems, type ReadinessResult } from '../shared'
import s from '@/app/living/_ui/ui.module.scss'
import { systemLabel } from '@/lib/living/systemText'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Maintenance for one month: a switch "This month | Collection | History" (docs/living-ui-rules.md, Views of a page). This month shows where the charges, the bills and publication stand, each with a link to
// its step of Prepare bills, the points to check, and each flat's bill and why in a closed Details card. The old addresses of This month (tab=readiness, calculation, preview) open it. Its actions are in
// More actions: calculate first; after a line, publish, close and the supplementary bill. Every amount is the database's; this page formats and explains.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
type K = keyof typeof MAINT
const BASE = '/living/finance/maintenance'
const PB = '/living/finance/billing'
const ST_TONE: Record<string, Tone> = { draft: 'wait', calculated: 'wait', published: 'ok', collection: 'info', closed: 'neutral' }

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment, switched } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(), t = translator(MAINT, lang), b = translator(BILLING, lang), x = translator(TABS, lang)
  const month = monthParam(sp.month, today), mk = monthKey(month)
  const tab = ['readiness', 'calculation', 'preview', 'collection', 'history'].includes(String(sp.tab)) ? String(sp.tab) : 'readiness'
  // This month is the old Ready?, Charges and Bills views together
  const view = tab === 'collection' || tab === 'history' ? tab : 'readiness'
  const rd = await readiness(supabase, 'maintenance', apartment.id, month)
  const get = async (v: FinanceViewName, f: Record<string, string> = {}) => { const r = await readView(supabase, v, apartment.id, f); return r.ok ? (r.value as Row[]) : [] }
  const periods = await get('periods')
  const top = <PageTop title={navTitle(lang, 'maintenance')} help={<>{t('sub')} {t('waterSeparate')}</>} month={<HeaderMonth href={`${BASE}?tab=${tab}&month=`} month={mk} current={monthKey(today)} known={periods.map((p) => monthKey(String(p.month ?? '')))} />} />
  if (!rd.ok) return <Kit>{top}<ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /></Kit>
  const r = rd.value as ReadinessResult
  const pid = r.period_id
  const [charges, preview, bills, flats] = await Promise.all([pid ? get('charges', { period_id: pid }) : [], pid ? get('billPreview', { period_id: pid }) : [], view === 'collection' ? get('bills', { month }) : [], view === 'readiness' ? getFlatNumbers(supabase, apartment.id, switched) : []])
  const A = `apartments/${apartment.id}/ops/maintenance`, editable = r.period_status === 'draft' || r.period_status === 'calculated'
  const byFlat = new Map<string, Row[]>(); for (const row of preview) { const k = String(row.flat_no); byFlat.set(k, [...(byFlat.get(k) ?? []), row]) }
  // the bill total of each flat is the database's (bill_total on every line of that flat); adding the flats' totals gives the month's total
  const previewTotal = [...byFlat.values()].reduce((a, rows) => a + Number(rows[0]?.bill_total ?? 0), 0)
  const stLabel = (st: string | null) => (st && (`st_${st}` as K) in MAINT ? t(`st_${st}` as K) : String(st ?? ''))
  const method = (m: unknown) => ((`m_${m}` as K) in MAINT ? t(`m_${m}` as K) : String(m ?? ''))
  const billState = (bl: Row): [Tone, string] => { const out = Number(bl.outstanding); return out <= 0 ? ['ok', t('paid')] : Number(bl.paid) > 0 ? ['warn', t('partPaid')] : ['warn', t('unpaid')] }
  const published = r.period_status === 'published' || r.period_status === 'collection' || r.period_status === 'closed'

  // the view's action: with no period yet, opening it is the main button; afterwards everything is under More actions (each keeps its confirmation, and its key where it has one)
  const more: MoreAction[] = pid ? [
    ...(editable ? [{ id: 'calculate', label: r.period_status === 'calculated' ? x('recalcMaintOnly') : x('calcMaintOnly'), path: `periods/${pid}/ops/period/calculate` }] : []),
    ...(editable && byFlat.size > 0 ? [{ id: 'publish', label: x('publishMaintOnly'), path: `periods/${pid}/publish`, needsKey: true, confirm: t('publishConfirm') }] : []),
    ...(r.period_status === 'published' || r.period_status === 'collection' ? [{ id: 'close', label: t('closePeriod'), path: `periods/${pid}/ops/period/set-status`, body: { status: 'closed' }, confirm: t('closeConfirm') }] : []),
    { id: 'supplementary', label: t('supplementary'), content: <><p className={s.sub}>{t('supplementaryHint')}</p><OpForm path={`${A}/open-period`} submit={t('supplementaryBtn')} fixed={{ month, supplementary: true }} fields={[]} compact /></> },
  ] : []
  // everyday actions first; a line before the first of those that publish or close
  const second = more.findIndex((a) => a.id !== 'calculate'); if (second > 0) more[second] = { ...more[second], divider: true }
  const actions = view !== 'readiness' ? null : pid === null ? <ActionButton path={`${A}/open-period`} body={{ month }} label={t('openPeriod')} /> : <MoreActions label={x('moreActions')} actions={more} />

  let content: React.ReactNode = null
  if (view === 'readiness') {
    const href = (k: string) => `${PB}?step=${k}&month=${mk}`
    const shared = charges.reduce((a, c) => a + Number(c.total_amount ?? 0), 0)
    const ways = [...new Set(charges.map((c) => String(c.method)))]
    const checks = readinessItems(r, month, lang)
    content = <FitPage>
      <StepCards>
        <StepCard icon={['billing', 'receipt']} title={b('charges')} line={x('chargesLine')} badge={<StatusBadge tone="neutral" plain>{charges.length === 0 ? b('noCharges') : charges.length === 1 ? x('chargeOne') : x('chargeMany', { n: charges.length })}</StatusBadge>}
          label={ways.length === 1 ? method(ways[0]) : ways.length > 1 ? x('severalWays') : x('noChargesYet')} value={<Money value={shared} />} href={href('common_maintenance')} link={x('openStep', { n: 1 })} linkLabel={x('openStepOf', { n: 1, name: b('s_common_maintenance') })} />
        <StepCard icon={['other', 'calculator']} title={x('billsT')} line={x('billsLine')} badge={<StatusBadge tone={r.period_status === 'draft' || !pid ? 'neutral' : 'ok'} mark={r.period_status === 'draft' || !pid ? 'wait' : undefined}>{!pid || r.period_status === 'draft' ? b('stNotCalculated') : r.period_status === 'calculated' ? b('stCalculated') : stLabel(r.period_status)}</StatusBadge>}
          label={x('toBeBilled')} value={x('nFlats', { n: byFlat.size || flats.length })} href={href('calculate')} link={x('openStep', { n: 4 })} linkLabel={x('openStepOf', { n: 4, name: b('s_calculate') })} />
        <StepCard icon={['other', 'send']} title={x('publishT')} line={x('publishLine')} badge={r.period_status ? <StatusBadge tone={ST_TONE[r.period_status] ?? 'neutral'}>{stLabel(r.period_status)}</StatusBadge> : undefined}
          label={x('seeAfter')} value={published ? b('stPublished') : x('notPublished')} href={href('review')} link={x('openStep', { n: 5 })} linkLabel={x('openStepOf', { n: 5, name: b('s_review') })} />
      </StepCards>
      <Grow><Card icon={['attention', 'bell']} title={b('toCheck')} actions={checks.length ? <StatusBadge tone="warn" plain>{checks.length === 1 ? b('itemOne') : b('itemMany', { n: checks.length })}</StatusBadge> : undefined}>
        <CheckList items={checks} empty={x('nothingToCheck')} />
      </Card></Grow>
      <DetailsCard icon={['billing', 'clipboard']} title={x('detailsFor', { month: monthText(month, lang, true) })} summary={byFlat.size ? x('maintDetailsLine', { n: byFlat.size, total: formatCurrency(previewTotal) }) : t('noPreview')}>
        {byFlat.size === 0 ? <p className={s.sub}>{t('noPreview')}</p> : [...byFlat.entries()].map(([flat, rows]) => (
          <DetailsItem key={flat} name={t('flatBill', { flat })} amount={<Money value={rows[0]?.bill_total} />}>
            <DetailsRows><Table plain caption={t('whyCharged', { flat })} rows={rows} rowKey={(row) => `${flat}-${String(row.description)}-${String(row.amount)}`} columns={[
              { key: 'i', label: t('colItem'), render: (row) => systemLabel(String(row.description ?? ''), lang) },
              { key: 'k', label: t('colType'), render: (row) => (row.item_kind === 'recovery' ? t('kindRecovery') : t('kindRegular')) },
              { key: 'a', label: t('colAmount'), numeric: true, part: 'amount', render: (row) => <Money value={row.amount} /> },
              ...(rows.some((row) => explainInputs(row.inputs, lang)) ? [{ key: 'h', label: t('colHow'), render: (row: (typeof rows)[number]) => <span className={s.sub}>{explainInputs(row.inputs, lang)}</span> }] : []),   // left out when empty in every row
            ]} /></DetailsRows>
          </DetailsItem>))}
      </DetailsCard>
    </FitPage>
  } else if (view === 'collection') {
    content = <Card icon={['payment', 'wallet']} title={t('tabCollection')}>
      <Table plain caption={t('tabCollection')} rows={bills} rowKey={(bl) => String(bl.bill_id)} empty={<Empty icon="receipt" text={t('noBills')} />} columns={[
        { key: 'f', label: t('colFlat'), render: (bl) => <>{String(bl.flat_no)}<div className={s.sub}>{bl.period_kind === 'water' ? t('water') : t('maintenance')}</div></> },
        { key: 'b', label: t('colBilled'), numeric: true, render: (bl) => <Money value={bl.total} /> },
        { key: 'p', label: t('colPaid'), numeric: true, render: (bl) => <Money value={bl.paid} /> },
        { key: 'o', label: t('colOutstanding'), numeric: true, part: 'amount', render: (bl) => Number(bl.outstanding) > 0 ? <Due><Money value={bl.outstanding} /></Due> : <Money value={bl.outstanding} /> },
        { key: 's', label: t('status'), part: 'status', render: (bl) => { const [tone, l] = billState(bl); return <StatusBadge tone={tone}>{l}</StatusBadge> } },
      ]} />
      <Notice>{t('paymentsNote')}</Notice>
    </Card>
  } else {
    content = <Card icon={['other', 'history']} title={t('tabHistory')}>
      <Table plain caption={t('tabHistory')} rows={periods} rowKey={(p) => String(p.period_id)} empty={<Empty icon="history" text={t('noPeriods')} />} columns={[
        { key: 'm', label: t('colMonth'), render: (p) => <>{monthText(p.month, lang)}{Number(p.seq) > 1 ? <span className={s.sub}> ({t('suppN', { n: String(Number(p.seq) - 1) })})</span> : null}</> },
        { key: 's', label: t('status'), part: 'status', render: (p) => <StatusBadge tone={ST_TONE[String(p.status)] ?? 'neutral'}>{stLabel(String(p.status))}</StatusBadge> },
        { key: 'r', label: t('colRegular'), numeric: true, part: 'amount', render: (p) => <Money value={p.regular_billed} /> },
        { key: 'c', label: t('colRecovery'), numeric: true, render: (p) => <Money value={p.recovery_billed} /> },
        { key: 'n', label: t('colFlats'), numeric: true, render: (p) => String(p.flats_billed ?? 0) },
      ]} />
    </Card>
  }

  return (
    <Kit>
      {top}
      <ViewRow actions={actions}>
        <Choices label={x('maintViews')} options={[{ id: 'readiness', label: x('thisMonth') }, { id: 'collection', label: t('tabCollection') }, { id: 'history', label: t('tabHistory') }].map((o) => ({ ...o, href: `${BASE}?tab=${o.id}&month=${mk}` }))} active={view} />
      </ViewRow>
      {content}
    </Kit>
  )
}

import type { ReactNode } from 'react'
import { requireMembership } from '@/lib/living/auth'
import { readView, type FinanceViewName } from '@/lib/living/api/finance'
import { readiness } from '@/lib/living/api/operations'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { MAINT } from '@/app/living/_ui/text/maintenance'
import { Card, ErrorState, Money, Notice, Section, StatCard, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { ButtonLink } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import { HowItWorks } from '@/app/living/_ui/SidePanel'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { MonthPicker, Readiness, Tabs, explainInputs, monthParam, type ReadinessResult } from '../shared'
import s from '@/app/living/_ui/ui.module.scss'
import { systemLabel } from '@/lib/living/systemText'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Maintenance in detail for one month: what is ready, the charges, each flat's bill and why, collection and history. Every amount is the database's; this page formats and explains.
// Monthly billing (/living/finance/billing) is the usual place to calculate and publish maintenance and water together; this page is the maintenance-only view.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
type K = keyof typeof MAINT
const BASE = '/living/finance/maintenance'
const METHODS = ['equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid'] as const
const ST_TONE: Record<string, Tone> = { draft: 'warn', calculated: 'warn', published: 'ok', collection: 'info', closed: 'neutral' }

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(), t = translator(MAINT, lang)
  const TABS = [{ id: 'readiness', label: t('tabReadiness') }, { id: 'calculation', label: t('tabCalculation') }, { id: 'preview', label: t('tabPreview') }, { id: 'collection', label: t('tabCollection') }, { id: 'history', label: t('tabHistory') }]
  const month = monthParam(sp.month, today), tab = TABS.some((x) => x.id === sp.tab) ? String(sp.tab) : 'readiness'
  const top = (left?: ReactNode) => <PageTop title={navTitle(lang, 'maintenance')} help={t('sub')} left={left}><ButtonLink href={`/living/finance/billing?month=${month.slice(0, 7)}`}>{t('toMonthly')}</ButtonLink></PageTop>
  const rd = await readiness(supabase, 'maintenance', apartment.id, month)
  if (!rd.ok) return <Kit>{top()}<ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /></Kit>
  const r = rd.value as ReadinessResult
  const get = async (v: FinanceViewName, f: Record<string, string> = {}) => { const x = await readView(supabase, v, apartment.id, f); return x.ok ? (x.value as Row[]) : [] }
  const pid = r.period_id
  const [charges, preview, bills, periods] = await Promise.all([pid ? get('charges', { period_id: pid }) : [], pid ? get('billPreview', { period_id: pid }) : [], get('bills', { month }), get('periods')])
  const A = `apartments/${apartment.id}/ops/maintenance`, editable = r.period_status === 'draft' || r.period_status === 'calculated'
  const byFlat = new Map<string, Row[]>(); for (const row of preview) { const k = String(row.flat_no); byFlat.set(k, [...(byFlat.get(k) ?? []), row]) }
  // the bill total of each flat is the database's (bill_total on every line of that flat); adding the flats' totals gives the month's total for the cards
  const previewTotal = [...byFlat.values()].reduce((a, rows) => a + Number(rows[0]?.bill_total ?? 0), 0)
  const stLabel = (st: string | null) => (st && (`st_${st}` as K) in MAINT ? t(`st_${st}` as K) : String(st ?? ''))
  const method = (m: unknown) => ((`m_${m}` as K) in MAINT ? t(`m_${m}` as K) : String(m ?? ''))
  const how = (inputs: unknown) => explainInputs(inputs, lang)
  const billState = (b: Row): [Tone, string] => { const out = Number(b.outstanding); return out <= 0 ? ['ok', t('paid')] : Number(b.paid) > 0 ? ['warn', t('partPaid')] : ['warn', t('unpaid')] }

  return (
    <Kit>
      {top(<MonthPicker base={BASE} tab={tab} month={month} today={today} known={periods.map((p) => p.month)} />)}
      <Tabs base={BASE} month={month} active={tab} tabs={TABS} lang={lang} />

      {tab === 'readiness' ? <Stack sides>
        <Readiness r={r} month={month} lang={lang}>{pid === null ? <div className={s.actions}><ActionButton path={`${A}/open-period`} body={{ month }} label={t('openPeriod')} /></div> : null}</Readiness>
        {r.period_status ? <Card title={t('period')}><p><StatusBadge tone={ST_TONE[r.period_status] ?? 'neutral'}>{stLabel(r.period_status)}</StatusBadge></p><p className={s.sub}>{t('waterSeparate')}</p></Card> : null}
      </Stack> : null}

      {tab === 'calculation' ? <Stack sides>
        <div>
          {pid === null ? <Empty icon="receipt" text={t('openFirst')} action={<ActionButton path={`${A}/open-period`} body={{ month }} label={t('openPeriod')} />} /> : <Section title={t('charges')} actions={<HowItWorks title={t('charges')}><p>{t('noChargesHint')}</p></HowItWorks>}>
            <Table caption={t('charges')} rows={charges} rowKey={(c) => String(c.id)} empty={<Empty icon="receipt" text={t('noCharges')} />} columns={[
              { key: 'd', label: t('colDescription'), render: (c) => systemLabel(String(c.description ?? ''), lang) },
              { key: 'm', label: t('colShared'), render: (c) => method(c.method) },
              { key: 'a', label: t('colAmount'), numeric: true, part: 'amount', render: (c) => (c.total_amount !== null ? <Money value={c.total_amount} /> : '—') },
              { key: 'x', label: t('actions'), render: (c) => (editable ? <ActionButton danger path={`periods/${pid}/ops/period/remove-charge`} body={{ chargeId: c.id }} label={t('remove')} confirm={t('removeConfirm', { name: String(c.description ?? '') })} /> : null) },
            ]} />
            {editable ? <div className={s.actions}><ActionButton path={`periods/${pid}/ops/period/calculate`} label={r.period_status === 'calculated' ? t('recalculate') : t('calculate')} quiet={!r.ready} /></div> : null}
            {!r.ready ? <p className={s.sub}>{t('refusedNote')}</p> : null}
          </Section>}
        </div>
        {pid && editable ? <OpForm title={t('addCharge')} path={`periods/${pid}/ops/period/set-charge`} submit={t('addChargeBtn')} fields={[
          { name: 'description', label: t('colDescription'), required: true },
          { name: 'method', label: t('colShared'), type: 'select', required: true, options: METHODS.map((m) => ({ value: m, label: method(m) })) },
          { name: 'total', label: t('fTotal'), type: 'number' }, { name: 'amountPerFlat', label: t('fPerFlat'), type: 'number' }, { name: 'equalShare', label: t('fEqualPart'), type: 'number' }]} /> : null}
      </Stack> : null}

      {tab === 'preview' ? <Stack>
        {byFlat.size === 0 ? <Empty icon="receipt" text={t('noPreview')} action={<ButtonLink href={`${BASE}?tab=calculation&month=${month.slice(0, 7)}`}>{t('tabCalculation')}</ButtonLink>} /> : <>
          <div className={s.cards}><StatCard label={t('flats')} value={byFlat.size} /><StatCard label={t('allBills')} value={<Money value={previewTotal} />} /><StatCard label={t('status')} value={<StatusBadge tone={editable ? 'warn' : 'ok'}>{editable ? t('draft') : stLabel(r.period_status)}</StatusBadge>} /></div>
          {[...byFlat.entries()].map(([flat, rows]) => (
            <details key={flat} className={s.panel}>
              <summary style={{ cursor: 'pointer' }}><strong>{t('flatBill', { flat })}</strong> · <Money value={rows[0]?.bill_total} /></summary>
              <Table caption={t('whyCharged', { flat })} rows={rows} rowKey={(x) => `${flat}-${String(x.description)}-${String(x.amount)}`} columns={[
                { key: 'i', label: t('colItem'), render: (x) => systemLabel(String(x.description ?? ''), lang) },
                { key: 'k', label: t('colType'), render: (x) => (x.item_kind === 'recovery' ? t('kindRecovery') : t('kindRegular')) },
                { key: 'a', label: t('colAmount'), numeric: true, part: 'amount', render: (x) => <Money value={x.amount} /> },
                { key: 'h', label: t('colHow'), render: (x) => <span className={s.sub}>{how(x.inputs)}</span> },
              ]} />
            </details>))}
          {pid && editable ? <div className={s.actions}><ActionButton needsKey path={`periods/${pid}/publish`} label={t('publish')} confirm={t('publishConfirm')} /></div> : null}
          {pid && (r.period_status === 'published' || r.period_status === 'collection') ? <div className={s.actions}><ActionButton quiet path={`periods/${pid}/ops/period/set-status`} body={{ status: 'closed' }} label={t('closePeriod')} confirm={t('closeConfirm')} /></div> : null}
        </>}
        <details className={s.panel}><summary style={{ cursor: 'pointer' }}><strong>{t('supplementary')}</strong></summary>
          <p className={s.sub}>{t('supplementaryHint')}</p>
          <OpForm path={`${A}/open-period`} submit={t('supplementaryBtn')} fixed={{ month, supplementary: true }} fields={[]} compact />
        </details>
      </Stack> : null}

      {tab === 'collection' ? <Stack>
        <Table caption={t('tabCollection')} rows={bills} rowKey={(b) => String(b.bill_id)} empty={<Empty icon="receipt" text={t('noBills')} />} columns={[
          { key: 'f', label: t('colFlat'), render: (b) => <>{String(b.flat_no)}<div className={s.sub}>{b.period_kind === 'water' ? t('water') : t('maintenance')}</div></> },
          { key: 'b', label: t('colBilled'), numeric: true, render: (b) => <Money value={b.total} /> },
          { key: 'p', label: t('colPaid'), numeric: true, render: (b) => <Money value={b.paid} /> },
          { key: 'o', label: t('colOutstanding'), numeric: true, part: 'amount', render: (b) => <Money value={b.outstanding} /> },
          { key: 's', label: t('status'), part: 'status', render: (b) => { const [tone, l] = billState(b); return <StatusBadge tone={tone}>{l}</StatusBadge> } },
        ]} />
        <Notice>{t('paymentsNote')}</Notice>
      </Stack> : null}

      {tab === 'history' ? <div>
        <Table caption={t('tabHistory')} rows={periods} rowKey={(p) => String(p.period_id)} empty={<Empty icon="history" text={t('noPeriods')} />} columns={[
          { key: 'm', label: t('colMonth'), render: (p) => <>{monthText(p.month, lang)}{Number(p.seq) > 1 ? <span className={s.sub}> ({t('suppN', { n: String(Number(p.seq) - 1) })})</span> : null}</> },
          { key: 's', label: t('status'), part: 'status', render: (p) => <StatusBadge tone={ST_TONE[String(p.status)] ?? 'neutral'}>{stLabel(String(p.status))}</StatusBadge> },
          { key: 'r', label: t('colRegular'), numeric: true, part: 'amount', render: (p) => <Money value={p.regular_billed} /> },
          { key: 'c', label: t('colRecovery'), numeric: true, render: (p) => <Money value={p.recovery_billed} /> },
          { key: 'n', label: t('colFlats'), numeric: true, render: (p) => String(p.flats_billed ?? 0) },
        ]} />
      </div> : null}
    </Kit>
  )
}

import { Card, ErrorState, Money, PermissionState, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import Choices from '@/app/living/_ui/Choices'
import { Due, InfoTile, InfoTiles, ViewRow } from '@/app/living/_ui/Views'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import v from './Late.module.scss'
import { Buttons } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop } from '@/app/living/_ui/PageTop'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import Drawer from '@/app/living/_ui/Drawer'
import { translator, type T } from '@/app/living/_ui/i18n'
import { LATE, lateReasonText } from '@/app/living/_ui/text/late'
import { runOperation } from '@/lib/living/api/operations'
import OpForm from '../OpForm'
import { moneyCtx, num, str, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Late charges (package 7f), bill disputes and due-date extensions. The rule is proposed and decided by a second person; charges are prepared, checked,
// then posted, and the database works each one out again at posting. Waivers and reversals are new entries; the corrections list is read-only (a stable function).
export const dynamic = 'force-dynamic'
type TL = T<typeof LATE>
const BASE = '/living/finance/late-charges'
const k = (t: TL, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof LATE; return key in LATE ? t(key) : String(v ?? '') }
const TONE: Record<string, Tone> = { waiting: 'wait', active: 'ok', rejected: 'bad', withdrawn: 'neutral', stale: 'neutral', proposed: 'info', posted: 'ok', nothing_due: 'neutral', open: 'warn', resolved: 'ok' }

export default async function LateChargesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, get, A, lang, money, supabase, apartment, on } = await moneyCtx()
  const t = translator(LATE, lang), tb = translator(TABS, lang)
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'lateCharges')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const tabs = (['charges', 'prepare', 'policy', 'disputes', 'corrections'] as const).map((id) => ({ id, label: t(`tab${id[0].toUpperCase()}${id.slice(1)}` as keyof typeof LATE) }))
  const tab = tabs.some((x) => x.id === str(sp.tab)) ? str(sp.tab) : 'charges'
  const policies = await get('lateChargePolicies')
  if (policies === null) return <Kit><PageTop title={navTitle(lang, 'lateCharges')} /><ErrorState title={t('notAvailable')} /></Kit>
  const flatText = (x: Row) => String(x.flat_no ?? '')
  // a percentage reads "2% of the unpaid amount" (not "2% per cent of …"); a fixed charge "₹50 fixed"
  const polText = (p: Row) => p.enabled === false ? t('polOff', { date: monthText(p.effective_from, lang) }) : t('polText', {
    date: monthText(p.effective_from, lang), amount: p.charge_type === 'percentage' ? `${num(p.rate)}%` : money(p.rate), type: p.charge_type === 'percentage' ? tb('ofUnpaid') : k(t, 'ty_', p.charge_type), frequency: k(t, 'fr_', p.frequency), grace: String(p.grace_days ?? 0), cap: p.cap != null ? t('capText', { cap: money(p.cap) }) : '' })
  // the switch of the five views (no month: the views are not of one month), with the view's main action on the right
  const row = (actions: React.ReactNode, body: React.ReactNode) => <>
    <ViewRow actions={actions}><Choices max={5} label={t('tabsLabel')} active={tab} options={tabs.map((o) => ({ ...o, href: `${BASE}?tab=${o.id}` }))} /></ViewRow>
    {body}
  </>
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'lateCharges')} help={t('lead')} helpInHead />
      {tab === 'charges' ? row(null, await Charges()) : tab === 'prepare' ? await Prepare() : tab === 'policy' ? Policy() : tab === 'disputes' ? await Disputes() : row(null, await Corrections())}
    </Kit>
  )

  async function Charges() {
    const rows = (await get('lateCharges', {}, 'posted_at')) ?? []
    return <Card icon={['billing', 'receipt']} title={t('tabCharges')}>
      <Table<Row> plain caption={t('tabCharges')} rows={[...rows].reverse().slice(0, 200)} rowKey={(x) => String(x.charge_id)} empty={<Empty icon="receipt" text={t('noCharges')} />} columns={[
        { key: 'f', label: t('colFlat'), render: flatText },
        { key: 'b', label: t('colBill'), render: (x) => monthText(x.original_month, lang) },
        { key: 'a', label: t('colAssess'), render: (x) => t('assessN', { n: String(x.assessment_no ?? ''), date: dayText(x.assessment_date, lang) }) },
        { key: 'c', label: t('colCharge'), numeric: true, render: (x) => <Money value={num(x.amount)} /> },
        { key: 'w', label: t('colWaived'), numeric: true, render: (x) => <Money value={num(x.waived) + num(x.reversed)} /> },
        { key: 'o', label: t('colOutstanding'), numeric: true, part: 'amount', render: (x) => (num(x.outstanding) > 0 ? <Due><Money value={num(x.outstanding)} /></Due> : <Money value={0} />) },
        { key: 'x', label: t('colActions'), render: (x) => num(x.outstanding) > 0 ? <Buttons>
          <Drawer quiet label={t('waive')} title={`${t('colFlat')} ${flatText(x)}`}><OpForm compact needsKey path={`${A}/late-charge/waive`} submit={t('waive')} fixed={{ chargeId: x.charge_id }} effect={t('waiveEffect', { amount: '{amount}', flat: flatText(x) })} fields={[{ name: 'amount', label: t('amount'), type: 'number', required: true, initial: String(num(x.outstanding)) }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer>
          <Drawer quiet label={t('reverse')} title={`${t('colFlat')} ${flatText(x)}`}><OpForm compact needsKey path={`${A}/late-charge/reverse`} submit={t('reverse')} fixed={{ chargeId: x.charge_id }} effect={t('reverseEffect', { amount: '{amount}', flat: flatText(x) })} fields={[{ name: 'amount', label: t('amount'), type: 'number', required: true, initial: String(num(x.outstanding)) }, { name: 'reason', label: t('reason'), required: true }]} /></Drawer>
        </Buttons> : null },
      ]} />
    </Card>
  }

  async function Prepare() {
    const all = (await get('lateChargeProposals', {}, 'as_of')) ?? []
    const lastBatch = all.length ? all[all.length - 1].batch_id : null
    const rows = all.filter((x) => x.batch_id === lastBatch)
    const ready = rows.filter((x) => x.status === 'proposed')
    const total = ready.reduce((a, x) => a + num(x.amount), 0)
    return row(<Buttons>
      <Drawer quiet={ready.length > 0} label={t('prepare')}><OpForm compact path={`${A}/late-charge/prepare`} submit={t('prepare')} effect={t('prepareEffect')} fields={[{ name: 'asOf', label: t('asOf'), type: 'date' }]} /></Drawer>
      {ready.length ? <Drawer label={t('postAll')}><OpForm compact path={`${A}/late-charge/post`} submit={t('postAll')} fixed={{ batchId: lastBatch }} effect={t('postEffect', { n: ready.length, amount: money(total) })} fields={[]} /></Drawer> : null}
    </Buttons>, <Card icon={['billing', 'calculator']} title={t('tabPrepare')}>
      {rows.length ? <p className={s.sub}>{t('preparedOn', { date: dayText(rows[0].as_of, lang) })}</p> : null}
      <Table<Row> plain caption={t('tabPrepare')} rows={rows} rowKey={(x) => String(x.proposal_id)} empty={<Empty icon="receipt" text={t('noProposals')} />} columns={[
        { key: 'f', label: t('colFlat'), render: flatText },
        { key: 'b', label: t('colBill'), render: (x) => monthText(x.original_month, lang) },
        { key: 'a', label: t('colAssess'), render: (x) => t('assessN', { n: String(x.assessment_no ?? ''), date: dayText(x.assessment_date, lang) }) },
        { key: 'u', label: t('colUnpaid'), numeric: true, render: (x) => <Money value={num(x.principal)} /> },
        { key: 'l', label: t('colLeftOut'), numeric: true, render: (x) => <><Money value={num(x.disputed) + num(x.fault_excluded)} />{x.review_reason ? <div className={s.sub}>{lateReasonText(x.review_reason, t)}</div> : null}</> },
        { key: 'c', label: t('colCharge'), numeric: true, part: 'amount', render: (x) => <Money value={num(x.amount)} /> },
        { key: 's', label: t('colStatus'), part: 'status', render: (x) => <StatusBadge tone={TONE[String(x.status)] ?? 'neutral'}>{k(t, 'pr_', x.status)}</StatusBadge> },
      ]} />
    </Card>)
  }

  function Policy() {
    const now = (policies ?? []).filter((p) => p.status === 'active').sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))[0]
    const list = policies ?? []
    const propose = <SidePanel kind="secondary" icon="plus" label={t('propose')}>
        <OpForm compact path={`${A}/late-charge/propose-policy`} submit={t('send')} effect={t('proposeEffect', { from: '{from}' })} fields={[
          { name: 'from', label: t('from'), type: 'month', required: true }, { name: 'enabled', label: t('enabled'), type: 'checkbox' },
          { name: 'type', label: t('type'), type: 'select', options: [{ value: 'fixed', label: t('ty_fixed') }, { value: 'percentage', label: t('ty_percentage') }] },
          { name: 'rate', label: t('rate'), type: 'number' }, { name: 'frequency', label: t('frequency'), type: 'select', options: [{ value: 'one_time', label: t('fr_one_time') }, { value: 'monthly', label: t('fr_monthly') }] },
          { name: 'graceDays', label: t('grace'), type: 'number' }, { name: 'cap', label: t('cap'), type: 'number' },
          { name: 'includeWater', label: t('includeWater'), type: 'checkbox' }, { name: 'includeInstalments', label: t('includeInst'), type: 'checkbox' }, { name: 'reason', label: t('reason'), required: true }]} />
      </SidePanel>
    return row(propose, <>
      <Card icon={['money', 'percent']} title={tb('ruleInForce')} actions={now ? <StatusBadge tone="ok">{k(t, 'ps_', 'active')}</StatusBadge> : undefined}>
        {now && now.enabled !== false ? <>
          <InfoTiles>
            <InfoTile label={tb('tCharge')} value={now.charge_type === 'percentage' ? tb('pctOfUnpaid', { r: num(now.rate) }) : money(now.rate)} />
            <InfoTile label={tb('tOften')} value={<span className={v.cap}>{k(t, 'fr_', now.frequency)}</span>} />
            <InfoTile label={tb('tGrace')} value={tb('nDays', { n: num(now.grace_days) })} />
            <InfoTile label={tb('tMost')} value={now.cap != null ? money(now.cap) : tb('noLimit')} />
          </InfoTiles>
          <p className={s.sub}>{tb('inForceFrom', { month: monthText(now.effective_from, lang, true) })}</p>
        </> : <p>{now ? polText(now) : t('polNone')}</p>}
      </Card>
      <Card icon={['other', 'history']} title={tb('ruleChanges')} line={tb('ruleChangesLine')}>
        <Table<Row> plain caption={tb('ruleChanges')} rows={list} rowKey={(p) => String(p.policy_id)} empty={<Empty icon="receipt" text={t('polNone')} />} columns={[
          { key: 'r', label: tb('ruleCol'), render: (p) => <>{polText(p)}<div className={s.sub}>{String(p.reason ?? '')}</div></> },
          { key: 'f', label: t('from'), render: (p) => monthText(p.effective_from, lang) },
          { key: 's', label: t('colStatus'), part: 'status', render: (p) => <><StatusBadge tone={TONE[String(p.status)] ?? 'neutral'}>{k(t, 'ps_', p.status)}</StatusBadge>{p.decision_note ? <div className={s.sub}>{String(p.decision_note)}</div> : null}</> },
          { key: 'x', label: t('colActions'), render: (p) => p.status === 'waiting' && p.i_can_decide ? <Buttons>
            <SidePanel label={t('approve')} title={`${t('approve')}: ${polText(p)}`}><OpForm compact path={`${A}/late-charge/decide-policy`} submit={t('approve')} fixed={{ policyId: p.policy_id, approve: true }} effect={t('decideEffect', { date: monthText(p.effective_from, lang) })} fields={[{ name: 'note', label: t('note') }]} /></SidePanel>
            <SidePanel kind="secondary" label={t('reject')} title={`${t('reject')}: ${polText(p)}`}><OpForm compact path={`${A}/late-charge/decide-policy`} submit={t('reject')} fixed={{ policyId: p.policy_id, approve: false }} effect={t('decideEffect', { date: monthText(p.effective_from, lang) })} fields={[{ name: 'note', label: t('note'), required: true }]} /></SidePanel>
          </Buttons> : null },
        ]} />
      </Card>
    </>)
  }

  async function Disputes() {
    const [disputes, bills] = await Promise.all([get('billDisputes', {}, 'raised_at'), get('bills', {}, 'month')])
    const billById = new Map((bills ?? []).map((b) => [String(b.bill_id), b]))
    const open = (bills ?? []).filter((b) => b.bill_status === 'published' || b.period_status === 'published').filter((b) => num(b.outstanding) > 0).slice(-300)
    const billOpts = open.map((b) => ({ value: String(b.bill_id), label: t('flatBill', { flat: String(b.flat_no), month: monthText(b.month, lang), amount: money(b.outstanding) }) }))
    return row(<SplitButton actions={[
      { id: 'raise', label: t('raise'), content: <OpForm compact path={`${A}/bill/dispute`} submit={t('raise')} effect={t('raiseEffect')} fields={[{ name: 'billId', label: t('bill'), type: 'select', required: true, options: billOpts }, { name: 'amount', label: t('dAmount'), type: 'number' }, { name: 'reason', label: t('dReason'), required: true }]} /> },
      { id: 'extend', label: t('extend'), content: <OpForm compact path={`${A}/bill/extend-due-date`} submit={t('extend')} effect={t('extendEffect', { newDueDate: '{newDueDate}' })} fields={[{ name: 'billId', label: t('bill'), type: 'select', required: true, options: billOpts }, { name: 'newDueDate', label: t('newDue'), type: 'date', required: true }, { name: 'reason', label: t('reason'), required: true }, { name: 'confirm', label: t('confirmBox'), type: 'checkbox' }]} /> },
    ]} />, <Card icon={['attention', 'alert']} title={t('tabDisputes')} help={t('dLead')}>
      <Table<Row> plain caption={t('tabDisputes')} rows={[...(disputes ?? [])].reverse()} rowKey={(x) => String(x.dispute_id)} empty={<Empty icon="receipt" text={t('noDisputes')} />} columns={[
        { key: 'b', label: t('bill'), render: (x) => { const b = billById.get(String(x.bill_id)); return b ? `${t('colFlat')} ${String(b.flat_no)} · ${monthText(b.month, lang)}` : '' } },
        { key: 'a', label: t('amount'), numeric: true, part: 'amount', render: (x) => (x.amount == null ? t('whole') : <Money value={num(x.amount)} />) },
        { key: 'r', label: t('dReason'), render: (x) => <>{String(x.reason ?? '')}<div className={s.sub}>{on(x.raised_at)}</div></> },
        { key: 's', label: t('colStatus'), part: 'status', render: (x) => <><StatusBadge tone={TONE[String(x.status)] ?? 'neutral'}>{k(t, 'ds_', x.status)}</StatusBadge>{x.resolution ? <div className={s.sub}>{String(x.resolution)}</div> : null}</> },
        { key: 'x', label: t('colActions'), render: (x) => x.status === 'open' ? <Drawer quiet label={t('resolve')}><OpForm compact path={`${A}/bill/resolve-dispute`} submit={t('resolve')} fixed={{ disputeId: x.dispute_id }} effect={t('resolveEffect')} fields={[{ name: 'resolution', label: t('resolution'), required: true }]} /></Drawer> : null },
      ]} />
    </Card>)
  }

  async function Corrections() {
    const r = await runOperation(supabase, 'apartment', apartment.id, 'late-charge/corrections', {}, null)   // a stable (read-only) database function
    const rows = r.ok && Array.isArray(r.value) ? (r.value as Row[]) : []
    const charges = new Map(((await get('lateCharges')) ?? []).map((c) => [String(c.charge_id), c]))
    return <Card icon={['other', 'clipboard']} title={t('tabCorrections')} help={t('corrLead')}>
      {!r.ok ? <ErrorState title={t('notAvailable')} /> : <Table<Row> plain caption={t('tabCorrections')} rows={rows} rowKey={(x) => String(x.charge_id)} empty={<Empty icon="receipt" text={t('noCorr')} />} columns={[
        { key: 'f', label: t('colFlat'), render: (x) => String(charges.get(String(x.charge_id))?.flat_no ?? '') },
        { key: 'b', label: t('colBill'), render: (x) => `${monthText(x.original_month, lang)} · ${dayText(x.assessment_date, lang)}` },
        { key: 'c', label: t('colCharged'), numeric: true, render: (x) => <Money value={num(x.charged)} /> },
        { key: 'o', label: t('colShould'), numeric: true, render: (x) => <Money value={num(x.should_be)} /> },
        { key: 'e', label: t('colExcess'), numeric: true, part: 'amount', render: (x) => <><Money value={num(x.excess)} /><div className={s.sub}>{lateReasonText(x.why, t)}</div></> },
        { key: 'x', label: t('colActions'), render: (x) => <Drawer quiet label={t('fixExcess')}><OpForm compact needsKey path={`${A}/late-charge/reverse`} submit={t('reverse')} fixed={{ chargeId: x.charge_id, amount: num(x.excess) }} effect={t('reverseEffect', { amount: money(x.excess), flat: String(charges.get(String(x.charge_id))?.flat_no ?? '') })} fields={[{ name: 'reason', label: t('reason'), required: true, initial: lateReasonText(x.why, t) }]} /></Drawer> },
      ]} />}
    </Card>
  }
}

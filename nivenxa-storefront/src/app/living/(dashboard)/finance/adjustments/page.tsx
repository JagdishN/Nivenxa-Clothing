import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { adjustmentLines, type AdjustmentLine, type Row } from '@/lib/living/dashboard'
import { Card, ErrorState, Money, Notice, StatusBadge } from '@/app/living/_ui/ui'
import { Buttons } from '@/app/living/_ui/Button'
import SidePanel from '@/app/living/_ui/SidePanel'
import { TABS } from '@/app/living/_ui/text/billingTabs'
import AdjustSwitch from './AdjustSwitch'
import v from './Adjustments.module.scss'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import { BILLING } from '@/app/living/_ui/text/billing'
import { translator } from '@/app/living/_ui/i18n'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import { monthParam } from '../shared'
import s from '@/app/living/_ui/ui.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

// Automatic adjustments (package 7e): whether publication applies advances and money owed to residents to their bills, and every adjustment made. The setting and its
// approval, the exclusions and the history all live in the database (biz_v_adjustment_settings, biz_v_bill_adjustments, biz_propose/decide_adjustment_policy,
// biz_set_adjustment_exclusion); this page shows them and offers the operations. It calculates nothing: before, applied and after are the recorded values.
export const dynamic = 'force-dynamic'

export default async function AdjustmentsPage() {
  const { supabase, apartment, switched } = await requireMembership(['admin', 'treasurer'])
  const today = await getApartmentToday(supabase, apartment.id)
  const lang = await getLang(), t = translator(BILLING, lang), x = translator(TABS, lang)
  const monthName = (m: unknown) => monthText(m, lang, true)
  const [sv, hv, flatRows] = await Promise.all([
    readView(supabase, 'adjustmentSettings', apartment.id, {}, { all: true, order: 'proposed_at' }),
    readView(supabase, 'billAdjustments', apartment.id, {}, { all: true, order: 'created_at' }),
    getFlatNumbers(supabase, apartment.id, switched, { unmergedOnly: true }),
  ])
  if (!sv.ok || !hv.ok) return <Kit><PageTop title={navTitle(lang, 'adjustments')} /><ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /></Kit>
  const settings = sv.value as Row[]
  const order = (p: unknown) => (p === 'advance_first' ? t('orderAdvFirst') : t('orderReimbFirst'))
  const thisMonth = monthParam(undefined, today).slice(0, 7) // the current month of the apartment
  // The setting in force is the approved one with the latest start on or before this month; approved ones starting later are shown as coming.
  const active = settings.filter((x) => x.status === 'active').sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))
  const current = active.find((x) => String(x.effective_from).slice(0, 7) <= thisMonth) ?? null
  const coming = active.filter((x) => String(x.effective_from).slice(0, 7) > thisMonth)
  const waiting = settings.filter((x) => x.status === 'waiting')
  const policyText = (x: Row) => (x.enabled ? t('policyOn', { month: monthName(x.effective_from), order: order(x.priority) }) : t('policyOffFrom', { month: monthName(x.effective_from) }))
  const flats = (flatRows ?? []) as { id: string; flat_no: string }[]
  const byAdj = new Map((hv.value as Row[]).map((r) => [String(r.adjustment_id), { flat: String(r.flat_no ?? ''), flatId: String(r.flat_id ?? ''), by: String(r.published_by_name ?? ''), txn: r.txn_id ? String(r.txn_id) : '' }]))
  const history = adjustmentLines(hv.value as Row[])
  const A = `apartments/${apartment.id}/ops`

  // The switch (owner decision, 22 Dec): flipping it opens the existing Propose a change form in a side panel, with the new state already chosen; nothing changes until another
  // manager approves. Leave a flat out is a link under the card that opens its own panel. The forms, their fields and their addresses are unchanged.
  const isOn = !!current?.enabled, pending = waiting.length > 0
  const propose = <>
    <OpForm path={`${A}/adjustment/propose-policy`} submit={x('sendForApproval')} closeAfter fields={[
      { name: 'from', label: t('fFrom'), type: 'month', required: true },
      { name: 'enabled', label: t('fEnabled'), type: 'checkbox', initial: isOn ? '' : 'true' },
      { name: 'priority', label: t('fPriority'), type: 'select', required: true, initial: 'reimbursement_first', options: [{ value: 'reimbursement_first', label: t('pr_reimbursement_first') }, { value: 'advance_first', label: t('pr_advance_first') }] },
      { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
    ]} />
    <p className={s.sub}>{t('proposeNote')}</p></>
  const exclude = <SidePanel kind="text" label={t('excludeTitle')}>
    <p className={s.sub}>{t('excludeLead')}</p>
    <OpForm path={`${A}/adjustment/exclude-flat`} submit={t('saveExclusion')} fields={[
      { name: 'flatId', label: t('fFlat'), type: 'select', required: true, options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
      { name: 'excluded', label: t('fExclude'), type: 'checkbox' },
      { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
    ]} />
  </SidePanel>

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'adjustments')} help={t('adjLead')} helpInHead />
      <Stack>
      <Card icon={['money', 'settings']} title={t('policyTitle')}>
        <Stack>
        <div>
          <AdjustSwitch label={x('autoAdj')} on={isOn} pending={pending} state={pending ? x('stWaiting') : isOn ? t('stateOn') : t('stateOff')} title={isOn ? x('turnOffTitle') : x('turnOnTitle')}>{propose}</AdjustSwitch>
          <p className={v.note}>{x('switchNote')}</p>
        </div>
        {current ? <Notice tone={current.enabled ? 'ok' : 'neutral'}>{policyText(current)}</Notice> : <Notice tone="neutral">{t('policyNone')}</Notice>}
        {coming.map((c) => <Notice key={String(c.policy_id)} tone="info">{policyText(c)}</Notice>)}
        {waiting.map((w) => (
          <section key={String(w.policy_id)} className={v.waiting} aria-label={t('proposals')}>
            <p className={v.who}>{w.proposed_by_name ? x('proposedByOn', { who: String(w.proposed_by_name), date: dayText(w.proposed_at, lang) }) : x('proposedOn', { date: dayText(w.proposed_at, lang) })}</p>
            <p>{policyText(w)}</p>
            <p className={s.sub}>{t('fReason')}: {String(w.reason ?? '')}</p>
            {w.i_can_decide ? (
              <div className={v.decide}><Buttons>
                <ActionButton path={`${A}/adjustment/decide-policy`} body={{ policyId: w.policy_id, approve: true }} label={t('approve')} confirm={t('approveConfirm')} />
                <ActionButton quiet danger path={`${A}/adjustment/decide-policy`} body={{ policyId: w.policy_id, approve: false }} label={t('reject')} confirm={t('rejectConfirm')} />
              </Buttons></div>
            ) : <p className={s.sub}>{t('otherApprover')}</p>}
          </section>
        ))}
        </Stack>
      </Card>
      <div className={v.under}>{exclude}</div>

      <Card icon={['other', 'history']} title={t('historyTitle')} help={t('historyLead')}>
        <Table<AdjustmentLine> plain caption={t('historyTitle')} rows={history} rowKey={(a) => a.id} empty={<Empty icon="history" text={t('noHistory')} />} columns={[
          { key: 'flat', label: t('flat'), render: (a) => byAdj.get(a.id)?.flat ?? '' },
          { key: 'm', label: t('colMonth'), render: (a) => monthName(a.month) },
          { key: 'src', label: t('colFrom'), render: (a) => <>{a.source === 'advance' ? t('srcAdvance') : t('srcReimb')}{a.detail ? <div className={s.sub}>{a.detail}</div> : null}</> },
          { key: 'o', label: t('colBefore'), numeric: true, render: (a) => <Money value={a.opening} /> },
          { key: 'a', label: t('colApplied'), numeric: true, part: 'amount', render: (a) => <Money value={a.amount} /> },
          { key: 'c', label: t('colAfter'), numeric: true, render: (a) => <Money value={a.closing} /> },
          { key: 'r', label: t('colRecord'), part: 'status', render: (a) => { const x = byAdj.get(a.id); return <>{a.reversed ? <StatusBadge tone="neutral">{t('reversed')}</StatusBadge> : <StatusBadge tone="ok">{t('applied')}</StatusBadge>}{x?.by ? <div className={s.sub}>{t('byWhom', { who: x.by })}</div> : null}{x?.flatId ? <div><Link href={`/living/finance/ledger?flat=${x.flatId}`}>{t('flatLedger')}</Link></div> : null}</> } },
        ]} />
      </Card>
      </Stack>
    </Kit>
  )
}

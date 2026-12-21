import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { adjustmentLines, type AdjustmentLine, type Row } from '@/lib/living/dashboard'
import { Card, CardGrid, ErrorState, Money, Notice, Section, StatusBadge } from '@/app/living/_ui/ui'
import { ButtonLink, Buttons } from '@/app/living/_ui/Button'
import Kit from '@/app/living/_ui/Kit'
import { Empty, PageTop, Stack } from '@/app/living/_ui/PageTop'
import { HowItWorks } from '@/app/living/_ui/SidePanel'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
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
  const lang = await getLang(), t = translator(BILLING, lang)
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

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'adjustments')} help={t('adjLead')}><ButtonLink href="/living/finance/billing?step=review">{t('s_review')}</ButtonLink></PageTop>

      <Section title={t('policyTitle')}>
        {current ? <Notice tone={current.enabled ? 'ok' : 'neutral'}>{policyText(current)}</Notice> : <Notice tone="neutral">{t('policyNone')}</Notice>}
        {coming.map((x) => <Notice key={String(x.policy_id)} tone="info">{policyText(x)}</Notice>)}
      </Section>

      {waiting.length > 0 ? (
        <Section title={t('proposals')}>
          <Stack>
            {waiting.map((x) => (
              <Card key={String(x.policy_id)}>
                <p>{t('proposalLine', { state: x.enabled ? t('stateOn') : t('stateOff'), month: monthName(x.effective_from), order: order(x.priority), who: String(x.proposed_by_name ?? ''), reason: String(x.reason ?? '') })}</p>
                {x.i_can_decide ? (
                  <Buttons>
                    <ActionButton path={`${A}/adjustment/decide-policy`} body={{ policyId: x.policy_id, approve: true }} label={t('approve')} confirm={t('approveConfirm')} />
                    <ActionButton quiet danger path={`${A}/adjustment/decide-policy`} body={{ policyId: x.policy_id, approve: false }} label={t('reject')} confirm={t('rejectConfirm')} />
                  </Buttons>
                ) : <p className={s.sub}>{t('otherApprover')}</p>}
              </Card>
            ))}
          </Stack>
        </Section>
      ) : null}

      <CardGrid>
        <Stack>
          <OpForm title={t('propose')} path={`${A}/adjustment/propose-policy`} submit={t('proposeBtn')} fields={[
            { name: 'from', label: t('fFrom'), type: 'month', required: true },
            { name: 'enabled', label: t('fEnabled'), type: 'checkbox' },
            { name: 'priority', label: t('fPriority'), type: 'select', required: true, initial: 'reimbursement_first', options: [{ value: 'reimbursement_first', label: t('pr_reimbursement_first') }, { value: 'advance_first', label: t('pr_advance_first') }] },
            { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
          ]} />
          <p className={s.sub}>{t('proposeNote')}</p>
        </Stack>
        <Stack>
          <OpForm title={t('excludeTitle')} path={`${A}/adjustment/exclude-flat`} submit={t('saveExclusion')} fields={[
            { name: 'flatId', label: t('fFlat'), type: 'select', required: true, options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
            { name: 'excluded', label: t('fExclude'), type: 'checkbox' },
            { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
          ]} />
          <p className={s.sub}>{t('excludeLead')}</p>
        </Stack>
      </CardGrid>

      <Section title={t('historyTitle')} actions={<HowItWorks title={t('historyTitle')}><p>{t('historyLead')}</p></HowItWorks>}>
        <Table<AdjustmentLine> caption={t('historyTitle')} rows={history} rowKey={(a) => a.id} empty={<Empty icon="history" text={t('noHistory')} />} columns={[
          { key: 'flat', label: t('flat'), render: (a) => byAdj.get(a.id)?.flat ?? '' },
          { key: 'm', label: t('colMonth'), render: (a) => monthName(a.month) },
          { key: 'src', label: t('colFrom'), render: (a) => <>{a.source === 'advance' ? t('srcAdvance') : t('srcReimb')}{a.detail ? <div className={s.sub}>{a.detail}</div> : null}</> },
          { key: 'o', label: t('colBefore'), numeric: true, render: (a) => <Money value={a.opening} /> },
          { key: 'a', label: t('colApplied'), numeric: true, part: 'amount', render: (a) => <Money value={a.amount} /> },
          { key: 'c', label: t('colAfter'), numeric: true, render: (a) => <Money value={a.closing} /> },
          { key: 'r', label: t('colRecord'), part: 'status', render: (a) => { const x = byAdj.get(a.id); return <>{a.reversed ? <StatusBadge tone="neutral">{t('reversed')}</StatusBadge> : <StatusBadge tone="ok">{t('applied')}</StatusBadge>}{x?.by ? <div className={s.sub}>{t('byWhom', { who: x.by })}</div> : null}{x?.flatId ? <div><Link href={`/living/finance/ledger?flat=${x.flatId}`}>{t('flatLedger')}</Link></div> : null}</> } },
        ]} />
      </Section>
    </Kit>
  )
}

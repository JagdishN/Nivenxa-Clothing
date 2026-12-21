import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { getFlatNumbers } from '@/lib/living/queries'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { adjustmentLines, type AdjustmentLine, type Row } from '@/lib/living/dashboard'
import { DataTable, ErrorState, Money, Notice, PageHeader, Section, StatusBadge } from '@/app/living/_ui/ui'
import { BILLING } from '@/app/living/_ui/text/billing'
import { LOCALE, translator } from '@/app/living/_ui/i18n'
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
  const monthName = (m: unknown) => new Date(`${String(m).slice(0, 7)}-01T00:00:00`).toLocaleDateString(LOCALE[lang], { month: 'long', year: 'numeric' })
  const [sv, hv, flatRows] = await Promise.all([
    readView(supabase, 'adjustmentSettings', apartment.id, {}, { all: true, order: 'proposed_at' }),
    readView(supabase, 'billAdjustments', apartment.id, {}, { all: true, order: 'created_at' }),
    getFlatNumbers(supabase, apartment.id, switched, { unmergedOnly: true }),
  ])
  if (!sv.ok || !hv.ok) return <div className={s.root}><PageHeader title={navTitle(lang, 'adjustments')} /><ErrorState title={t('notAvailable')} hint={t('notAvailableHint')} /></div>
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
    <div className={s.root}>
      <PageHeader title={navTitle(lang, 'adjustments')} sub={t('adjLead')}><Link className={s.btnQuiet} href="/living/finance/billing?step=review">{t('s_review')}</Link></PageHeader>

      <Section title={t('policyTitle')}>
        {current ? <Notice tone={current.enabled ? 'ok' : 'neutral'}>{policyText(current)}</Notice> : <Notice tone="neutral">{t('policyNone')}</Notice>}
        {coming.map((x) => <Notice key={String(x.policy_id)} tone="info">{policyText(x)}</Notice>)}
      </Section>

      {waiting.length > 0 ? (
        <Section title={t('proposals')}>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.5rem' }}>
            {waiting.map((x) => (
              <li key={String(x.policy_id)} className={s.panel}>
                <p style={{ marginTop: 0 }}>{t('proposalLine', { state: x.enabled ? t('stateOn') : t('stateOff'), month: monthName(x.effective_from), order: order(x.priority), who: String(x.proposed_by_name ?? ''), reason: String(x.reason ?? '') })}</p>
                {x.i_can_decide ? (
                  <div className={s.actions}>
                    <ActionButton path={`${A}/adjustment/decide-policy`} body={{ policyId: x.policy_id, approve: true }} label={t('approve')} confirm={t('approveConfirm')} />
                    <ActionButton quiet path={`${A}/adjustment/decide-policy`} body={{ policyId: x.policy_id, approve: false }} label={t('reject')} confirm={t('rejectConfirm')} />
                  </div>
                ) : <p className={s.sub} style={{ margin: 0 }}>{t('otherApprover')}</p>}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <div className={`${s.layout}`} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))' }}>
        <div>
          <OpForm title={t('propose')} path={`${A}/adjustment/propose-policy`} submit={t('proposeBtn')} fields={[
            { name: 'from', label: t('fFrom'), type: 'month', required: true },
            { name: 'enabled', label: t('fEnabled'), type: 'checkbox' },
            { name: 'priority', label: t('fPriority'), type: 'select', required: true, initial: 'reimbursement_first', options: [{ value: 'reimbursement_first', label: t('pr_reimbursement_first') }, { value: 'advance_first', label: t('pr_advance_first') }] },
            { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
          ]} />
          <p className={s.sub}>{t('proposeNote')}</p>
        </div>
        <div>
          <OpForm title={t('excludeTitle')} path={`${A}/adjustment/exclude-flat`} submit={t('saveExclusion')} fields={[
            { name: 'flatId', label: t('fFlat'), type: 'select', required: true, options: flats.map((f) => ({ value: f.id, label: f.flat_no })) },
            { name: 'excluded', label: t('fExclude'), type: 'checkbox' },
            { name: 'reason', label: t('fReason'), required: true, hint: t('fReasonHint') },
          ]} />
          <p className={s.sub}>{t('excludeLead')}</p>
        </div>
      </div>

      <Section title={t('historyTitle')}>
        <p className={s.sub} style={{ marginBottom: '0.75rem' }}>{t('historyLead')}</p>
        <DataTable<AdjustmentLine> caption={t('historyTitle')} rows={history} rowKey={(a) => a.id} empty={<p className={s.sub}>{t('noHistory')}</p>} columns={[
          { key: 'flat', label: t('flat'), render: (a) => byAdj.get(a.id)?.flat ?? '' },
          { key: 'm', label: t('colMonth'), render: (a) => monthName(a.month) },
          { key: 'src', label: t('colFrom'), render: (a) => <>{a.source === 'advance' ? t('srcAdvance') : t('srcReimb')}{a.detail ? <div className={s.sub}>{a.detail}</div> : null}</> },
          { key: 'o', label: t('colBefore'), numeric: true, render: (a) => <Money value={a.opening} /> },
          { key: 'a', label: t('colApplied'), numeric: true, render: (a) => <Money value={a.amount} /> },
          { key: 'c', label: t('colAfter'), numeric: true, render: (a) => <Money value={a.closing} /> },
          { key: 'r', label: t('colRecord'), render: (a) => { const x = byAdj.get(a.id); return <>{a.reversed ? <StatusBadge tone="neutral">{t('reversed')}</StatusBadge> : <StatusBadge tone="ok">{t('applied')}</StatusBadge>}{x?.by ? <div className={s.sub}>{t('byWhom', { who: x.by })}</div> : null}{x?.flatId ? <div><Link href={`/living/finance/ledger?flat=${x.flatId}`}>{t('flatLedger')}</Link></div> : null}</> } },
        ]} />
      </Section>
    </div>
  )
}

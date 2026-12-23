import { ErrorState, Money, PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { dayText, monthText } from '@/app/living/_ui/dates'
import o from './Opening.module.scss'
import Drawer from '@/app/living/_ui/Drawer'
import { translator, type T } from '@/app/living/_ui/i18n'
import { GOV } from '@/app/living/_ui/text/govern'
import OpForm from '../OpForm'
import InviteReviewer from './InviteReviewer'
import ActivationPanel from './ActivationPanel'
import { moneyCtx, statusTone, type Row } from '../_money/kit'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Opening balances (cutover package) and the independent reviewer (package 6y-r). Draft → sent for approval → approved by ANOTHER person or an independent
// reviewer → posted. Nothing is approved automatically; the person who sent the list never sees an approve button (the database refuses it as well).
// Earlier records are shown exactly as stored, read-only, with how each amount is known; nothing missing is filled in here.
export const dynamic = 'force-dynamic'
type TG = T<typeof GOV>
const k = (t: TG, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof GOV; return key in GOV ? t(key) : String(v ?? '') }
const ITEM_KINDS = ['reimbursement', 'vendor', 'bank', 'cash', 'prepaid', 'fixed_asset', 'recovery', 'meter_reading', 'deposit'] as const
const SHOW = 200

export default async function OpeningPage() {
  const { isManager, get, A, lang, flats, userId, on } = await moneyCtx()
  const t = translator(GOV, lang)
  // dates and months in words ("1 December 2026", "December 2026"), never as stored
  const day = (v: unknown) => (v ? dayText(String(v).slice(0, 10), lang) : '—')
  const none = (text: string) => <p className={o.none}>{text}</p>
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'opening')} /><PermissionState title={t('oManagers')} hint="" /></Kit>
  const [batches, cut] = await Promise.all([get('openingBatches', {}, 'created_at'), get('cutover')])
  if (batches === null) return <Kit><PageTop title={navTitle(lang, 'opening')} /><ErrorState title={t('notAvailable')} /></Kit>
  const live = [...batches].reverse().find((b) => b.status !== 'cancelled') ?? null
  const [items, reviewers, log, earlier] = live ? await Promise.all([get('openingItems', { batch_id: String(live.id) }), get('openingReviewers', { batch_id: String(live.id) }), get('openingReviewLog', { batch_id: String(live.id) }), get('earlierRecords')]) : [[], [], [], await get('earlierRecords')]
  const flatOpts = flats.map((f) => ({ value: f.id, label: f.flat_no }))
  const status = String(live?.status ?? '')
  const open = live && status !== 'posted' && status !== 'cancelled'
  // problems come as a list or as an object of messages; totals as { kind: { items, total } } (older shape: { kind: amount })
  const problems = !live || !live.problems || typeof live.problems !== 'object' ? [] : (Array.isArray(live.problems) ? (live.problems as unknown[]) : Object.values(live.problems as Record<string, unknown>)).map(String)
  const totals = live && live.totals && typeof live.totals === 'object' ? Object.entries(live.totals as Record<string, unknown>) : []
  const B = live ? { batchId: live.id } : {}
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'opening')} help={t('oLead')} helpInHead />
      <ActivationPanel apiBase={A} lang={lang} />
      {!live ? <Card icon={['money', 'wallet']} title={t('oTitle')} actions={<Drawer label={t('startBatch')}>
        <OpForm compact path={`${A}/opening/start`} submit={t('startBatch')} needsKey effect={t('startEffect', { cutoverDate: '{cutoverDate}' })} fields={[{ name: 'cutoverDate', label: t('cutover'), type: 'date', required: true, initial: String((cut ?? [])[0]?.cutover_date ?? '') }]} />
      </Drawer>}>{none(t('noBatch'))}</Card> : <>
        <Card icon={['money', 'wallet']} title={t('cutoverIs', { date: day(live.cutover_date) })} actions={<div className={s.actions}>
          {status === 'draft' ? <Drawer quiet label={t('addItem')}>
            <OpForm compact path={`${A}/opening/add`} submit={t('addItem')} needsKey fixed={B} effect={t('addEffect', { label: '{label}', amount: '{amount}' })} fields={[
              { name: 'kind', label: t('colKind'), type: 'select', required: true, options: ITEM_KINDS.map((x) => ({ value: x, label: t(`k_${x}`) })) },
              { name: 'label', label: t('itemLabel'), required: true }, { name: 'amount', label: t('amount'), type: 'number', required: true },
              { name: 'evidence', label: t('evidence'), required: true }, { name: 'flatId', label: t('flat'), type: 'select', options: flatOpts }, { name: 'party', label: t('party') }]} />
          </Drawer> : null}
          {status === 'draft' ? <Drawer label={t('submitO')}><OpForm compact path={`${A}/opening/submit`} submit={t('submitO')} needsKey fixed={B} effect={t('submitOEffect')} fields={[]} /></Drawer> : null}
          {status === 'submitted' && live.submitted_by !== userId ? <Drawer label={t('decideO')}>
            <OpForm compact path={`${A}/opening/decide`} submit={t('approve')} needsKey fixed={{ ...B, approve: true }} effect={t('decideOEffect', { date: day(live.cutover_date) })} fields={[{ name: 'note', label: t('note'), required: true }, { name: 'confirm', label: t('checkedAll'), type: 'checkbox' }]} />
            <OpForm compact path={`${A}/opening/decide`} submit={t('returnO')} needsKey fixed={{ ...B, approve: false }} effect={t('decideOEffect', { date: day(live.cutover_date) })} fields={[{ name: 'note', label: t('note'), required: true }]} />
          </Drawer> : null}
          {status === 'approved' ? <Drawer label={t('postO')}><OpForm compact path={`${A}/opening/post`} submit={t('postO')} needsKey fixed={B} effect={t('postOEffect', { date: day(live.cutover_date) })} fields={[{ name: 'confirm', label: t('postConfirm'), type: 'checkbox' }]} /></Drawer> : null}
          {open ? <Drawer quiet label={t('withdrawO')}><OpForm compact path={`${A}/opening/withdraw`} submit={t('withdraw')} fixed={B} effect={t('withdrawOEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }, { name: 'cancel', label: t('cancelAll'), type: 'checkbox' }]} /></Drawer> : null}
        </div>}>
          <p><StatusBadge tone={statusTone(status)}>{k(t, 'st_', status)}</StatusBadge> {status === 'posted' ? <span className={s.sub}>{t('postedOn', { date: on(live.posted_at) })}</span> : <span className={s.sub}>{t('itemsPending', { n: String(live.items_pending ?? 0) })}</span>}{live.decision_note ? <span className={s.sub}> · {String(live.decision_note)}</span> : null}</p>
          {problems.length && open ? <div className={s.confirmBox}><strong>{t('problems')}</strong><ul>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul></div> : null}
          {totals.length ? <><h3>{t('totals')}</h3><ul className={s.plainList}>{totals.map(([key, v]) => { const total = v && typeof v === 'object' ? (v as Record<string, unknown>).total : v; return <li key={key}>{k(t, 'k_', key)}: <Money value={Number(total ?? 0)} /></li> })}</ul></> : null}
          <Table plain caption={t('oTitle')} rows={(items ?? []) as Row[]} rowKey={(x) => String(x.id)} empty={none(t('noBatch'))} columns={[
            { key: 'i', label: t('colItem'), part: 'name', render: (x) => <>{String(x.label ?? '')}<div className={s.sub}>{[x.flat_no ? `${t('colFlat')} ${String(x.flat_no)}` : '', String(x.party_name ?? '')].filter(Boolean).join(' · ')}</div></> },
            { key: 'k', label: t('colKind'), render: (x) => <>{k(t, 'k_', x.kind)}<div className={s.sub}>{k(t, 'b_', x.basis)}</div></> },
            { key: 'p', label: t('colProposed'), numeric: true, render: (x) => (x.proposed_amount == null ? '—' : <Money value={Number(x.proposed_amount)} />) },
            { key: 'c', label: t('colChecked'), numeric: true, render: (x) => (x.decision === 'pending' ? '—' : x.decision === 'none' ? t('st_none') : <Money value={Number(x.amount ?? 0)} />) },
            { key: 'e', label: t('colEvidence'), render: (x) => String(x.evidence ?? '') || <span className={s.sub}>{t('noEvidence')}</span> },
            { key: 's', label: t('colStatus'), part: 'status', render: (x) => <StatusBadge tone={x.decision === 'pending' ? 'warn' : 'ok'}>{k(t, 'st_', x.decision)}</StatusBadge> },
            { key: 'x', label: t('colActions'), render: (x) => status === 'draft' ? <Drawer quiet label={t('confirmItem')} title={String(x.label ?? '')}>
              <OpForm compact path={`${A}/opening/confirm`} submit={t('confirmItem')} needsKey fixed={{ itemId: x.id }} effect={t('confirmEffect', { label: String(x.label ?? '') })} fields={[
                { name: 'amount', label: t('amount'), type: 'number', initial: x.proposed_amount == null ? '' : String(x.proposed_amount) }, { name: 'none', label: t('noneBox'), type: 'checkbox' }, { name: 'evidence', label: t('evidence'), required: true, initial: String(x.evidence ?? '') }]} />
            </Drawer> : null },
          ]} />
        </Card>
        <Card icon={['approval', 'users']} title={t('revTitle')} line={t('revLead')} actions={open ? <Drawer quiet label={t('invite')}><InviteReviewer path={`${A}/opening/invite-reviewer`} batchId={String(live.id)} apartmentId={String(live.apartment_id)} /></Drawer> : undefined}>
          <Table plain caption={t('revTitle')} rows={(reviewers ?? []) as Row[]} rowKey={(r) => String(r.reviewer_id)} empty={none(t('noReviewers'))} columns={[
            { key: 'n', label: t('revName'), part: 'name', render: (r) => <>{String(r.name ?? '')}<div className={s.sub}>{k(t, 'cap_', r.capacity)} · {String(r.email ?? '')}</div></> },
            { key: 'a', label: t('authorisedBy'), render: (r) => String(r.authorised_by ?? '') },
            { key: 's', label: t('colStatus'), part: 'status', render: (r) => <><StatusBadge tone={statusTone(r.status)}>{k(t, 'st_', r.status)}</StatusBadge><div className={s.sub}>{r.status === 'invited' ? t('expires', { date: on(r.expires_at) }) : r.revoke_reason ? String(r.revoke_reason) : ''}</div></> },
            { key: 'x', label: t('colActions'), render: (r) => r.status === 'invited' || r.status === 'active' ? <Drawer quiet label={t('revoke')} title={String(r.name ?? '')}>
              <OpForm compact path={`${A}/opening/revoke-reviewer`} submit={t('revoke')} fixed={{ reviewerId: r.reviewer_id }} effect={t('revokeEffect', { name: String(r.name ?? '') })} fields={[{ name: 'reason', label: t('reason'), required: true }]} />
            </Drawer> : null },
          ]} />
          {(log ?? []).length ? <><h3>{t('reviewLog')}</h3><ul className={s.plainList}>{(log ?? []).map((l) => <li key={String(l.id)}><StatusBadge tone={l.action === 'approved' ? 'ok' : l.action === 'returned' ? 'warn' : 'neutral'}>{k(t, 'a_', l.action)}</StatusBadge> {String(l.reviewer_name ?? '')} · {day(l.at)}{l.item_label ? ` · ${String(l.item_label)}` : ''}<div>{String(l.note ?? '')}</div></li>)}</ul></> : null}
        </Card>
      </>}
      <Card icon={['other', 'history']} title={t('earlierTitle')} line={t('earlierLead')}>
        {earlier === null ? <ErrorState title={t('notAvailable')} /> : <>
          <Table plain caption={t('earlierTitle')} rows={earlier.slice(0, SHOW)} rowKey={(r) => String(r.id)} empty={none(t('noEarlier'))} columns={[
            { key: 'm', label: t('colMonth'), part: 'name', render: (r) => <strong>{monthText(r.month ?? r.occurred_on, lang, true)}</strong> },
            { key: 'ty', label: t('colType'), render: (r) => <>{k(t, 'rt_', r.record_type)}<div className={s.sub}>{String(r.label ?? '')}</div></> },
            { key: 'f', label: t('colFlat'), render: (r) => (r.flat_no ? String(r.flat_no) : '—') },
            { key: 'a', label: t('amount'), numeric: true, render: (r) => (r.amount == null ? '—' : <Money value={Number(r.amount)} />) },
            { key: 'b', label: t('colBasis'), render: (r) => <>{k(t, 'ab_', r.amount_basis)}{r.evidence ? <div className={s.sub}>{String(r.evidence)}</div> : null}</> },
          ]} />
          {earlier.length > SHOW ? <p className={s.sub}>{t('showingFirst', { n: String(SHOW) })}</p> : null}
        </>}
      </Card>
    </Kit>
  )
}

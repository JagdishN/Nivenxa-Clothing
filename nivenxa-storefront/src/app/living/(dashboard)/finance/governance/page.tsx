import { EmptyState, ErrorState, StatusBadge } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import CardTabs from '@/app/living/_ui/CardTabs'
import SplitButton from '@/app/living/_ui/SplitButton'
import { ViewRow } from '@/app/living/_ui/Views'
import g from './Governance.module.scss'
import Drawer from '@/app/living/_ui/Drawer'
import { translator, type T } from '@/app/living/_ui/i18n'
import { GOV } from '@/app/living/_ui/text/govern'
import OpForm from '../OpForm'
import { Tabs } from '../shared'
import { moneyCtx, statusTone, str, type Row } from '../_money/kit'
import { roleInstantText } from '@/lib/living/roleExpiry'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// People and approvals (package 6y and its recovery revision): who can approve money, role requests, the approval rule, and controlled recovery.
// Every change here is a REQUEST that the database carries out only with a second person (or, for recovery, independent confirmation, a waiting period and no open objection).
// The direct role/grant, role/remove, member/revoke and approval/set-policy operations are deliberately not offered: the request routes are the only way in from this screen.
// Residents see only the recovery section, because any member may object and an independent member (a flat owner among them) must confirm.
export const dynamic = 'force-dynamic'
type TG = T<typeof GOV>
const BASE = '/living/finance/governance'
const k = (t: TG, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof GOV; return key in GOV ? t(key) : String(v ?? '') }

export default async function GovernancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, get, A, lang, money, today, on, zone: apartmentZone } = await moneyCtx()
  const t = translator(GOV, lang)
  const month = today.slice(0, 8) + '01'
  const tabs = isManager ? [{ id: 'people', label: t('tabPeople') }, { id: 'requests', label: t('tabRequests') }, { id: 'policy', label: t('tabPolicy') }, { id: 'recovery', label: t('tabRecovery') }] : [{ id: 'recovery', label: t('tabRecovery') }]
  const tab = tabs.some((x) => x.id === str(sp.tab)) ? str(sp.tab) : tabs[0].id
  const roleText = (r: unknown) => k(t, 'r_', r)
  // the views of the page as a small switch (the same addresses, tab=…), with the view's own action on the right of the same row
  const views = tabs.length > 1 ? <Tabs base={BASE} month={month} active={tab} tabs={tabs} lang={lang} label={t('tabsLabel')} /> : null
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'people')} help={isManager ? t('gLead') : t('gResidentLead')} helpInHead />
      {tab === 'people' ? await People() : tab === 'requests' ? await Requests() : tab === 'policy' ? await Policy() : await Recovery()}
    </Kit>
  )

  async function People() {
    const [members, roleRows] = await Promise.all([get('members'), get('memberRoles')])
    if (members === null) return <ErrorState title={t('notAvailable')} />
    // CS-02: a role's scheduled start or end, as date, time and time zone (the zone comes from the database; formatted here on the server, never in the browser)
    const roleTimes = (m: Row) => (roleRows ?? []).filter((r) => r.membership_id === m.membership_id && (r.ends_at || !r.held_now)).map((r) =>
      !r.held_now && r.starts_at && new Date(String(r.starts_at)).getTime() > Date.now() ? t('roleStarts', { role: roleText(r.role), when: roleInstantText(r.starts_at, r.display_timezone, lang) })
        : r.ends_at && new Date(String(r.ends_at)).getTime() > Date.now() ? t('roleEnds', { role: roleText(r.role), when: roleInstantText(r.ends_at, r.display_timezone, lang) }) : '').filter(Boolean)
    const active = members.filter((m) => m.status === 'active')
    const opts = active.map((m) => ({ value: String(m.membership_id), label: String(m.email) }))
    return <>
      <ViewRow actions={<Drawer label={t('askChange')}>
        <OpForm compact path={`${A}/governance/request-change`} submit={t('sendRequest')} needsKey effect={`${t('changeEffect', { kind: '{kind}' })} ${t('removeTiming')}`} fields={[
          { name: 'kind', label: t('changeKind'), type: 'select', required: true, options: (['grant_role', 'remove_role', 'revoke_membership'] as const).map((x) => ({ value: x, label: t(`kind_${x}`) })) },
          { name: 'membershipId', label: t('member'), type: 'select', required: true, options: opts },
          { name: 'role', label: t('role'), type: 'select', hint: t('roleHint'), options: (['admin', 'treasurer'] as const).map((x) => ({ value: x, label: t(`r_${x}`) })) },
          { name: 'thenSingle', label: t('thenSingle'), type: 'checkbox' },
          { name: 'reason', label: t('reason'), required: true }]} />
      </Drawer>}>{views}</ViewRow>
      <Card icon={['approval', 'users']} title={t('tabPeople')} line={t('peopleLine')}>
        <Table plain caption={t('tabPeople')} rows={members} rowKey={(m) => String(m.membership_id)} empty={<EmptyState title={t('noMembers')} />} columns={[
          { key: 'm', label: t('colMember'), part: 'name', render: (m) => <strong>{String(m.email ?? '')}</strong> },
          { key: 'r', label: t('colRoles'), render: (m) => { const r = Array.isArray(m.roles) ? (m.roles as unknown[]) : []; const times = roleTimes(m); return <>{r.length ? r.map(roleText).join(', ') : t('noRole')}{times.map((x) => <div key={x} className={s.sub}>{x}</div>)}</> } },
          { key: 'f', label: t('colFlats'), render: (m) => (Array.isArray(m.flats) && (m.flats as unknown as Record<string, unknown>[]).some((f) => f.flat_no) ? (m.flats as unknown as Record<string, unknown>[]).map((f) => String(f.flat_no ?? '')).filter(Boolean).join(', ') : <span className={g.none}>—</span>) },
          { key: 's', label: t('colStatus'), part: 'status', render: (m) => <StatusBadge tone={m.status === 'active' ? 'ok' : 'neutral'}>{k(t, 'st_', m.status)}</StatusBadge> },
        ]} />
      </Card>
    </>
  }

  async function Requests() {
    const all = await get('governanceRequests')
    if (all === null) return <ErrorState title={t('notAvailable')} />
    const reqs = all.filter((r) => r.kind !== 'recovery_single')
    const what = (r: Row) => `${k(t, 'kind_', r.kind)}${r.role ? ` · ${roleText(r.role)}` : ''}`
    const roleRows = await get('memberRoles')
    const zone = roleRows?.find((x) => x.display_timezone)?.display_timezone
    const decideText = (r: Row) => `${t('decideEffect', { what: what(r), who: String(r.member_name ?? '') })}${r.kind === 'remove_role' || r.kind === 'revoke_membership' ? ` ${t('removeNow', { when: roleInstantText(new Date().toISOString(), zone, lang) })}` : ''}`
    const cols = (decide: boolean) => [
      { key: 'w', label: t('colWhat'), part: 'name' as const, render: (r: Row) => <>{what(r)}<div className={s.sub}>{String(r.member_name ?? '')}</div></> },
      { key: 'why', label: t('colReason'), render: (r: Row) => String(r.reason ?? '') },
      { key: 'b', label: t('colAsked'), render: (r: Row) => <>{r.mine ? t('you') : ''}<div className={s.sub}>{on(r.requested_at)}</div></> },
      { key: 's', label: t('colStatus'), part: 'status' as const, render: (r: Row) => <><StatusBadge tone={statusTone(r.status)}>{k(t, 'st_', r.status)}</StatusBadge>{r.decision_note ? <div className={s.sub}>{String(r.decision_note)}</div> : null}</> },
      ...(decide ? [{ key: 'x', label: t('colActions'), render: (r: Row) => <Drawer label={t('approveOrReject')} title={what(r)}>
        <OpForm compact path={`${A}/governance/decide`} submit={t('approve')} needsKey fixed={{ requestId: r.request_id, approve: true }} effect={decideText(r)} fields={[{ name: 'note', label: t('note') }]} />
        <OpForm compact path={`${A}/governance/decide`} submit={t('reject')} needsKey fixed={{ requestId: r.request_id, approve: false }} effect={t('decideEffect', { what: what(r), who: String(r.member_name ?? '') })} fields={[{ name: 'note', label: t('note'), required: true }]} />
      </Drawer> }] : []),
    ]
    const forMe = reqs.filter((r) => r.status === 'waiting' && r.i_can_decide), others = reqs.filter((r) => r.status === 'waiting' && !r.i_can_decide), done = reqs.filter((r) => r.status !== 'waiting').slice(0, 50)
    // one card with line tabs and their counts: waiting for you, waiting for others, decided
    return <>
      <ViewRow>{views}</ViewRow>
      <Card icon={['approval', 'inbox']} title={t('tabRequests')} line={t('requestsLine')}>
        <CardTabs label={t('tabRequests')} tabs={[
          { id: 'you', label: t('waitingYou'), badge: forMe.length, content: <Table plain caption={t('waitingYou')} rows={forMe} rowKey={(r) => String(r.request_id)} empty={<p className={g.none}>{t('nothingWaiting')}</p>} columns={cols(true)} /> },
          { id: 'others', label: t('waitingOthers'), badge: others.length, content: <Table plain caption={t('waitingOthers')} rows={others} rowKey={(r) => String(r.request_id)} empty={<p className={g.none}>{t('nothingWaiting')}</p>} columns={cols(false)} /> },
          { id: 'decided', label: t('decided'), badge: done.length, content: <Table plain caption={t('decided')} rows={done} rowKey={(r) => String(r.request_id)} empty={<p className={g.none}>{t('nothingDecided')}</p>} columns={cols(false)} /> },
        ]} />
      </Card>
    </>
  }

  async function Policy() {
    const [pol, reqs] = await Promise.all([get('approvalPolicy'), get('approvalPolicyRequests')])
    if (pol === null || reqs === null) return <ErrorState title={t('notAvailable')} />
    const cur = pol.find((p) => p.is_current)
    const modeText = (r: Row) => `${k(t, 'mode_', r.mode)}${r.mode === 'threshold' && r.threshold != null ? ` (${money(r.threshold)})` : ''}`
    const modes = (['single', 'maker_checker', 'threshold'] as const).map((x) => ({ value: x, label: t(`mode_${x}`) }))
    return <>
      <ViewRow actions={<Drawer label={t('proposePolicy')}>
        <OpForm compact path={`${A}/approval/propose-policy`} submit={t('sendRequest')} needsKey effect={t('polEffect', { mode: '{mode}' })} fields={[
          { name: 'mode', label: t('mode'), type: 'select', required: true, options: modes }, { name: 'threshold', label: t('threshold'), type: 'number' }, { name: 'reason', label: t('reason'), required: true }]} />
      </Drawer>}>{views}</ViewRow>
      <Card icon={['approval', 'scales']} title={t('polNow')} line={t('policyLine')}>
        {/* the three rules, the one in force marked: what it is is written beside the mark, never shown by colour alone */}
        <ul className={g.modes}>{(['single', 'maker_checker', 'threshold'] as const).map((x) => {
          const now = cur?.mode === x
          return <li key={x} data-on={now || undefined}><strong>{t(`mode_${x}`)}</strong>{now ? <span className={g.nowTag}>{t('inForce')}</span> : null}
            {now ? <span className={g.modeLine}>{cur?.mode === 'threshold' && cur.threshold != null ? `${money(cur.threshold)} · ` : ''}{t('setOn', { date: on(cur?.set_at) })}{cur?.reason ? ` · ${String(cur.reason)}` : ''}</span> : null}</li>
        })}</ul>
        {cur ? null : <p className={g.none}>{t('polNone')}</p>}
      </Card>
      <Card icon={['approval', 'clipboard']} title={t('polRequests')}>
        <Table plain caption={t('polRequests')} rows={reqs.slice(0, 50)} rowKey={(r) => String(r.request_id)} empty={<p className={g.none}>{t('nothingWaiting')}</p>} columns={[
          { key: 'm', label: t('mode'), part: 'name', render: (r) => <strong>{modeText(r)}</strong> },
          { key: 'why', label: t('colReason'), render: (r) => String(r.reason ?? '') },
          { key: 'b', label: t('colAsked'), render: (r) => <>{r.mine ? t('you') : ''}<div className={s.sub}>{on(r.requested_at)}</div></> },
          { key: 's', label: t('colStatus'), part: 'status', render: (r) => <><StatusBadge tone={statusTone(r.status)}>{k(t, 'st_', r.status)}</StatusBadge>{r.decision_note ? <div className={s.sub}>{String(r.decision_note)}</div> : null}</> },
          { key: 'x', label: t('colActions'), render: (r) => r.status === 'waiting' && !r.mine ? <Drawer label={t('approveOrReject')} title={modeText(r)}>
            <OpForm compact path={`${A}/approval/decide-policy`} submit={t('approve')} needsKey fixed={{ requestId: r.request_id, approve: true }} effect={t('polDecideEffect', { mode: modeText(r) })} fields={[{ name: 'note', label: t('note'), required: true }]} />
            <OpForm compact path={`${A}/approval/decide-policy`} submit={t('reject')} needsKey fixed={{ requestId: r.request_id, approve: false }} effect={t('polDecideEffect', { mode: modeText(r) })} fields={[{ name: 'note', label: t('note'), required: true }]} />
          </Drawer> : null },
        ]} />
      </Card>
    </>
  }

  async function Recovery() {
    const [recs, objs] = await Promise.all([get('governanceRecovery'), get('recoveryObjections')])
    if (recs === null) return <ErrorState title={t('notAvailable')} />
    const open = recs.filter((r) => r.status === 'waiting' || r.status === 'approved'), past = recs.filter((r) => !(r.status === 'waiting' || r.status === 'approved')).slice(0, 20)
    const objFor = (id: unknown) => (objs ?? []).filter((o) => o.request_id === id)
    const card = (r: Row) => <div key={String(r.request_id)} className={g.req}>
      <p style={{ marginTop: 0 }}><StatusBadge tone={statusTone(r.status)}>{k(t, 'st_', r.status)}</StatusBadge> <strong>{k(t, 'route_', r.route ?? 'standard')}</strong> · {String(r.requested_by_name ?? '')} · {on(r.requested_at)}</p>
      <p>{String(r.reason ?? '')}</p>
      <ul className={s.plainList}>
        {r.effective_after ? <li>{t('earliest', { date: roleInstantText(r.effective_after, apartmentZone, lang) })}</li> : null}
        <li>{t('confirmations', { given: String(r.confirmations_given ?? 0), needed: String(r.confirmations_needed ?? 1) })}{r.confirmed_by_name ? ` · ${t('confirmedBy', { name: String(r.confirmed_by_name) })}` : ''}{r.confirmed2_by_name ? ` · ${t('confirmedBy', { name: String(r.confirmed2_by_name) })}` : ''}</li>
        <li>{t('objectionsOpen', { n: String(r.open_objections ?? 0) })}</li>
      </ul>
      {objFor(r.request_id).length ? <><h3>{t('objections')}</h3><ul className={s.plainList}>{objFor(r.request_id).map((o) => <li key={String(o.objection_id)}>
        <StatusBadge tone={statusTone(o.status)}>{k(t, 'st_', o.status)}</StatusBadge> {String(o.note ?? '')} <span className={s.sub}>{t('raisedBy', { name: String(o.raised_by_name ?? '') })} · {on(o.raised_at)}{o.close_note ? ` · ${String(o.close_note)}` : ''}</span>
        {o.status === 'open' && o.mine ? <Drawer quiet label={t('closeObjection')}><OpForm compact path={`${A}/governance/close-objection`} submit={t('closeObjection')} fixed={{ objectionId: o.objection_id }} effect={t('closeObjEffect')} fields={[{ name: 'note', label: t('note') }]} /></Drawer> : null}
        {o.status === 'open' && o.i_can_close && !o.mine ? <Drawer quiet label={t('resolveObjection')}><OpForm compact path={`${A}/governance/resolve-objection`} submit={t('resolveObjection')} fixed={{ objectionId: o.objection_id }} effect={t('resolveEffect')} fields={[{ name: 'note', label: t('note'), required: true }, { name: 'evidence', label: t('evidenceRef'), required: true }]} /></Drawer> : null}
      </li>)}</ul></> : null}
      {r.status === 'waiting' ? <div className={s.actions}>
        {r.i_can_confirm ? <Drawer label={t('confirmRec')}>
          <OpForm compact path={`${A}/governance/${r.route === 'exceptional' ? 'confirm-recovery-exceptional' : 'confirm-recovery'}`} submit={t('confirmYes')} needsKey fixed={{ requestId: r.request_id, approve: true }} effect={t('confirmRecEffect')} fields={[{ name: 'note', label: t('note'), required: true }, ...(r.route === 'exceptional' ? [{ name: 'authority', label: t('authority'), required: true }] : [])]} />
          <OpForm compact path={`${A}/governance/confirm-recovery`} submit={t('confirmNo')} needsKey fixed={{ requestId: r.request_id, approve: false }} effect={t('confirmRecEffect')} fields={[{ name: 'note', label: t('note'), required: true }]} />
        </Drawer> : null}
        {r.i_confirmed || r.i_confirmed2 ? <Drawer quiet label={t('revokeConf')}><OpForm compact path={`${A}/governance/revoke-confirmation`} submit={t('revokeConf')} fixed={{ requestId: r.request_id }} effect={t('revokeConfEffect')} fields={[{ name: 'note', label: t('note') }]} /></Drawer> : null}
        {r.i_can_object ? <Drawer quiet label={t('object')}><OpForm compact path={`${A}/governance/object-recovery`} submit={t('object')} needsKey fixed={{ requestId: r.request_id }} effect={t('objectEffect')} fields={[{ name: 'note', label: t('reason'), required: true }]} /></Drawer> : null}
        {r.i_can_complete ? <Drawer label={t('complete')}><OpForm compact path={`${A}/governance/complete-recovery`} submit={t('complete')} needsKey fixed={{ requestId: r.request_id }} effect={t('completeEffect')} fields={[]} /></Drawer> : null}
        {r.mine ? <Drawer quiet label={t('withdraw')}><OpForm compact path={`${A}/governance/withdraw-recovery`} submit={t('withdraw')} fixed={{ requestId: r.request_id }} effect={t('withdrawRecEffect')} fields={[{ name: 'note', label: t('note') }]} /></Drawer> : null}
      </div> : null}
    </div>
    // the two ways to ask for recovery in one split button, each form in a side panel
    return <>
      <ViewRow actions={isManager ? <SplitButton actions={[
        { id: 'ask', label: t('recAsk'), content: <OpForm compact closeAfter path={`${A}/governance/request-recovery`} submit={t('sendRequest')} needsKey effect={t('recAskEffect')} fields={[{ name: 'reason', label: t('reason'), required: true }]} /> },
        { id: 'exceptional', label: t('recExceptional'), content: <OpForm compact closeAfter path={`${A}/governance/request-recovery-exceptional`} submit={t('sendRequest')} needsKey effect={`${t('recAskEffect')} ${t('recExEffect')}`} fields={[{ name: 'reason', label: t('reason'), required: true }, { name: 'basis', label: t('basis'), required: true }]} /> },
      ]} /> : undefined}>{views}</ViewRow>
      <Card icon={['attention', 'lock']} title={t('recTitle')} line={t('recLead')}>
        {open.length ? open.map(card) : <p className={g.none}>{t('recNone')}</p>}
      </Card>
      {past.length ? <Card icon={['other', 'history']} title={t('decided')}>{past.map(card)}</Card> : null}
    </>
  }
}

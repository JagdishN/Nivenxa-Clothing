import { EmptyState, Money, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { getLang } from '@/lib/living/i18n'
import { translator } from '@/app/living/_ui/i18n'
import { CHANGE } from '@/app/living/_ui/text/changes'
import { impactNoteText, statusNoteText } from '@/lib/living/systemText'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from './OpForm'
import ActionButton from './ActionButton'
import { Buttons } from '@/app/living/_ui/Button'
import { Empty, Stack } from '@/app/living/_ui/PageTop'
import SidePanel from '@/app/living/_ui/SidePanel'
import Table from '@/app/living/_ui/Table'
import { monthText } from '@/app/living/_ui/dates'
import s from '@/app/living/_ui/ui.module.scss'

type Row = Record<string, string | number | boolean | null>
const STATUS_TONE: Record<string, Tone> = { proposed: 'wait', approved: 'info', applied: 'ok', rejected: 'bad', withdrawn: 'neutral', stale: 'bad', applying: 'info' }
const BASIS_TONE: Record<string, Tone> = { exact: 'ok', estimated: 'warn', partial: 'warn', undetermined: 'bad' }

/** Every configuration change waiting for, or past, a decision, with how its financial impact is known (exact, estimated, partial or undetermined). All decisions go through the database's approval rules
 *  (maker-checker, extra approval above an amount); this list only shows them and offers the next step. Nothing here applies a change directly. */
export default async function ChangeRequests({ apartmentId, changes, impacts, details, effects, kinds, kit }: { /** the page has the shared components (_ui/Kit.tsx) */ kit?: boolean; apartmentId: string; changes: Row[] | null; impacts: Row[] | null; details?: Row[] | null; effects?: Row[] | null; kinds?: string[] }) {
  const lang = await getLang(), t = translator(CHANGE, lang)
  const known = (p: string, v: unknown) => { const k = `${p}_${String(v)}` as keyof typeof CHANGE; return k in CHANGE ? t(k) : String(v ?? '') }
  const say = (v: Row[string]) => (v === null || v === undefined || v === '' ? t('notSet') : known('v', v))
  if (changes === null) return <EmptyState title={t('notAvailable')} />
  const rows = changes.filter((c) => !kinds || kinds.includes(String(c.kind))).sort((a, b) => String(b.proposed_at).localeCompare(String(a.proposed_at)))
  const imp = new Map((impacts ?? []).map((i) => [String(i.request_id), i]))
  const A = `apartments/${apartmentId}/ops/change`
  if (rows.length === 0) return kit ? <Empty icon="check" text={t('none')} /> : <EmptyState title={t('none')} hint={t('noneHint')} />
  // the database writes the impact note in English: known forms are shown in the reader's language; anything else (it may carry a database diagnostic)
  // is replaced by the translated summary, with the original kept under a disclosure marked as English
  const impactNote = (note: Row[string] | undefined, exact: boolean) => {
    const generic = (isExact: boolean) => <span className={s.sub}>{isExact ? t('exactNote') : t('unknownNote')}</span>
    if (!note) return generic(exact)
    const text = impactNoteText(String(note), lang)
    if (text !== null) return <span className={s.sub}>{text}</span>
    return <>{generic(exact)} <details><summary className={s.sub}>{t('techDetail')}</summary><span className={s.sub} lang="en">{String(note)}</span></details></>
  }
  const list = rows.map((c) => {
        const i = imp.get(String(c.request_id)); const basis = String(i?.basis ?? (c.impact_known ? 'exact' : 'undetermined')); const id = String(c.request_id); const st = String(c.status)
        const title = t('fromMonth', { kind: known('k', c.kind), m: kit ? monthText(c.effective_from, lang) : String(c.effective_from).slice(0, 7) })
        return (
        <section key={id} className={s.panel} aria-label={title}>
          <h3 style={{ marginTop: 0 }}>{title} <StatusBadge tone={STATUS_TONE[st] ?? 'neutral'}>{known('st', st)}</StatusBadge> <StatusBadge tone="neutral">{known('c', c.class)}</StatusBadge></h3>
          <p>{String(c.reason ?? '')}</p>
          {(details ?? []).some((d) => d.request_id === c.request_id) ? <ul>{(details ?? []).filter((d) => d.request_id === c.request_id).map((d, n) => <li key={n}>{d.subject ? t('flatN', { n: String(d.subject) }) : ''}{known('f', d.field)}: {say(d.previous)} → <strong>{say(d.proposed)}</strong></li>)}</ul> : null}
          {(effects ?? []).some((e) => e.request_id === c.request_id) ? <details><summary>{t('perFlat')}</summary>{kit ? <Table caption={t('beforeAfter')} rows={(effects ?? []).filter((e) => e.request_id === c.request_id)} rowKey={(e, n) => String(n)} columns={[
            { key: 'f', label: t('flat'), render: (e) => String(e.flat_no) }, { key: 'c', label: t('charge'), part: 'status', render: (e) => (e.component === 'maintenance' ? t('maintenance') : t('fixedWater')) },
            { key: 'b', label: t('now'), numeric: true, render: (e) => <Money value={e.amount_before} /> }, { key: 'a', label: t('after'), numeric: true, part: 'amount', render: (e) => <Money value={e.amount_after} /> },
          ]} /> : <div className={s.tableWrap}><table className={`${s.table} ${s.stack}`}><caption className={s.sr}>{t('beforeAfter')}</caption><thead><tr><th scope="col">{t('flat')}</th><th scope="col">{t('charge')}</th><th scope="col" className={s.num}>{t('now')}</th><th scope="col" className={s.num}>{t('after')}</th></tr></thead>
            <tbody>{(effects ?? []).filter((e) => e.request_id === c.request_id).map((e, n) => <tr key={n}><td data-label={t('flat')}>{String(e.flat_no)}</td><td data-label={t('charge')}>{e.component === 'maintenance' ? t('maintenance') : t('fixedWater')}</td><td data-label={t('now')} className={s.num}><Money value={e.amount_before} /></td><td data-label={t('after')} className={s.num}><Money value={e.amount_after} /></td></tr>)}</tbody></table></div>}</details> : null}
          <p><StatusBadge tone={kit && basis === 'undetermined' ? 'warn' : BASIS_TONE[basis] ?? 'bad'}>{known('b', basis)}</StatusBadge> {i?.impact_amount !== null && i?.impact_amount !== undefined ? <><Money value={i.impact_amount} />{i.impact_percent !== null && i.impact_percent !== undefined ? ` (${i.impact_percent}%)` : ''} </> : null}{impactNote(i?.note, Boolean(c.impact_known))}</p>
          {c.extra_approval ? <p><StatusBadge tone="warn">{t('extra')}</StatusBadge> <span className={s.sub}>{t('extraNote')}</span></p> : null}
          {c.status_note ? <p className={s.sub}>{statusNoteText(String(c.status_note), lang)}</p> : null}
          {kit ? <Buttons>
            {st === 'approved' ? <ActionButton path={`${A}/apply`} body={{ requestId: id, confirm: true }} label={t('apply')} confirm={t('applyConfirm')} /> : null}
            {st === 'proposed' ? <>
              <SidePanel label={t('approve')} title={`${t('approve')}: ${title}`}><OpForm path={`${A}/decide`} submit={t('approve')} fixed={{ requestId: id, approve: true, confirm: true }} effect={t('approveEffect')} fields={[{ name: 'note', label: t('decisionNote'), required: true }]} /></SidePanel>
              <SidePanel kind="secondary" label={t('reject')} title={`${t('reject')}: ${title}`}><OpForm path={`${A}/decide`} submit={t('reject')} fixed={{ requestId: id, approve: false, confirm: true }} effect={t('rejectEffect')} fields={[{ name: 'note', label: t('rejectWhy'), required: true }]} /></SidePanel>
            </> : null}
            {st === 'proposed' || st === 'approved' ? <SidePanel kind="text" label={t('withdraw')} title={`${t('withdraw')}: ${title}`}><OpForm path={`${A}/withdraw`} submit={t('withdraw')} fixed={{ requestId: id }} effect={t('withdrawEffect')} fields={[{ name: 'reason', label: t('withdrawWhy'), required: true }]} /></SidePanel> : null}
          </Buttons> : <div className={s.actions}>
            {st === 'proposed' ? <>
              <Drawer label={t('approve')} title={`${t('approve')}: ${title}`}><OpForm path={`${A}/decide`} submit={t('approve')} fixed={{ requestId: id, approve: true, confirm: true }} effect={t('approveEffect')} fields={[{ name: 'note', label: t('decisionNote'), required: true }]} /></Drawer>
              <Drawer quiet label={t('reject')} title={`${t('reject')}: ${title}`}><OpForm path={`${A}/decide`} submit={t('reject')} fixed={{ requestId: id, approve: false, confirm: true }} effect={t('rejectEffect')} fields={[{ name: 'note', label: t('rejectWhy'), required: true }]} /></Drawer>
            </> : null}
            {st === 'approved' ? <ActionButton path={`${A}/apply`} body={{ requestId: id, confirm: true }} label={t('apply')} confirm={t('applyConfirm')} /> : null}
            {st === 'proposed' || st === 'approved' ? <Drawer quiet label={t('withdraw')} title={`${t('withdraw')}: ${title}`}><OpForm path={`${A}/withdraw`} submit={t('withdraw')} fixed={{ requestId: id }} effect={t('withdrawEffect')} fields={[{ name: 'reason', label: t('withdrawWhy'), required: true }]} /></Drawer> : null}
          </div>}
        </section>) })
  return kit ? <Stack>{list}</Stack> : <div>{list}</div>
}

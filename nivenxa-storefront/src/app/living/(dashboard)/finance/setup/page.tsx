import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { translator, type T } from '@/app/living/_ui/i18n'
import { SETUP } from '@/app/living/_ui/text/setup'
import { GOV } from '@/app/living/_ui/text/govern'
import { EmptyState, PermissionState, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import Icon from '@/app/living/_ui/Icon'
import { LOCALE } from '@/app/living/_ui/i18n'
import l from '@/app/living/_ui/Lists.module.scss'
import Tabs from '../../Tabs'
import m from './MoneySetup.module.scss'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ChangeRequests from '../ChangeRequests'
import ImportPanel from '../ImportPanel'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Apartment setup: checklist, flats with their effective-dated configuration, occupancy, facilities, bulk import with review, and expected residents.
// Management only; imports, links and facilities are administrator only. A flat change is a proposal that goes through the approval rule (no shortcut).
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
type TS = T<typeof SETUP>
const rd = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); return r.ok ? (r.value as Row[]) : [] }
const num = (x: unknown) => Number(x ?? 0)
const k = (t: TS, prefix: string, v: unknown) => { const key = `${prefix}${String(v ?? '')}` as keyof typeof SETUP; return key in SETUP ? t(key) : String(v ?? '') }

export default async function SetupPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const lang = await getLang(); const t = translator(SETUP, lang), g = translator(GOV, lang)
  const admin = membership.role === 'admin'
  const shell = (body: React.ReactNode) => <Kit><PageTop title={navTitle(lang, 'financeSetup')} help={t('lead')} helpInHead />{body}</Kit>
  const dash = <span className={m.none}>—</span>
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return shell(<PermissionState title={t('managersOnly')} hint="" />)
  const sv = await readView(supabase, 'apartmentSetup', apartment.id, {}, { all: true })
  if (!sv.ok) return shell(<PermissionState title={t('managersOnly')} hint="" />)
  const setup = (sv.value as Row[])[0] ?? {}
  const [flats, expectedAll, members, batchesAll, facilities, changes, impacts, details, effects] = await Promise.all([
    rd(supabase, 'flatDirectory', apartment.id, {}, { all: true, order: 'flat_no' }),
    admin ? rd(supabase, 'expectedResidents', apartment.id, {}, { all: true, order: 'flat_no' }) : Promise.resolve([] as Row[]),
    admin ? rd(supabase, 'members', apartment.id, {}, { all: true }) : Promise.resolve([] as Row[]),
    admin ? rd(supabase, 'importBatches', apartment.id, {}, { all: true, order: 'created_at' }) : Promise.resolve([] as Row[]),
    rd(supabase, 'facilities', apartment.id, {}, { all: true, order: 'sort_order' }),
    rd(supabase, 'changeRequests', apartment.id, {}, { all: true }), rd(supabase, 'changeImpact', apartment.id, {}, { all: true }), rd(supabase, 'changeDetails', apartment.id, {}, { all: true }), rd(supabase, 'changeFlatEffects', apartment.id, {}, { all: true, order: 'flat_no' })])
  const expected = expectedAll.filter((e) => e.status === 'expected')
  const batches = batchesAll.filter((b) => b.status === 'staged').slice(-3)
  const staged = await Promise.all(batches.map(async (b) => ({ b, rows: await rd(supabase, 'importRows', apartment.id, { batch_id: String(b.batch_id) }, { all: true, order: 'row_no' }) })))
  const many = (n: number, one: Parameters<TS>[0], other: Parameters<TS>[0]) => (n === 1 ? t(one) : t(other, { n }))
  const check: [string, boolean, string][] = [
    [t('c_flats'), num(setup.flats) > 0, `${many(num(setup.flats), 'c_flats1', 'c_flatsN')}, ${many(num(setup.blocks), 'c_blocks1', 'c_blocksN')}`],
    [t('c_area'), num(setup.flats_without_area) === 0, many(num(setup.flats_without_area), 'c_areaD1', 'c_areaD')],
    [t('c_resp'), num(setup.flats_without_responsible) === 0, many(num(setup.flats_without_responsible), 'c_respD1', 'c_respD')],
    [t('c_people'), num(setup.administrators) > 0 && num(setup.treasurers) > 0, `${many(num(setup.administrators), 'c_admins1', 'c_adminsN')}, ${many(num(setup.treasurers), 'c_treas1', 'c_treasN')}`],
    [t('c_bank'), num(setup.bank_accounts) > 0, many(num(setup.bank_accounts), 'c_bankD1', 'c_bankD')],
    [t('c_region'), !!setup.regional_settings, setup.regional_settings ? t('c_set') : t('c_notSet')],
  ]
  const flatOpts = flats.map((f) => ({ value: String(f.flat_id), label: t('flatN', { n: String(f.flat_no) }) }))
  const memberOpts = members.map((m) => ({ value: String(m.membership_id), label: String(m.email) }))
  // a standard facility is named by its catalogue code (translated); one the apartment added keeps the name it was given
  const facName = (f: Row) => { const key = `fac_${String(f.catalog_code ?? '')}` as keyof typeof GOV; return f.standard && key in GOV ? g(key) : String(f.name ?? '') }
  const A = `apartments/${apartment.id}/ops`
  const done = check.filter((c) => c[1]).length, inUse = facilities.filter((f) => f.enabled).length

  // the actions of the page in one split button (owner design "Configuration · Money setup"): the same forms as before, each in a side panel
  const propose = (
    <>
      <p className={s.sub}>{t('changeLead')}</p>
      <OpForm compact path={`${A}/change/propose-flat-config`} submit={t('sendApproval')} effect={t('flatEffect', { flatId: '{flatId}', effectiveFrom: '{effectiveFrom}' })} fields={[
        { name: 'flatId', label: t('flat'), type: 'select', options: flatOpts, required: true }, { name: 'effectiveFrom', label: t('effectiveFrom'), type: 'month', required: true },
        { name: 'area', label: t('area'), type: 'number' }, { name: 'eligible', label: t('eligible'), type: 'checkbox' }, { name: 'flatType', label: t('flatType') }, { name: 'reason', label: t('reason10'), required: true }]} />
    </>
  )
  const occupancy = (
    <>
      <p className={s.sub}>{t('occupancyLead')}</p>
      <OpForm compact path={`${A}/occupancy/set`} submit={t('saveOcc')} effect={t('occEffect', { flatId: '{flatId}', status: '{status}', from: '{from}' })} fields={[
        { name: 'flatId', label: t('flat'), type: 'select', options: flatOpts, required: true }, { name: 'from', label: t('from'), type: 'date', required: true },
        { name: 'status', label: t('status'), type: 'select', required: true, options: [{ value: 'occupied', label: t('occ_occupied') }, { value: 'vacant', label: t('occ_vacant') }] },
        { name: 'occupant', label: t('occupant'), type: 'select', options: [{ value: 'owner', label: t('occ_owner') }, { value: 'tenant', label: t('occ_tenant') }, { value: 'other', label: t('occ_other') }] }, { name: 'note', label: t('noteOpt') }]} />
    </>
  )
  const actions = <SplitButton actions={[
    { id: 'propose', label: t('proposeFlat'), icon: 'pencil', content: propose },
    { id: 'occupancy', label: t('occupancy'), content: occupancy },
    ...(admin ? [
      { id: 'importFlats', label: t('importFlats'), content: <ImportPanel apartmentId={apartment.id} kind="flats" label={t('importFlats')} /> },
      { id: 'importResidents', label: t('importResidents'), content: <ImportPanel apartmentId={apartment.id} kind="residents" label={t('importResidents')} /> },
    ] : []),
  ]} />

  // the checklist: each item with Done or To do, its detail on the right
  const checklist = (
    <Card icon={['payment', 'check']} title={t('checklist')} actions={<span className={m.count} data-all={done === check.length || undefined}>{t('doneOf', { done, all: check.length })}</span>}>
      <ul className={m.checks}>{check.map(([label, ok, d]) => (
        <li key={label}><StatusBadge tone={ok ? 'ok' : 'warn'}>{ok ? t('done') : t('todo')}</StatusBadge><span className={m.checkName}>{label}</span><span className={m.checkDetail}>{d}</span></li>
      ))}</ul>
      <p className={m.also}>{t('more')}: <Link href="/living/finance/governance">{t('linkPeople')}</Link> · <Link href="/living/finance/opening">{t('linkOpening')}</Link> · <Link href="/living/finance/audit">{t('linkAudit')}</Link></p>
    </Card>
  )

  // facilities and services as switches in a grid, the ones in use tinted green; turning one on or off asks first, exactly as before
  const tile = (f: Row) => (
    <li key={String(f.facility_id ?? f.catalog_code)} className={m.facility} data-on={f.enabled || undefined}>
      <span className={m.facName}>{facName(f)}{f.standard ? null : <small> · {g('fOwn')}</small>}{f.note ? <small> · {String(f.note)}</small> : null}</span>
      {admin
        ? <ActionButton toggle={{ on: !!f.enabled, name: facName(f) }} path={f.standard ? `${A}/facility/set-enabled` : `${A}/facility/set-active`} label={f.enabled ? g('fTurnOff') : g('fTurnOn')} body={f.standard ? { catalogCode: f.catalog_code, enabled: !f.enabled } : { facilityId: f.facility_id, enabled: !f.enabled }} confirm={g('fToggleEffect', { name: facName(f) })} />
        : <span className={m.state}>{f.enabled ? g('fOn') : g('fOff')}</span>}
    </li>
  )
  const SHOWN = 12, first = facilities.slice(0, SHOWN), rest = facilities.slice(SHOWN)
  const facilitiesCard = (
    <Card icon={['money', 'settings']} title={g('fTitle')} line={g('fLead')} actions={<span className={m.head}>
      <span className={m.inUse}><Icon name="check" size={16} />{t('inUseN', { n: inUse })}</span>
      {admin ? <SidePanel kind="secondary" icon="plus" label={g('fAdd')}>
        <OpForm compact path={`${A}/facility/add-custom`} submit={g('fAdd')} effect={g('fAddEffect', { name: '{name}' })} fields={[
          { name: 'kind', label: g('fKind'), type: 'select', required: true, options: [{ value: 'facility', label: g('fFacility') }, { value: 'service', label: g('fService') }] }, { name: 'name', label: g('fName'), required: true }, { name: 'note', label: g('fNote') }]} />
      </SidePanel> : null}
    </span>}>
      <ul className={m.facilities}>{first.map(tile)}</ul>
      {rest.length ? <details className={m.more}><summary>{t('showAllN', { n: facilities.length })}<Icon name="chevronRight" size={16} /></summary><ul className={m.facilities}>{rest.map(tile)}</ul></details> : null}
    </Card>
  )

  const flatsView = (
    <>
      <Card icon={['billing', 'building']} title={t('flats')} line={t('flatsLine')}>
        <Table plain caption={t('flats')} rows={flats} rowKey={(f) => String(f.flat_id)} empty={<EmptyState title={t('noFlats')} hint={admin ? t('noFlatsHint') : undefined} />} columns={[
          { key: 'f', label: t('colFlat'), part: 'name', render: (f) => <strong>{t('flatN', { n: String(f.flat_no) })}</strong> },
          { key: 'b', label: t('colBlock'), render: (f) => (f.block_code ? String(f.block_code) : dash) },
          { key: 'a', label: t('colArea'), numeric: true, render: (f) => (f.chargeable_area_now == null ? <span className={m.none}>{t('notSet')}</span> : Number(f.chargeable_area_now).toLocaleString(LOCALE[lang])) },
          { key: 'e', label: t('colEligible'), render: (f) => (f.eligible_now ? t('yes') : t('no')) },
          { key: 'c', label: t('colClass'), render: (f) => (f.classification_now ? String(f.classification_now) : dash) },
          { key: 'o', label: t('colOcc'), part: 'status', render: (f) => <>{f.occupancy_now ? k(t, 'occ_', f.occupancy_now) : <span className={m.none}>{t('notRecorded')}</span>}{f.occupant_now ? ` (${k(t, 'occ_', f.occupant_now)})` : ''}</> },
          { key: 'r', label: t('colResidents'), numeric: true, render: (f) => num(f.residents_linked) },
        ]} />
        <ChangeRequests kit apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={['flat_config']} />
      </Card>
      {admin ? <Card icon={['other', 'users']} title={t('expected')} line={t('expectedLine')}>
        <p className={s.sub}>{t('expectedLead')}</p>
        {expected.length === 0 ? <EmptyState title={t('noneWaiting')} /> : <ul className={l.rows}>{expected.map((e) => (
          <li key={String(e.expected_id)}><span className={l.rowMain}><strong>{String(e.full_name ?? e.email)}</strong> · {t('flatN', { n: String(e.flat_no) })} · {String(e.relationship ?? '')}{e.responsible ? ` · ${t('responsible')}` : ''} <span className={s.sub}>{String(e.email ?? '')}</span></span>
            <span className={l.actions}>
              <Drawer quiet label={t('linkMember')} title={String(e.full_name ?? e.email)}><OpForm compact path={`${A}/resident/link-expected`} submit={t('linkMember')} fixed={{ expectedId: e.expected_id }} effect={t('linkEffect', { membershipId: '{membershipId}' })} fields={[{ name: 'membershipId', label: t('member'), type: 'select', options: memberOpts, required: true }]} /></Drawer>
              <ActionButton path={`${A}/resident/cancel-expected`} label={t('cancel')} quiet body={{ expectedId: e.expected_id }} confirm={t('cancelConfirm')} />
            </span></li>))}</ul>}
      </Card> : null}
    </>
  )

  // bulk import: the batches waiting for review; the two uploads are in the split button
  const importView = (
    <Card icon={['other', 'upload']} title={t('import')} line={t('importLine')}>
      <p className={s.sub}>{t('importLead')}</p>
      {staged.length === 0 ? <p className={m.none}>{t('noImports')}</p> : null}
      {staged.map(({ b, rows }) => (
        <div key={String(b.batch_id)} className={m.batch}><h3>{t('awaiting', { kind: k(t, 'kind_', b.kind), source: String(b.source_name ?? '') })}</h3>
          <p>{t('counts', { valid: num(b.valid_count), warn: num(b.warning_count), err: num(b.error_count) })}</p>
          <Table plain caption={t('import')} rows={rows.slice(0, 200)} rowKey={(r) => String(r.row_no)} columns={[
            { key: 'n', label: t('colRow'), part: 'name', render: (r) => String(r.row_no) },
            { key: 's', label: t('status'), part: 'status', render: (r) => <StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'warning' ? 'warn' : 'ok'}>{k(t, 'rs_', r.status)}</StatusBadge> },
            { key: 'd', label: t('colData'), render: (r) => Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ') },
            { key: 'm', label: t('colMessages'), render: (r) => (Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : '') },
          ]} />
          <div className={s.actions}>{num(b.error_count) === 0 ? <ActionButton path={`${A}/import/confirm`} label={t('confirmImport')} body={{ batchId: b.batch_id }} needsKey confirm={num(b.valid_count) + num(b.warning_count) === 1 ? t('importEffect1') : t('importEffect', { n: num(b.valid_count) + num(b.warning_count) })} /> : null}<ActionButton path={`${A}/import/discard`} label={t('discard')} quiet body={{ batchId: b.batch_id }} confirm={t('discardConfirm')} /></div>
        </div>))}
    </Card>
  )

  return shell(
    <Tabs label={t('viewsLabel')} actions={actions} tabs={[
      { id: 'checklist', label: t('vChecklist'), content: <div className={m.split}>{checklist}{facilitiesCard}</div> },
      { id: 'flats', label: t('flats'), content: flatsView },
      ...(admin ? [{ id: 'import', label: t('import'), content: importView }] : []),
    ]} />
  )
}

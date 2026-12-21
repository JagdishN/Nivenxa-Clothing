import Link from 'next/link'
import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { getLang } from '@/lib/living/i18n'
import { translator, type T } from '@/app/living/_ui/i18n'
import { SETUP } from '@/app/living/_ui/text/setup'
import { GOV } from '@/app/living/_ui/text/govern'
import { DataTable, EmptyState, PageHeader, PermissionState, Section, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import Drawer from '@/app/living/_ui/Drawer'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ChangeRequests from '../ChangeRequests'
import ImportPanel from '../ImportPanel'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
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
  const shell = (body: React.ReactNode) => <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'financeSetup')} sub={t('lead')} />{body}</div>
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
  const check: [string, boolean, string][] = [
    [t('c_flats'), num(setup.flats) > 0, t('c_flatsD', { flats: num(setup.flats), blocks: num(setup.blocks) })],
    [t('c_area'), num(setup.flats_without_area) === 0, t('c_areaD', { n: num(setup.flats_without_area) })],
    [t('c_resp'), num(setup.flats_without_responsible) === 0, t('c_respD', { n: num(setup.flats_without_responsible) })],
    [t('c_people'), num(setup.administrators) > 0 && num(setup.treasurers) > 0, t('c_peopleD', { a: num(setup.administrators), t: num(setup.treasurers) })],
    [t('c_bank'), num(setup.bank_accounts) > 0, t('c_bankD', { n: num(setup.bank_accounts) })],
    [t('c_region'), !!setup.regional_settings, setup.regional_settings ? t('c_set') : t('c_notSet')],
  ]
  const flatOpts = flats.map((f) => ({ value: String(f.flat_id), label: t('flatN', { n: String(f.flat_no) }) }))
  const memberOpts = members.map((m) => ({ value: String(m.membership_id), label: String(m.email) }))
  // a standard facility is named by its catalogue code (translated); one the apartment added keeps the name it was given
  const facName = (f: Row) => { const key = `fac_${String(f.catalog_code ?? '')}` as keyof typeof GOV; return f.standard && key in GOV ? g(key) : String(f.name ?? '') }
  const A = `apartments/${apartment.id}/ops`
  return shell(<>
    <div className={s.cards}><StatCard label={t('flats')} value={num(setup.flats)} /><StatCard label={t('expected')} value={num(setup.residents_expected)} /><StatCard label={t('facilitiesOn')} value={num(setup.facilities_enabled)} /></div>
    <Section title={t('checklist')}>
      <ul className={s.plainList}>{check.map(([label, ok, d]) => <li key={label}><StatusBadge tone={ok ? 'ok' : 'warn'}>{ok ? t('done') : t('todo')}</StatusBadge> {label} <span className={s.sub}>({d})</span></li>)}</ul>
      <p className={s.sub}>{t('more')}: <Link href="/living/finance/governance">{t('linkPeople')}</Link> · <Link href="/living/finance/opening">{t('linkOpening')}</Link> · <Link href="/living/finance/audit">{t('linkAudit')}</Link></p>
    </Section>
    <Section title={t('flats')} actions={<div className={s.actions}>
      <Drawer label={t('proposeFlat')}>
        <p className={s.sub}>{t('changeLead')}</p>
        <OpForm compact path={`${A}/change/propose-flat-config`} submit={t('sendApproval')} effect={t('flatEffect', { flatId: '{flatId}', effectiveFrom: '{effectiveFrom}' })} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', options: flatOpts, required: true }, { name: 'effectiveFrom', label: t('effectiveFrom'), type: 'month', required: true },
          { name: 'area', label: t('area'), type: 'number' }, { name: 'eligible', label: t('eligible'), type: 'checkbox' }, { name: 'flatType', label: t('flatType') }, { name: 'reason', label: t('reason10'), required: true }]} />
      </Drawer>
      <Drawer quiet label={t('occupancy')}>
        <p className={s.sub}>{t('occupancyLead')}</p>
        <OpForm compact path={`${A}/occupancy/set`} submit={t('saveOcc')} effect={t('occEffect', { flatId: '{flatId}', status: '{status}', from: '{from}' })} fields={[
          { name: 'flatId', label: t('flat'), type: 'select', options: flatOpts, required: true }, { name: 'from', label: t('from'), type: 'date', required: true },
          { name: 'status', label: t('status'), type: 'select', required: true, options: [{ value: 'occupied', label: t('occ_occupied') }, { value: 'vacant', label: t('occ_vacant') }] },
          { name: 'occupant', label: t('occupant'), type: 'select', options: [{ value: 'owner', label: t('occ_owner') }, { value: 'tenant', label: t('occ_tenant') }, { value: 'other', label: t('occ_other') }] }, { name: 'note', label: t('noteOpt') }]} />
      </Drawer>
    </div>}>
      <DataTable<Row> caption={t('flats')} rows={flats} rowKey={(f) => String(f.flat_id)} empty={<EmptyState title={t('noFlats')} hint={admin ? t('noFlatsHint') : undefined} />} columns={[
        { key: 'f', label: t('colFlat'), render: (f) => String(f.flat_no) },
        { key: 'b', label: t('colBlock'), render: (f) => String(f.block_code ?? '') },
        { key: 'a', label: t('colArea'), numeric: true, render: (f) => (f.chargeable_area_now == null ? t('notSet') : String(f.chargeable_area_now)) },
        { key: 'e', label: t('colEligible'), render: (f) => (f.eligible_now ? t('yes') : t('no')) },
        { key: 'c', label: t('colClass'), render: (f) => String(f.classification_now ?? '') },
        { key: 'o', label: t('colOcc'), render: (f) => <>{f.occupancy_now ? k(t, 'occ_', f.occupancy_now) : t('notRecorded')}{f.occupant_now ? ` (${k(t, 'occ_', f.occupant_now)})` : ''}</> },
        { key: 'r', label: t('colResidents'), numeric: true, render: (f) => num(f.residents_linked) },
      ]} />
      <ChangeRequests apartmentId={apartment.id} changes={changes} impacts={impacts} details={details} effects={effects} kinds={['flat_config']} />
    </Section>
    <Section title={g('fTitle')} actions={admin ? <Drawer label={g('fAdd')}>
      <OpForm compact path={`${A}/facility/add-custom`} submit={g('fAdd')} effect={g('fAddEffect', { name: '{name}' })} fields={[
        { name: 'kind', label: g('fKind'), type: 'select', required: true, options: [{ value: 'facility', label: g('fFacility') }, { value: 'service', label: g('fService') }] }, { name: 'name', label: g('fName'), required: true }, { name: 'note', label: g('fNote') }]} />
    </Drawer> : undefined}>
      <p className={s.sub}>{g('fLead')}</p>
      {(['facility', 'service'] as const).map((kind) => { const list = facilities.filter((f) => f.kind === kind); return list.length ? <div key={kind}>
        <h3>{kind === 'facility' ? g('fFacility') : g('fService')}</h3>
        <ul className={s.plainList}>{list.map((f) => <li key={String(f.facility_id ?? f.catalog_code)}>
          <StatusBadge tone={f.enabled ? 'ok' : 'neutral'}>{f.enabled ? g('fOn') : g('fOff')}</StatusBadge> {facName(f)}{f.standard ? '' : <span className={s.sub}> · {g('fOwn')}</span>}{f.note ? <span className={s.sub}> · {String(f.note)}</span> : null}{' '}
          {admin ? <ActionButton quiet path={f.standard ? `${A}/facility/set-enabled` : `${A}/facility/set-active`} label={f.enabled ? g('fTurnOff') : g('fTurnOn')} body={f.standard ? { catalogCode: f.catalog_code, enabled: !f.enabled } : { facilityId: f.facility_id, enabled: !f.enabled }} confirm={g('fToggleEffect', { name: facName(f) })} /> : null}
        </li>)}</ul></div> : null })}
    </Section>
    {admin ? <>
      <Section title={t('import')} actions={<div className={s.actions}><Drawer label={t('importFlats')}><ImportPanel apartmentId={apartment.id} kind="flats" label={t('importFlats')} /></Drawer><Drawer quiet label={t('importResidents')}><ImportPanel apartmentId={apartment.id} kind="residents" label={t('importResidents')} /></Drawer></div>}>
        <p className={s.sub}>{t('importLead')}</p>
        {staged.map(({ b, rows }) => (
          <div key={String(b.batch_id)} className={s.panel}><h3 style={{ marginTop: 0 }}>{t('awaiting', { kind: k(t, 'kind_', b.kind), source: String(b.source_name ?? '') })}</h3>
            <p>{t('counts', { valid: num(b.valid_count), warn: num(b.warning_count), err: num(b.error_count) })}</p>
            <DataTable<Row> caption={t('import')} rows={rows.slice(0, 200)} rowKey={(r) => String(r.row_no)} columns={[
              { key: 'n', label: t('colRow'), render: (r) => String(r.row_no) },
              { key: 's', label: t('status'), render: (r) => <StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'warning' ? 'warn' : 'ok'}>{k(t, 'rs_', r.status)}</StatusBadge> },
              { key: 'd', label: t('colData'), render: (r) => Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ') },
              { key: 'm', label: t('colMessages'), render: (r) => (Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : '') },
            ]} />
            <div className={s.actions}>{num(b.error_count) === 0 ? <ActionButton path={`${A}/import/confirm`} label={t('confirmImport')} body={{ batchId: b.batch_id }} needsKey confirm={t('importEffect', { n: num(b.valid_count) + num(b.warning_count) })} /> : null}<ActionButton path={`${A}/import/discard`} label={t('discard')} quiet body={{ batchId: b.batch_id }} confirm={t('discardConfirm')} /></div>
          </div>))}
      </Section>
      <Section title={t('expected')}>
        <p className={s.sub}>{t('expectedLead')}</p>
        {expected.length === 0 ? <EmptyState title={t('noneWaiting')} /> : <ul className={s.plainList}>{expected.map((e) => (
          <li key={String(e.expected_id)}><strong>{String(e.full_name ?? e.email)}</strong> · {t('flatN', { n: String(e.flat_no) })} · {String(e.relationship ?? '')}{e.responsible ? ` · ${t('responsible')}` : ''} <span className={s.sub}>{String(e.email ?? '')}</span>
            <div className={s.actions}>
              <Drawer quiet label={t('linkMember')} title={String(e.full_name ?? e.email)}><OpForm compact path={`${A}/resident/link-expected`} submit={t('linkMember')} fixed={{ expectedId: e.expected_id }} effect={t('linkEffect', { membershipId: '{membershipId}' })} fields={[{ name: 'membershipId', label: t('member'), type: 'select', options: memberOpts, required: true }]} /></Drawer>
              <ActionButton path={`${A}/resident/cancel-expected`} label={t('cancel')} quiet body={{ expectedId: e.expected_id }} confirm={t('cancelConfirm')} />
            </div></li>))}</ul>}
      </Section>
    </> : null}
  </>)
}

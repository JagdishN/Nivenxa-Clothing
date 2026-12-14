import { requireMembership } from '@/lib/living/auth'
import { readView } from '@/lib/living/api/finance'
import { EmptyState, ErrorState, PageHeader, StatCard, StatusBadge } from '@/app/living/_ui/ui'
import OpForm from '../OpForm'
import ActionButton from '../ActionButton'
import ChangeRequests from '../ChangeRequests'
import ImportPanel from '../ImportPanel'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'

// Apartment setup: checklist, flats with their effective-dated configuration, occupancy, bulk import with review, and expected residents. Management only; imports and links are administrator only.
export const dynamic = 'force-dynamic'
type Row = Record<string, string | number | boolean | null>
const rd = async (...a: Parameters<typeof readView>) => { const r = await readView(...a); return { value: r.ok ? (r.value as Row[]) : [] } }
const num = (x: unknown) => Number(x ?? 0)

export default async function SetupPage() {
  const { supabase, apartment, membership } = await requireMembership()
  const admin = membership.role === 'admin'
  if (membership.role !== 'admin' && membership.role !== 'treasurer') return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Apartment setup" /><ErrorState title="Apartment setup is for the apartment's managers." /></div>
  const sv = await readView(supabase, 'apartmentSetup', apartment.id, {}, { all: true })
  if (!sv.ok) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title="Apartment setup" /><ErrorState title="Apartment setup is for the apartment's managers." /></div>
  const setup = (sv.value as Row[])[0] ?? {}
  const flats = ((await rd(supabase, 'flatDirectory', apartment.id, {}, { all: true, order: 'flat_no' })).value ?? []) as Row[]
  const expected = admin ? (((await rd(supabase, 'expectedResidents', apartment.id, {}, { all: true, order: 'flat_no' })).value ?? []) as Row[]).filter((e) => e.status === 'expected') : []
  const members = admin ? (((await rd(supabase, 'members', apartment.id, {}, { all: true })).value ?? []) as Row[]) : []
  const batches = admin ? (((await rd(supabase, 'importBatches', apartment.id, {}, { all: true, order: 'created_at' })).value ?? []) as Row[]).filter((b) => b.status === 'staged').slice(-3) : []
  const staged = await Promise.all(batches.map(async (b) => ({ b, rows: (((await rd(supabase, 'importRows', apartment.id, { batch_id: String(b.batch_id) }, { all: true, order: 'row_no' })).value ?? []) as Row[]) })))
  const check: [string, boolean, string][] = [
    ['Blocks and flats added', num(setup.flats) > 0, `${num(setup.flats)} flat(s), ${num(setup.blocks)} block(s)`],
    ['Every flat has a chargeable area or is configured', num(setup.flats_without_area) === 0, `${num(setup.flats_without_area)} flat(s) without an area`],
    ['Every flat has a responsible person', num(setup.flats_without_responsible) === 0, `${num(setup.flats_without_responsible)} flat(s) without one`],
    ['An administrator and a treasurer are set', num(setup.administrators) > 0 && num(setup.treasurers) > 0, `${num(setup.administrators)} administrator(s), ${num(setup.treasurers)} treasurer(s)`],
    ['A bank account exists', num(setup.bank_accounts) > 0, `${num(setup.bank_accounts)} bank account(s)`],
    ['Regional settings chosen', !!setup.regional_settings, setup.regional_settings ? 'set' : 'not set'],
  ]
  const [changes, impacts, details, effects] = await Promise.all([rd(supabase, 'changeRequests', apartment.id, {}, { all: true }), rd(supabase, 'changeImpact', apartment.id, {}, { all: true }), rd(supabase, 'changeDetails', apartment.id, {}, { all: true }), rd(supabase, 'changeFlatEffects', apartment.id, {}, { all: true, order: 'flat_no' })])
  const flatOpts = flats.map((f) => ({ value: String(f.flat_id), label: `Flat ${f.flat_no}` }))
  const memberOpts = members.map((m) => ({ value: String(m.membership_id), label: String(m.email) }))
  return (
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title="Apartment setup" sub="Flats, their area, eligibility and classification from a chosen month, who lives in each, and bulk import with a review step." />
      <div className={s.cards}><StatCard label="Flats" value={num(setup.flats)} /><StatCard label="Expected residents" value={num(setup.residents_expected)} /><StatCard label="Facilities in use" value={num(setup.facilities_enabled)} /></div>
      <section aria-label="Setup checklist"><h2>Checklist</h2>
        <ul>{check.map(([t, ok, d]) => <li key={t}><StatusBadge tone={ok ? 'ok' : 'warn'}>{ok ? 'Done' : 'To do'}</StatusBadge> {t} <span className={s.sub}>({d})</span></li>)}</ul></section>
      <section aria-label="Flats"><h2>Flats</h2>
        {flats.length === 0 ? <EmptyState title="No flats yet" hint="Import a spreadsheet below." /> : (
          <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Flats and their configuration today</caption>
            <thead><tr><th scope="col">Flat</th><th scope="col">Block</th><th className={s.num} scope="col">Chargeable area</th><th scope="col">Eligible now</th><th scope="col">Classification</th><th scope="col">Occupancy</th><th className={s.num} scope="col">Residents</th></tr></thead>
            <tbody>{flats.map((f) => <tr key={String(f.flat_id)}><td>{String(f.flat_no)}</td><td>{String(f.block_code ?? '')}</td><td className={s.num}>{f.chargeable_area_now ?? 'Not set'}</td><td>{f.eligible_now ? 'Yes' : 'No'}</td><td>{String(f.classification_now ?? '')}</td><td>{String(f.occupancy_now ?? 'Not recorded')}{f.occupant_now ? ` (${f.occupant_now})` : ''}</td><td className={s.num}>{num(f.residents_linked)}{num(f.residents_expected) ? ` + ${num(f.residents_expected)} expected` : ''}</td></tr>)}</tbody></table></div>)}
      </section>
      <section aria-label="Configuration">
        <h2>Change a flat from a month</h2>
        <p className={s.sub}>The change is proposed first, then approved and applied under your apartment&apos;s approval rule. It applies from the month you choose. Bills already published for earlier months are not recalculated, and the flat&apos;s creation date is never used to decide eligibility.</p>
        <OpForm title="Flat configuration" path={`apartments/${apartment.id}/ops/change/propose-flat-config`} submit="Send for approval" fields={[
          { name: 'flatId', label: 'Flat', type: 'select', options: flatOpts, required: true }, { name: 'effectiveFrom', label: 'Effective from (YYYY-MM)', type: 'month', required: true },
          { name: 'area', label: 'Chargeable area (sq ft), blank to keep', type: 'number' }, { name: 'eligible', label: 'Eligible for billing from this month', type: 'checkbox' }, { name: 'flatType', label: 'Classification, blank to keep' }, { name: 'reason', label: 'Reason (at least 10 characters)', required: true }]} />
        <ChangeRequests apartmentId={apartment.id} changes={changes.value} impacts={impacts.value} details={details.value} effects={effects.value} kinds={['flat_config']} />
        <OpForm title="Occupancy (kept separate from who pays)" path={`apartments/${apartment.id}/ops/occupancy/set`} submit="Save occupancy" fields={[
          { name: 'flatId', label: 'Flat', type: 'select', options: flatOpts, required: true }, { name: 'from', label: 'From', type: 'date', required: true },
          { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'occupied', label: 'Occupied' }, { value: 'vacant', label: 'Vacant' }] },
          { name: 'occupant', label: 'Occupant', type: 'select', options: [{ value: 'owner', label: 'Owner' }, { value: 'tenant', label: 'Tenant' }, { value: 'other', label: 'Other' }] }, { name: 'note', label: 'Note (optional)' }]} />
      </section>
      {admin ? (<>
        <section aria-label="Import"><h2>Bulk import</h2>
          <p className={s.sub}>Columns are recognised by name (flat number, block, area, eligible, name, email, relationship, responsible). Nothing is applied until you confirm the review.</p>
          <ImportPanel apartmentId={apartment.id} kind="flats" label="Import flats" />
          <ImportPanel apartmentId={apartment.id} kind="residents" label="Import residents" />
          {staged.map(({ b, rows }) => (
            <div key={String(b.batch_id)} className={s.panel}><h3 style={{ marginTop: 0 }}>Awaiting confirmation: {String(b.kind)} from {String(b.source_name)}</h3>
              <p>{num(b.valid_count)} valid, {num(b.warning_count)} warning(s), {num(b.error_count)} error(s).</p>
              <div className={s.tableWrap}><table className={s.table}><caption className={s.sr}>Staged rows</caption><thead><tr><th scope="col">Row</th><th scope="col">Status</th><th scope="col">Data</th><th scope="col">Messages</th></tr></thead>
                <tbody>{rows.slice(0, 200).map((r) => <tr key={String(r.row_no)}><td>{String(r.row_no)}</td><td><StatusBadge tone={r.status === 'error' ? 'bad' : r.status === 'warning' ? 'warn' : 'ok'}>{String(r.status)}</StatusBadge></td><td>{Object.values((r.normalized ?? r.raw ?? {}) as Record<string, unknown>).join(' · ')}</td><td>{Array.isArray(r.messages) ? (r.messages as unknown[]).join('; ') : String(r.messages ?? '')}</td></tr>)}</tbody></table></div>
              <div className={s.actions}>{num(b.error_count) === 0 ? <ActionButton path={`apartments/${apartment.id}/ops/import/confirm`} label="Confirm import" body={{ batchId: b.batch_id }} needsKey /> : null}<ActionButton path={`apartments/${apartment.id}/ops/import/discard`} label="Discard" quiet body={{ batchId: b.batch_id }} /></div>
            </div>))}
        </section>
        <section aria-label="Expected residents"><h2>Expected residents</h2>
          <p className={s.sub}>People named in an import who have not joined yet. When they sign up, link them to their flat.</p>
          {expected.length === 0 ? <EmptyState title="No one is waiting" /> : expected.map((e) => (
            <div key={String(e.expected_id)} className={s.panel}><p><strong>{String(e.full_name ?? e.email)}</strong> · flat {String(e.flat_no)} · {String(e.relationship)}{e.responsible ? ' · responsible' : ''} <span className={s.sub}>{String(e.email ?? '')}</span></p>
              <OpForm compact path={`apartments/${apartment.id}/ops/resident/link-expected`} submit="Link to a member" fixed={{ expectedId: e.expected_id }} fields={[{ name: 'membershipId', label: 'Member', type: 'select', options: memberOpts, required: true }]} />
              <ActionButton path={`apartments/${apartment.id}/ops/resident/cancel-expected`} label="Cancel" quiet body={{ expectedId: e.expected_id }} confirm="Remove this expected resident?" /></div>))}
        </section></>) : null}
    </div>
  )
}

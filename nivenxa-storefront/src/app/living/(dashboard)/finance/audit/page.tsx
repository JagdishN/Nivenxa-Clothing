import { ErrorState, PermissionState } from '@/app/living/_ui/ui'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import { buttonClass } from '@/app/living/_ui/Button'
import a from './Audit.module.scss'
import { translator, type T } from '@/app/living/_ui/i18n'
import { AUDIT } from '@/app/living/_ui/text/audit'
import { moneyCtx, Pager, pageParam, str, type Row } from '../_money/kit'
import { getApartmentRegion } from '@/lib/living/region'
import { nextDay, startOfDay } from '@/lib/living/zoneDates'
import { formatInstant } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Audit history: fnd_audit_events, read-only (the database lets managers read it and nobody change it). Paged and filtered in the database.
// An entry is described by its object type and the last word of its action code, in plain words. Prompt C (23 Dec): the internal code is no longer shown; a code with no
// translated name is written out as words ("late charges prepared"), never as late_charges_prepared.
export const dynamic = 'force-dynamic'
type TA = T<typeof AUDIT>
const SIZE = 50
const OBJECTS = Object.keys(AUDIT).filter((x) => x.startsWith('ob_')).map((x) => x.slice(3))
const has = (key: string): key is keyof typeof AUDIT => key in AUDIT
function describe(t: TA, action: string, object: string) {
  const ob = has(`ob_${object}`) ? t(`ob_${object}` as keyof typeof AUDIT) : null
  const verb = action.split('_').pop() ?? ''
  const v = has(`v_${verb}`) ? t(`v_${verb}` as keyof typeof AUDIT) : null
  return ob && v ? `${ob}: ${v}` : null
}
/** an internal code written out as words, first letter capital: late_charges_prepared → "Late charges prepared" */
const words = (code: string) => { const w = code.replace(/[_.-]+/g, ' ').trim(); return w ? w[0].toUpperCase() + w.slice(1) : '' }
function plain(t: TA, action: string, object: string) {
  const d = describe(t, action, object); if (d) return d
  const ob = has(`ob_${object}`) ? t(`ob_${object}` as keyof typeof AUDIT) : words(object)
  return `${ob}: ${words(action).toLowerCase()}`
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, supabase, apartment, userId, lang, get, today, t: tm } = await moneyCtx()
  const t = translator(AUDIT, lang)
  if (!isManager) return <Kit><PageTop title={navTitle(lang, 'audit')} /><PermissionState title={t('managersOnly')} hint="" /></Kit>
  const page = pageParam(sp.page), object = OBJECTS.includes(str(sp.object)) ? str(sp.object) : ''
  const from = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.from)) ? str(sp.from) : '', to = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.to)) ? str(sp.to) : ''
  // the days are the apartment's own days (RV-13); the recorded instants are unchanged
  const { zone } = await getApartmentRegion(supabase, apartment.id, today)
  let q = supabase.from('fnd_audit_events').select('id, at, actor, action, object_type, object_id').eq('apartment_id', apartment.id)
  if (object) q = q.eq('object_type', object)
  if (from) q = q.gte('at', startOfDay(from, zone))
  if (to) q = q.lt('at', startOfDay(nextDay(to), zone))
  const { data, error } = await q.order('at', { ascending: false }).order('id', { ascending: false }).range(page * SIZE, page * SIZE + SIZE)
  // who: the member's email where the apartment's membership records allow it; otherwise "another member" (never a guessed name)
  const [members, links] = await Promise.all([get('members'), supabase.from('fnd_memberships').select('id, user_id').eq('apartment_id', apartment.id).limit(2000)])
  const emailOf = new Map<string, string>()
  const byMembership = new Map((members ?? []).map((m) => [String(m.membership_id), String(m.email ?? '')]))
  for (const l of (links.data ?? []) as { id: string; user_id: string }[]) { const e = byMembership.get(l.id); if (e) emailOf.set(l.user_id, e) }
  const rows = ((data ?? []) as Row[])
  const more = rows.length > SIZE
  const who = (a: unknown) => (!a ? t('system') : a === userId ? t('you') : emailOf.get(String(a)) ?? t('someone'))
  const params: Record<string, string> = { ...(object ? { object } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) }
  return (
    <Kit>
      <PageTop title={navTitle(lang, 'audit')} help={t('lead')} helpInHead />
      <form method="get" className={a.filters} role="search" aria-label={t('search')}>
        <div className={a.field}><label htmlFor="au-ob">{t('filter')}</label>
          <select id="au-ob" name="object" className={s.select} defaultValue={object}><option value="">{t('all')}</option>{OBJECTS.map((o) => <option key={o} value={o}>{t(`ob_${o}` as keyof typeof AUDIT)}</option>)}</select></div>
        <div className={a.field}><label htmlFor="au-from">{t('from')}</label><input id="au-from" name="from" type="date" className={s.input} defaultValue={from} /></div>
        <div className={a.field}><label htmlFor="au-to">{t('to')}</label><input id="au-to" name="to" type="date" className={s.input} defaultValue={to} /></div>
        <button type="submit" className={buttonClass('primary')}>{t('apply')}</button>
      </form>
      {error ? <ErrorState title={t('notAvailable')} /> : <Card icon={['other', 'history']} title={t('title')} line={`${t('colWhen')}: ${zone ?? 'UTC'}`}>
        <Table plain caption={t('title')} rows={rows.slice(0, SIZE)} rowKey={(r) => String(r.id)} empty={<p className={a.none}>{t('none')}</p>} columns={[
          { key: 'a', label: t('colWhat'), part: 'name', render: (r) => <strong>{plain(t, String(r.action), String(r.object_type))}</strong> },
          { key: 'w', label: t('colWhen'), render: (r) => <time dateTime={String(r.at)}>{formatInstant(String(r.at), zone, lang)}</time> },
          { key: 'u', label: t('colWho'), render: (r) => who(r.actor) },
          { key: 'r', label: t('colRef'), part: 'status', render: (r) => <span className={a.ref}>{String(r.object_id ?? '').slice(0, 8)}</span> },
        ]} />
        <Pager base="/living/finance/audit" params={params} page={page} more={more} t={tm} />
      </Card>}
    </Kit>
  )
}

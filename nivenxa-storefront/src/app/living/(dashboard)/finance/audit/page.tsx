import { DataTable, EmptyState, ErrorState, PageHeader, PermissionState } from '@/app/living/_ui/ui'
import { translator, type T } from '@/app/living/_ui/i18n'
import { AUDIT } from '@/app/living/_ui/text/audit'
import { moneyCtx, Pager, pageParam, str, type Row } from '../_money/kit'
import { getApartmentRegion } from '@/lib/living/region'
import { nextDay, startOfDay } from '@/lib/living/zoneDates'
import { formatInstant } from '@/lib/living/format'
import s from '@/app/living/_ui/ui.module.scss'
import theme from '../../../LivingTheme.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

// Audit history: fnd_audit_events, read-only (the database lets managers read it and nobody change it). Paged and filtered in the database.
// An entry is described by its object type and the last word of its action code; an unknown code is shown exactly as stored.
export const dynamic = 'force-dynamic'
type TA = T<typeof AUDIT>
const SIZE = 50
const WRAP = { overflowWrap: 'anywhere' } as const   // long action codes must not widen the phone layout
const OBJECTS = Object.keys(AUDIT).filter((x) => x.startsWith('ob_')).map((x) => x.slice(3))
const has = (key: string): key is keyof typeof AUDIT => key in AUDIT
function describe(t: TA, action: string, object: string) {
  const ob = has(`ob_${object}`) ? t(`ob_${object}` as keyof typeof AUDIT) : null
  const verb = action.split('_').pop() ?? ''
  const v = has(`v_${verb}`) ? t(`v_${verb}` as keyof typeof AUDIT) : null
  return ob && v ? `${ob}: ${v}` : null
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams
  const { isManager, supabase, apartment, userId, lang, get, today, t: tm } = await moneyCtx()
  const t = translator(AUDIT, lang)
  if (!isManager) return <div className={`${theme.pageShell} ${s.root}`}><PageHeader title={navTitle(lang, 'audit')} /><PermissionState title={t('managersOnly')} hint="" /></div>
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
    <div className={`${theme.pageShell} ${s.root}`}>
      <PageHeader title={navTitle(lang, 'audit')} sub={t('lead')} />
      <form method="get" className={s.filterBar} role="search" aria-label={t('search')}>
        <div className={s.field}><label htmlFor="au-ob">{t('filter')}</label>
          <select id="au-ob" name="object" className={s.select} defaultValue={object}><option value="">{t('all')}</option>{OBJECTS.map((o) => <option key={o} value={o}>{t(`ob_${o}` as keyof typeof AUDIT)}</option>)}</select></div>
        <div className={s.field}><label htmlFor="au-from">{t('from')}</label><input id="au-from" name="from" type="date" className={s.input} defaultValue={from} /></div>
        <div className={s.field}><label htmlFor="au-to">{t('to')}</label><input id="au-to" name="to" type="date" className={s.input} defaultValue={to} /></div>
        <button type="submit" className={s.btn}>{t('apply')}</button>
      </form>
      {error ? <ErrorState title={t('notAvailable')} /> : <>
        <DataTable<Row> caption={t('title')} rows={rows.slice(0, SIZE)} rowKey={(r) => String(r.id)} empty={<EmptyState title={t('none')} />} columns={[
          { key: 'w', label: `${t('colWhen')} (${zone ?? 'UTC'})`, render: (r) => <time dateTime={String(r.at)}>{formatInstant(String(r.at), zone, lang)}</time> },
          { key: 'a', label: t('colWhat'), render: (r) => { const d = describe(t, String(r.action), String(r.object_type)); return d ? <>{d}<div className={s.sub}><code style={WRAP}>{String(r.action)}</code></div></> : <code style={WRAP}>{String(r.action)} · {String(r.object_type)}</code> } },
          { key: 'u', label: t('colWho'), render: (r) => who(r.actor) },
          { key: 'r', label: t('colRef'), render: (r) => <code className={s.sub}>{String(r.object_id ?? '').slice(0, 8)}</code> },
        ]} />
        <Pager base="/living/finance/audit" params={params} page={page} more={more} t={tm} />
      </>}
    </div>
  )
}

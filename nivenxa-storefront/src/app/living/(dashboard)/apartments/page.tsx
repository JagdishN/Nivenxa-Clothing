import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { APTS } from '../../_ui/text/apartments'
import { LOCALE, translator } from '../../_ui/i18n'
import { DataTable, DateText, EmptyState, Notice, PageHeader, Section, StatusBadge, type Tone } from '../../_ui/ui'
import s from '../../_ui/ui.module.scss'
import { decideJoinAction, switchApartmentAction, withdrawJoinAction } from './actions'
import JoinForm from './JoinForm'

// PG-D2: the apartment switcher. Current apartment and role; every apartment the person belongs to, with "Open" where it can open here; their requests to
// join (pending, approved, not approved, withdrawn); joining another apartment by its join code; and, for the administrator of the CURRENT apartment, the
// requests to join it. Everything is read through the person's own session, so the database decides what exists for them.
interface JoinRow { id: string; apartment_id: string; user_id: string; flat_id: string | null; relationship: string | null; status: string; created_at: string; decision_note: string | null }
const STATUS_TONE: Record<string, Tone> = { pending: 'wait', approved: 'ok', rejected: 'bad', withdrawn: 'neutral' }

export default async function ApartmentsPage() {
  const { supabase, userId, membership, apartment, apartments } = await requireMembership()
  const lang = await getLang(), t = translator(APTS, lang), locale = LOCALE[lang]
  const role = (k: string) => (`r_${k}` in APTS ? t(`r_${k}` as keyof typeof APTS) : t('r_member'))
  const isAdmin = membership.role === 'admin'
  const [{ data: mine }, adminReqs, flats] = await Promise.all([
    supabase.from('biz_join_requests').select('id, apartment_id, user_id, flat_id, relationship, status, created_at, decision_note').eq('user_id', userId).order('created_at', { ascending: false }).limit(50),
    isAdmin ? supabase.from('biz_join_requests').select('id, apartment_id, user_id, flat_id, relationship, status, created_at, decision_note').eq('apartment_id', apartment.id).eq('status', 'pending').neq('user_id', userId).order('created_at') : Promise.resolve({ data: [] }),
    isAdmin ? supabase.from('biz_v_flat_directory').select('flat_id, flat_no').eq('apartment_id', apartment.id).order('flat_no') : Promise.resolve({ data: [] }),
  ])
  const myRequests = (mine ?? []) as JoinRow[]
  const pending = (adminReqs.data ?? []) as JoinRow[]
  const flatRows = ((flats.data ?? []) as { flat_id: string; flat_no: string }[]).map((f) => ({ id: f.flat_id, flat_no: f.flat_no }))
  const flatNo = new Map(flatRows.map((f) => [f.id, f.flat_no]))
  const current = apartments.find((a) => a.apartment_id === apartment.id)

  return (
    <div>
      <PageHeader title={t('title')} sub={t('lead')} />
      <Notice tone="info" title={t('current')}>
        <strong>{apartment.name}</strong> {t('asRole', { role: role(current?.roleLabel ?? membership.role) })}
      </Notice>

      <Section title={t('listTitle')}>
        <DataTable caption={t('listTitle')} rows={apartments} rowKey={(a) => a.apartment_id} columns={[
          { key: 'name', label: t('colApartment'), render: (a) => <>{a.apartment_name}{a.home ? <> <small>({t('homeTag')})</small></> : null}</> },
          { key: 'role', label: t('colRole'), render: (a) => role(a.roleLabel) },
          { key: 'flats', label: t('colFlats'), render: (a) => a.flats.length ? a.flats.map((f) => f.flat_no).join(', ') : '—' },
          { key: 'act', label: t('colAction'), render: (a) => a.apartment_id === apartment.id ? <StatusBadge tone="ok">{t('isCurrent')}</StatusBadge>
            : a.switchable ? (
              <form action={switchApartmentAction}>
                <input type="hidden" name="apartment" value={a.apartment_id} />
                <button type="submit" className={s.btnQuiet} aria-label={t('openAria', { name: a.apartment_name })} data-apartment-switcher>{t('open')}</button>
              </form>
            ) : <small>{t('notHere')}</small> },
        ]} />
      </Section>

      {isAdmin ? (
        <Section title={t('adminTitle', { name: apartment.name })}>
          {pending.length === 0 ? <EmptyState title={t('adminNone')} /> : (
            <>
              <Notice tone="warn">{t('requesterHint')}</Notice>
              <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '0.75rem' }}>
                {pending.map((r) => (
                  <li key={r.id} style={{ border: '1px solid var(--nx-border)', borderRadius: 10, padding: '0.75rem 1rem' }}>
                    <p style={{ margin: '0 0 0.5rem' }}>
                      <strong>{t('requesterRef', { ref: r.user_id.slice(0, 8) })}</strong> · <DateText value={r.created_at} locale={locale} />{r.relationship ? <> · {role(r.relationship)}</> : null}{r.flat_id ? <> · {t('flat')} {flatNo.get(r.flat_id) ?? '—'}</> : null}
                    </p>
                    <form action={decideJoinAction}>
                      <input type="hidden" name="request" value={r.id} />
                      <input type="hidden" name="apartment" value={apartment.id} />
                      {!r.flat_id ? (
                        <div className={s.field}>
                          <label htmlFor={`flat-${r.id}`}>{t('chooseFlat')}</label>
                          <select id={`flat-${r.id}`} name="flat" className={s.select} defaultValue="">
                            <option value="">{t('noFlatChoice')}</option>
                            {flatRows.map((f) => <option key={f.id} value={f.id}>{f.flat_no}</option>)}
                          </select>
                          <input type="hidden" name="relationship" value={r.relationship ?? 'owner'} />
                        </div>
                      ) : null}
                      <div className={s.field}>
                        <label htmlFor={`note-${r.id}`}>{t('note')}</label>
                        <input id={`note-${r.id}`} name="note" className={s.input} maxLength={300} />
                      </div>
                      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <button type="submit" name="decision" value="approve" className={s.btn}>{t('approve')}</button>
                        <button type="submit" name="decision" value="reject" className={s.btnQuiet}>{t('reject')}</button>
                      </div>
                    </form>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      ) : null}

      <Section title={t('myRequests')}>
        <DataTable caption={t('myRequests')} rows={myRequests} rowKey={(r) => r.id} empty={<EmptyState title={t('noRequests')} />} columns={[
          { key: 'sent', label: t('colSent'), render: (r) => <DateText value={r.created_at} locale={locale} /> },
          { key: 'apt', label: t('colApartment'), render: (r) => apartments.find((a) => a.apartment_id === r.apartment_id)?.apartment_name ?? '—' },
          { key: 'status', label: t('colStatus'), render: (r) => <StatusBadge tone={STATUS_TONE[r.status] ?? 'neutral'}>{`s_${r.status}` in APTS ? t(`s_${r.status}` as keyof typeof APTS) : r.status}</StatusBadge> },
          { key: 'note', label: t('colNote'), render: (r) => r.decision_note ?? '—' },
          { key: 'act', label: t('colAction'), render: (r) => r.status === 'pending' ? (
            <form action={withdrawJoinAction}><input type="hidden" name="request" value={r.id} /><button type="submit" className={s.btnQuiet}>{t('withdraw')}</button></form>
          ) : '—' },
        ]} />
      </Section>

      <Section title={t('joinTitle')}>
        <p>{t('joinLead')}</p>
        <JoinForm />
      </Section>

      <Section title={t('registerTitle')}>
        <p>{t('registerBody')}</p>
      </Section>
    </div>
  )
}

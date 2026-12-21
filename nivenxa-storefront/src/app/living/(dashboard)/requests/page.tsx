import { writeError } from '@/lib/living/readOrFail'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getAllRequests, getMyRequests } from '@/lib/living/queries'
import type { RequestStatus } from '@/lib/living/types'
import { getLang, type Lang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { RES } from '@/app/living/_ui/text/resident'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

function statusPillClass(status: RequestStatus): string {
  if (status === 'resolved') return theme.pillOk
  if (status === 'in_progress') return theme.pillBrass
  return theme.pillFlag
}

function statusLabel(status: RequestStatus, lang: Lang): string {
  const t = translator(RES, lang)
  if (status === 'in_progress') return t('statusInProgress')
  if (status === 'resolved') return t('statusResolved')
  return t('statusOpen')
}

async function raiseRequestAction(formData: FormData) {
  'use server'
  const { supabase, membership, apartment, userId } = await requireMembership(['owner'])
  const lang = await getLang(), t = translator(RES, lang)
  if (!membership.flat_id) {
    await setLivingError(t('notLinked'))
    redirect('/living/requests')
  }

  const title = String(formData.get('title') ?? '').trim()
  if (!title) {
    await setLivingError(t('needTitle'))
    redirect('/living/requests')
  }

  const { error } = await supabase.from('living_requests').insert({
    apartment_id: apartment.id,
    flat_id: membership.flat_id,
    raised_by: userId,
    title,
    description: String(formData.get('description') ?? '').trim() || null,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/requests')
  }
  await setLivingNotice(t('requestRaised'))
  redirect('/living/requests')
}

async function updateRequestAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(RES, lang)
  const status = String(formData.get('status') ?? 'open') as RequestStatus
  const error = writeError(await supabase
    .from('living_requests')
    .update({
      status,
      admin_response: String(formData.get('admin_response') ?? '').trim() || null,
      resolved_at: status === 'resolved' ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', String(formData.get('request_id')))
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/requests')
  }
  await setLivingNotice(t('updated'))
  redirect('/living/requests')
}

export default async function LivingRequestsPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(RES, lang)

  if (membership.role === 'owner') {
    if (!membership.flat_id) {
      return (
        <div className={theme.card}>
          <p className={theme.muted}>{t('notLinked')}</p>
        </div>
      )
    }

    const requests = await getMyRequests(supabase, membership.flat_id)

    return (
      <>
        <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
          {navTitle(lang, 'requests')}
        </h1>
        <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
          {t('requestsIntro')}
        </p>

        <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
          <h2 className={homeStyles.sectionTitle}>{t('raiseRequest')}</h2>
          <form action={raiseRequestAction}>
            <div className={theme.field}>
              <label className={theme.label} htmlFor="title">
                {t('title')}
              </label>
              <input id="title" name="title" className={theme.input} placeholder={t('requestExample')} required />
            </div>
            <div className={theme.field}>
              <label className={theme.label} htmlFor="description">
                {t('detailsOptional')}
              </label>
              <textarea id="description" name="description" className={theme.textarea} />
            </div>
            <button type="submit" className={theme.button}>
              {t('submit')}
            </button>
          </form>
        </div>

        <h2 className={homeStyles.sectionTitle}>{t('myRequests')}</h2>
        <div className={homeStyles.rowList}>
          {requests.map((r) => (
            <div key={r.id} className={theme.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', marginBottom: '0.4rem' }}>
                <strong>{r.title}</strong>
                <span className={statusPillClass(r.status)}>{statusLabel(r.status, lang)}</span>
              </div>
              {r.description && <p className={theme.muted}>{r.description}</p>}
              {r.admin_response && (
                <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                  {t('responseIs', { text: r.admin_response })}
                </p>
              )}
            </div>
          ))}
          {requests.length === 0 && (
            <div className={theme.card}>
              <p className={theme.muted}>{t('nothingRaised')}</p>
            </div>
          )}
        </div>
      </>
    )
  }

  const requests = await getAllRequests(supabase, apartment.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '1.5rem' }}>
        {navTitle(lang, 'requests')}
      </h1>

      {requests.length === 0 ? (
        <div className={theme.card}>
          <p className={theme.muted}>{t('nothingRaised')}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {requests.map((r) => (
            <div key={r.id} className={theme.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <strong>
                  {t('flatTitle', { flat: r.flat.flat_no, title: r.title })}
                </strong>
                <span className={statusPillClass(r.status)}>{statusLabel(r.status, lang)}</span>
              </div>
              {r.description && (
                <p className={homeStyles.statSub} style={{ marginBottom: '0.75rem' }}>
                  {r.description}
                </p>
              )}

              <form action={updateRequestAction}>
                <input type="hidden" name="request_id" value={r.id} />
                <div className={theme.field}>
                  <label className={theme.label} htmlFor={`status-${r.id}`}>
                    {t('status')}
                  </label>
                  <select id={`status-${r.id}`} name="status" className={theme.select} defaultValue={r.status}>
                    <option value="open">{t('statusOpen')}</option>
                    <option value="in_progress">{t('statusInProgress')}</option>
                    <option value="resolved">{t('statusResolved')}</option>
                  </select>
                </div>
                <div className={theme.field}>
                  <label className={theme.label} htmlFor={`response-${r.id}`}>
                    {t('response')}
                  </label>
                  <textarea id={`response-${r.id}`} name="admin_response" className={theme.textarea} defaultValue={r.admin_response ?? ''} />
                </div>
                <button type="submit" className={theme.button}>
                  {t('save')}
                </button>
              </form>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

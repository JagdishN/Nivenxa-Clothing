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
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import SidePanel from '@/app/living/_ui/SidePanel'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import CardTabs from '@/app/living/_ui/CardTabs'
import { DateText, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

/** The status of a request in words, with its icon: open (to fix), in progress (waiting) or resolved (done). */
const TONE: Record<RequestStatus, Tone> = { open: 'warn', in_progress: 'info', resolved: 'ok' }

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
  const date = (v: string | null) => <DateText value={v} locale={DATE_LOCALE[lang]} />

  if (membership.role === 'owner') {
    if (!membership.flat_id) {
      return <Kit><PageTop title={navTitle(lang, 'requests')} /><Card><p className={l.empty}>{t('notLinked')}</p></Card></Kit>
    }

    const requests = await getMyRequests(supabase, membership.flat_id)

    return (
      <Kit>
        <PageTop title={navTitle(lang, 'requests')} help={t('requestsIntro')} helpInHead>
          <SidePanel icon="plus" label={t('raiseARequest')} title={t('raiseRequest')}>
            <PanelForm action={raiseRequestAction} submit={t('submit')} emptyAfter>
              <Field id="title" label={t('title')} hint={t('requestExample')}><input id="title" name="title" className={ui.input} aria-describedby="title-hint" required /></Field>
              <Field id="description" label={t('detailsOptional')}><textarea id="description" name="description" className={ui.textarea} /></Field>
            </PanelForm>
          </SidePanel>
        </PageTop>
        <Card icon={['money', 'message']} title={t('myRequests')} line={requests.length === 1 ? t('requestOne') : t('requestCount', { n: requests.length })}>
          {requests.length === 0 ? <p className={l.empty}>{t('nothingRaised')}</p> : (
            <ul className={l.rows}>
              {requests.map((r) => (
                <li key={r.id}>
                  <div className={l.rowMain}>
                    <h3 className={l.rowTitle}>{r.title}<span className={l.date}>{date(r.raised_at)}</span></h3>
                    {r.description ? <p className={l.rowText}>{r.description}</p> : null}
                    {r.admin_response ? <p className={l.sub}>{t('responseIs', { text: r.admin_response })}</p> : null}
                  </div>
                  <span className={l.rowEnd}><StatusBadge tone={TONE[r.status]}>{statusLabel(r.status, lang)}</StatusBadge></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </Kit>
    )
  }

  const requests = await getAllRequests(supabase, apartment.id)
  const open = requests.filter((r) => r.status !== 'resolved'), resolved = requests.filter((r) => r.status === 'resolved')

  // one request: its flat, title, what it says and when; its status; Respond (View once resolved) opens the form that stood under it, the same fields and action
  const list = (rows: typeof requests) => rows.length === 0 ? <p className={l.empty}>{t('nothingHere')}</p> : (
    <ul className={l.rows}>
      {rows.map((r) => {
        const done = r.status === 'resolved', name = t('flatTitle', { flat: r.flat.flat_no, title: r.title })
        return (
          <li key={r.id}>
            <span className={l.flat}>{t('flat')} {r.flat.flat_no}</span>
            <div className={l.rowMain}>
              <h3 className={l.rowTitle}>{r.title}</h3>
              <span className={l.sub}>{r.description ? <>{r.description} · </> : null}{date(r.raised_at)}</span>
            </div>
            <span className={l.rowEnd}>
              <StatusBadge tone={TONE[r.status]}>{statusLabel(r.status, lang)}</StatusBadge>
              <SidePanel kind={done ? 'text' : 'secondary'} label={done ? t('view') : t('respond')} name={done ? t('viewNamed', { name }) : t('respondNamed', { name })} title={t('respondTitle')} sub={`${t('flat')} ${r.flat.flat_no} · ${r.title}`}>
                <div className={l.quote}>
                  <p>{r.description ?? r.title}</p>
                  <p>{t('raisedOn', { date: new Date(r.raised_at).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' }) })}</p>
                </div>
                <PanelForm action={updateRequestAction} submit={t('save')}>
                  <input type="hidden" name="request_id" value={r.id} />
                  <Field id={`status-${r.id}`} label={t('status')}>
                    <select id={`status-${r.id}`} name="status" className={ui.select} defaultValue={r.status}>
                      <option value="open">{t('statusOpen')}</option>
                      <option value="in_progress">{t('statusInProgress')}</option>
                      <option value="resolved">{t('statusResolved')}</option>
                    </select>
                  </Field>
                  <Field id={`response-${r.id}`} label={t('response')} hint={t('shownToResident')}>
                    <textarea id={`response-${r.id}`} name="admin_response" className={ui.textarea} defaultValue={r.admin_response ?? ''} aria-describedby={`response-${r.id}-hint`} />
                  </Field>
                </PanelForm>
              </SidePanel>
            </span>
          </li>
        )
      })}
    </ul>
  )

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'requests')} line={t('requestsManagerLine')} />
      <Card>
        <CardTabs label={t('requestsByStatus')} tabs={[
          { id: 'open', label: t('tabOpen'), badge: open.length, content: list(open) },
          { id: 'resolved', label: t('tabResolved'), badge: resolved.length, content: list(resolved) },
          { id: 'all', label: t('tabAll'), badge: requests.length, content: list(requests) },
        ]} />
      </Card>
    </Kit>
  )
}

import { writeError } from '@/lib/living/readOrFail'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getMeetings } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import SidePanel from '@/app/living/_ui/SidePanel'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText, StatusBadge, type Tone } from '@/app/living/_ui/ui'
import { GoLink } from '@/app/living/_ui/Views'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

async function addMeetingAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const title = String(formData.get('title') ?? '').trim()
  const meetingDate = String(formData.get('meeting_date') ?? '').trim()
  const agenda = String(formData.get('agenda') ?? '').trim()
  if (!title || !meetingDate) {
    await setLivingError(t('needMeetingText'))
    redirect('/living/meetings')
  }

  const { error } = await supabase
    .from('living_meetings')
    .insert({ apartment_id: apartment.id, title, meeting_date: meetingDate, agenda: agenda || null, created_by: userId })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/meetings')
  }
  await setLivingNotice(t('meetingAdded'))
  redirect('/living/meetings')
}

async function deleteMeetingAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_meetings').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/meetings')
  }
  await setLivingNotice(t('removed'))
  redirect('/living/meetings')
}

/** The status of a meeting, in words: minutes available, past and awaiting minutes, or upcoming (by the apartment's own day). */
function meetingStatus(meeting: { meeting_date: string; mom_published_at: string | null }, today: string, t: (k: 'momAvailable' | 'awaitingMom' | 'upcoming') => string): { label: string; tone: Tone } {
  if (meeting.mom_published_at) return { label: t('momAvailable'), tone: 'ok' }
  const isPast = meeting.meeting_date.slice(0, 10) < today   // the apartment's own day
  return isPast ? { label: t('awaitingMom'), tone: 'wait' } : { label: t('upcoming'), tone: 'info' }
}

export default async function LivingMeetingsPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(COMM, lang)
  const today = await getApartmentToday(supabase, apartment.id)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const meetings = await getMeetings(supabase, apartment.id)

  // the form that stood above the list, the same fields and action
  const add = canManage ? (
    <SidePanel icon="plus" label={t('addAMeeting')}>
      <PanelForm action={addMeetingAction} submit={t('addMeeting')} emptyAfter>
        <Field id="title" label={t('title')} hint={t('meetingTitleExample')}><input id="title" name="title" className={ui.input} aria-describedby="title-hint" required /></Field>
        <Field id="meeting_date" label={t('date')}><input id="meeting_date" name="meeting_date" type="date" className={ui.input} required /></Field>
        <Field id="agenda" label={t('agendaOptional')} hint={t('agendaExample')}><input id="agenda" name="agenda" className={ui.input} aria-describedby="agenda-hint" /></Field>
      </PanelForm>
    </SidePanel>
  ) : null

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'meetings')} line={t('meetingsLine')} help={t('meetingsIntro')} helpInHead>{add}</PageTop>
      <Card icon={['money', 'chat']} title={t('meetings')} line={meetings.length === 1 ? t('meetingOne') : t('meetingCount', { n: meetings.length })}>
        {meetings.length === 0 ? <p className={l.empty}>{t('noMeetings')}</p> : (
          <ul className={l.rows}>
            {meetings.map((meeting) => {
              const status = meetingStatus(meeting, today, t)
              return (
                <li key={meeting.id}>
                  <div className={l.rowMain}>
                    <h3 className={l.rowTitle}><Link href={`/living/meetings/${meeting.id}`}>{meeting.title}</Link></h3>
                    <span className={l.sub}><DateText value={meeting.meeting_date} locale={DATE_LOCALE[lang]} /></span>
                  </div>
                  <span className={l.rowEnd}>
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                    <GoLink href={`/living/meetings/${meeting.id}`} label={t('openNamed', { name: meeting.title })}>{t('open')}</GoLink>
                    {canManage ? <ConfirmSubmitButton formAction={deleteMeetingAction.bind(null, meeting.id)} confirmMessage={t('deleteMeetingConfirm', { name: meeting.title })} className={buttonClass('text')} title={t('removeNamed', { name: meeting.title })}>{t('remove')}</ConfirmSubmitButton> : null}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </Kit>
  )
}

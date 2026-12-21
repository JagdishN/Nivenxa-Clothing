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
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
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

function meetingStatus(meeting: { meeting_date: string; mom_published_at: string | null }, today: string, t: (k: 'momAvailable' | 'awaitingMom' | 'upcoming') => string): { label: string; pillClass: string } {
  if (meeting.mom_published_at) return { label: t('momAvailable'), pillClass: theme.pillOk }
  const isPast = meeting.meeting_date.slice(0, 10) < today   // the apartment's own day
  return isPast ? { label: t('awaitingMom'), pillClass: theme.pillBrass } : { label: t('upcoming'), pillClass: theme.pill }
}

export default async function LivingMeetingsPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(COMM, lang)
  const today = await getApartmentToday(supabase, apartment.id)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const meetings = await getMeetings(supabase, apartment.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'meetings')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('meetingsIntro')}
      </p>

      {canManage && (
        <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
          <form action={addMeetingAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <div className={theme.field} style={{ marginBottom: 0, flex: 2, minWidth: '12rem' }}>
              <label className={theme.label} htmlFor="title">
                {t('title')}
              </label>
              <input id="title" name="title" className={theme.input} placeholder={t('meetingTitleExample')} required />
            </div>
            <div className={theme.field} style={{ marginBottom: 0 }}>
              <label className={theme.label} htmlFor="meeting_date">
                {t('date')}
              </label>
              <input id="meeting_date" name="meeting_date" type="date" className={theme.input} required />
            </div>
            <div className={theme.field} style={{ marginBottom: 0, flex: 2, minWidth: '14rem' }}>
              <label className={theme.label} htmlFor="agenda">
                {t('agendaOptional')}
              </label>
              <input id="agenda" name="agenda" className={theme.input} placeholder={t('agendaExample')} />
            </div>
            <button type="submit" className={theme.button}>
              <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
              {t('addMeeting')}
            </button>
          </form>
        </div>
      )}

      <div className={homeStyles.rowList}>
        {meetings.map((meeting) => {
          const status = meetingStatus(meeting, today, t)
          return (
            <div key={meeting.id} className={homeStyles.row}>
              <span>
                {new Date(meeting.meeting_date).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' })} —{' '}
                <Link href={`/living/meetings/${meeting.id}`}>{meeting.title}</Link>
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <span className={status.pillClass}>{status.label}</span>
                <Link href={`/living/meetings/${meeting.id}`} className={theme.iconButton} title={t('open')} aria-label={t('open')}>
                  <MaterialIcon name="arrow_forward" size={20} />
                </Link>
                {canManage && (
                  <ConfirmSubmitButton
                    formAction={deleteMeetingAction.bind(null, meeting.id)}
                    confirmMessage={t('deleteMeetingConfirm', { name: meeting.title })}
                    className={theme.iconButtonDanger}
                    title={t('deleteMeeting')}
                  >
                    <MaterialIcon name="delete" size={18} />
                  </ConfirmSubmitButton>
                )}
              </div>
            </div>
          )
        })}
        {meetings.length === 0 && (
          <div className={theme.card}>
            <p className={theme.muted}>{t('noMeetings')}</p>
          </div>
        )}
      </div>
    </>
  )
}

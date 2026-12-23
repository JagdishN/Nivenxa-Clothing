import { writeError } from '@/lib/living/readOrFail'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getMeeting } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { DATE_LOCALE } from '@/lib/living/formatText'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import PrintButton from '../../PrintButton'
import styles from '../Meeting.module.scss'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Icon from '@/app/living/_ui/Icon'
import { buttonClass, Buttons } from '@/app/living/_ui/Button'
import { StatusBadge } from '@/app/living/_ui/ui'
import { navTitle } from '@/app/living/_ui/nav'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'

async function saveMeetingAction(id: string, formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const title = String(formData.get('title') ?? '').trim()
  const meetingDate = String(formData.get('meeting_date') ?? '').trim()
  if (!title || !meetingDate) {
    await setLivingError(t('needTitleDate'))
    redirect(`/living/meetings/${id}`)
  }

  const error = writeError(await supabase
    .from('living_meetings')
    .update({
      title,
      meeting_date: meetingDate,
      agenda: String(formData.get('agenda') ?? '').trim() || null,
      mom: String(formData.get('mom') ?? '').trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect(`/living/meetings/${id}`)
  }
  await setLivingNotice(t('saved'))
  redirect(`/living/meetings/${id}`)
}

async function publishMomAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const meeting = await getMeeting(supabase, apartment.id, id)
  if (!meeting || !meeting.mom?.trim()) {
    await setLivingError(t('writeMinutesFirst'))
    redirect(`/living/meetings/${id}`)
  }

  const error = writeError(await supabase
    .from('living_meetings')
    .update({ mom_published_at: new Date().toISOString() })
    .eq('id', id)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect(`/living/meetings/${id}`)
  }
  await setLivingNotice(t('minutesPublished'))
  redirect(`/living/meetings/${id}`)
}

export default async function LivingMeetingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(COMM, lang)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const meeting = await getMeeting(supabase, apartment.id, id)
  if (!meeting) notFound()

  const dateLabel = new Date(meeting.meeting_date).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric' })
  const momPublished = Boolean(meeting.mom_published_at)
  const waText = [`${meeting.title} — ${dateLabel}`, `${t('minutes')}:`, meeting.mom ?? '', apartment.name].join('\n\n')
  const back = (
    <p className={l.crumb}>
      <Link href="/living/meetings" className={l.back} aria-label={t('allMeetings')}><Icon name="chevronLeft" size={18} />{navTitle(lang, 'meetings')}</Link>
      <span aria-hidden="true" className={l.slash}>/</span>
      <span>{dateLabel}</span>
    </p>
  )

  if (canManage) {
    // its main action, Publish (or Publish again), at the top right; the form to edit the meeting below, as before
    return (
      <Kit>
        <PageTop title={meeting.title} left={back}>
          <form action={publishMomAction.bind(null, id)}>
            <button type="submit" className={buttonClass('primary')} disabled={!meeting.mom?.trim()}>
              {momPublished ? t('republishMinutes') : t('publishMinutes')}
            </button>
          </form>
        </PageTop>
        <Card icon={['money', 'chat']} title={t('editMeeting')} actions={momPublished ? <StatusBadge tone="ok">{t('published')}</StatusBadge> : undefined}>
          <form action={saveMeetingAction.bind(null, id)}>
            <div className={l.field}>
              <label htmlFor="title">{t('title')}</label>
              <input id="title" name="title" className={ui.input} defaultValue={meeting.title} required />
            </div>
            <div className={l.field}>
              <label htmlFor="meeting_date">{t('date')}</label>
              <input id="meeting_date" name="meeting_date" type="date" className={ui.input} defaultValue={meeting.meeting_date} required />
            </div>
            <div className={l.field}>
              <label htmlFor="agenda">{t('agenda')}</label>
              <textarea id="agenda" name="agenda" className={ui.textarea} defaultValue={meeting.agenda ?? ''} />
            </div>
            <div className={l.field}>
              <label htmlFor="mom">{t('minutes')}</label>
              <textarea id="mom" name="mom" className={`${ui.textarea} ${l.tall}`} defaultValue={meeting.mom ?? ''} placeholder={t('minutesExample')} aria-describedby="mom-hint" />
              <span className={l.hint} id="mom-hint">{t('minutesDraftHint')}</span>
            </div>
            <Buttons end><button type="submit" className={buttonClass('secondary')}>{t('save')}</button></Buttons>
          </form>
        </Card>
      </Kit>
    )
  }

  return (
    <Kit>
      <PageTop title={meeting.title} left={back} />
      {meeting.agenda ? (
        <Card icon={['money', 'clipboard']} title={t('agenda')}>
          <p className={l.rowText}>{meeting.agenda}</p>
        </Card>
      ) : null}
      <Card icon={['money', 'chat']} title={t('minutes')}>
        {momPublished ? (
          <>
            <p className={l.rowText}>{meeting.mom}</p>
            <div className={styles.noPrint}>
              <Buttons>
                <PrintButton className={buttonClass('secondary')} />
                <a href={`https://wa.me/?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary')}>
                  {t('shareWhatsApp')}
                </a>
              </Buttons>
            </div>
          </>
        ) : (
          <p className={l.empty}>{t('notPublishedYet')}</p>
        )}
      </Card>
    </Kit>
  )
}

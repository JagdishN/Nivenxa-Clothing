import { writeError } from '@/lib/living/readOrFail'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getNotices } from '@/lib/living/queries'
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
import Icon from '@/app/living/_ui/Icon'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText } from '@/app/living/_ui/ui'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

async function addNoticeAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const title = String(formData.get('title') ?? '').trim()
  const body = String(formData.get('body') ?? '').trim()
  if (!title || !body) {
    await setLivingError(t('needNoticeText'))
    redirect('/living/notices')
  }

  const { error } = await supabase.from('living_notices').insert({ apartment_id: apartment.id, title, body, created_by: userId })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/notices')
  }
  await setLivingNotice(t('posted'))
  redirect('/living/notices')
}

async function deleteNoticeAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_notices').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/notices')
  }
  await setLivingNotice(t('removed'))
  redirect('/living/notices')
}

export default async function LivingNoticesPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(), getLang()])
  const t = translator(COMM, lang)
  const canManage = membership.role === 'admin' || membership.role === 'treasurer'
  const notices = await getNotices(supabase, apartment.id)   // newest first

  // the form that stood above the list, the same fields and action
  const post = canManage ? (
    <SidePanel icon="plus" label={t('postANotice')}>
      <PanelForm action={addNoticeAction} submit={t('postNotice')} emptyAfter>
        <Field id="title" label={t('title')} hint={t('noticeTitleExample')}><input id="title" name="title" className={ui.input} aria-describedby="title-hint" required /></Field>
        <Field id="body" label={t('details')} hint={t('noticeBodyExample')}><textarea id="body" name="body" className={ui.textarea} aria-describedby="body-hint" required /></Field>
      </PanelForm>
    </SidePanel>
  ) : null

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'notices')} line={t('noticesLine')} help={t('noticesIntro')} helpInHead>{post}</PageTop>
      <Card icon={['money', 'megaphone']} title={t('notices')} line={notices.length === 1 ? t('noticeOne') : t('noticeCount', { n: notices.length })}>
        {notices.length === 0 ? <p className={l.empty}>{t('nothingPosted')}</p> : (
          <ul className={l.rows}>
            {notices.map((notice) => (
              <li key={notice.id}>
                <span className={l.subjectSquare} aria-hidden="true"><Icon name="megaphone" size={18} /></span>
                <div className={l.rowMain}>
                  <h3 className={l.rowTitle}>{notice.title}<DateText value={notice.created_at} locale={DATE_LOCALE[lang]} /></h3>
                  <p className={l.rowText}>{notice.body}</p>
                </div>
                {canManage ? (
                  <span className={l.rowEnd}>
                    <ConfirmSubmitButton formAction={deleteNoticeAction.bind(null, notice.id)} confirmMessage={t('deleteNamed', { name: notice.title })} className={buttonClass('text')} title={t('removeNamed', { name: notice.title })}>{t('remove')}</ConfirmSubmitButton>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Kit>
  )
}

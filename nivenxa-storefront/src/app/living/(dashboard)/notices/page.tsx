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
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import styles from './Notices.module.scss'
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
  const notices = await getNotices(supabase, apartment.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'notices')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('noticesIntro')}
      </p>

      {canManage && (
        <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
          <form action={addNoticeAction}>
            <div className={theme.field}>
              <label className={theme.label} htmlFor="title">
                {t('title')}
              </label>
              <input id="title" name="title" className={theme.input} placeholder={t('noticeTitleExample')} required />
            </div>
            <div className={theme.field}>
              <label className={theme.label} htmlFor="body">
                {t('details')}
              </label>
              <textarea id="body" name="body" className={theme.textarea} placeholder={t('noticeBodyExample')} required />
            </div>
            <button type="submit" className={theme.button}>
              <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
              {t('postNotice')}
            </button>
          </form>
        </div>
      )}

      <div className={styles.list}>
        {notices.map((notice) => (
          <div key={notice.id} className={theme.card}>
            <div className={styles.noticeHead}>
              <div>
                <h2 className={styles.noticeTitle}>{notice.title}</h2>
                <span className={theme.muted} style={{ fontSize: '0.8rem' }}>
                  {new Date(notice.created_at).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' })}
                </span>
              </div>
              {canManage && (
                <ConfirmSubmitButton
                  formAction={deleteNoticeAction.bind(null, notice.id)}
                  confirmMessage={t('deleteNamed', { name: notice.title })}
                  className={theme.iconButtonDanger}
                  title={t('deleteNotice')}
                >
                  <MaterialIcon name="delete" size={18} />
                </ConfirmSubmitButton>
              )}
            </div>
            <p className={styles.noticeBody}>{notice.body}</p>
          </div>
        ))}
        {notices.length === 0 && (
          <div className={theme.card}>
            <p className={theme.muted}>{t('nothingPosted')}</p>
          </div>
        )}
      </div>
    </>
  )
}

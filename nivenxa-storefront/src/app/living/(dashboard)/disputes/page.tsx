import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatMonthLabel } from '@/lib/living/format'
import { getOpenDisputes } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

function disputeStatusPillClass(status: string): string {
  if (status === 'reviewed') return theme.pill
  return theme.pillBrass
}

async function resolveAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const { error } = await supabase.rpc('living_resolve_dispute', {
    p_reading_id: String(formData.get('reading_id')),
    p_status: String(formData.get('status')),
    p_admin_response: String(formData.get('admin_response') ?? '').trim() || null,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/disputes')
  }
  await setLivingNotice(t('updated'))
  redirect('/living/disputes')
}

export default async function LivingDisputesPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(COMM, lang)
  const statusText = (s: string) => (s === 'open' ? t('statusOpen') : s === 'reviewed' ? t('statusReviewed') : s === 'resolved' ? t('statusResolved') : s)
  const disputes = await getOpenDisputes(supabase, apartment.id)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '1.5rem' }}>
        {navTitle(lang, 'disputes')}
      </h1>

      {disputes.length === 0 ? (
        <div className={theme.card}>
          <p className={theme.muted}>{t('nothingOpen')}</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {disputes.map(({ reading, flat }) => (
            <div key={reading.id} className={theme.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                <strong>
                  {t('flatMonth', { flat: flat.flat_no, month: formatMonthLabel(reading.month, lang) })}
                </strong>
                <span className={disputeStatusPillClass(reading.dispute!.status)}>{statusText(reading.dispute!.status)}</span>
              </div>
              <p className={homeStyles.statSub} style={{ marginBottom: '0.75rem' }}>
                {t('readingFromTo', { from: reading.previous_reading ?? '—', to: reading.current_reading ?? '—' })}
              </p>
              <p style={{ marginBottom: '1rem' }}>{reading.dispute!.reason}</p>

              <form action={resolveAction}>
                <input type="hidden" name="reading_id" value={reading.id} />
                <div className={theme.field}>
                  <label className={theme.label} htmlFor={`status-${reading.id}`}>
                    {t('status')}
                  </label>
                  <select id={`status-${reading.id}`} name="status" className={theme.select} defaultValue={reading.dispute!.status}>
                    <option value="open">{t('statusOpen')}</option>
                    <option value="reviewed">{t('statusReviewed')}</option>
                    <option value="resolved">{t('statusResolved')}</option>
                  </select>
                </div>
                <div className={theme.field}>
                  <label className={theme.label} htmlFor={`response-${reading.id}`}>
                    {t('response')}
                  </label>
                  <textarea
                    id={`response-${reading.id}`}
                    name="admin_response"
                    className={theme.textarea}
                    defaultValue={reading.dispute!.admin_response ?? ''}
                  />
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

import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatMonthLabel } from '@/lib/living/format'
import { getOpenDisputes } from '@/lib/living/queries'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import SidePanel from '@/app/living/_ui/SidePanel'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import CardTabs from '@/app/living/_ui/CardTabs'
import { StatusBadge } from '@/app/living/_ui/ui'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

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
  const disputes = await getOpenDisputes(supabase, apartment.id)   // the ones not resolved yet: open or reviewed
  const open = disputes.filter((d) => d.reading.dispute!.status === 'open'), reviewed = disputes.filter((d) => d.reading.dispute!.status !== 'open')

  // one disputed reading: the flat, the month and the readings, the resident's reason; Respond opens the form that stood under it, the same fields and action
  const list = (rows: typeof disputes) => rows.length === 0 ? <p className={l.empty}>{t('nothingOpen')}</p> : (
    <ul className={l.rows}>
      {rows.map(({ reading, flat }) => {
        const d = reading.dispute!, month = formatMonthLabel(reading.month, lang), name = t('flatMonth', { flat: flat.flat_no, month })
        return (
          <li key={reading.id}>
            <span className={l.flat}>{t('flatNo', { flat: flat.flat_no })}</span>
            <div className={l.rowMain}>
              <h3 className={l.rowTitle}>{d.reason}</h3>
              <span className={l.sub}>{month} · {t('readingFromTo', { from: reading.previous_reading ?? '—', to: reading.current_reading ?? '—' })}</span>
            </div>
            <span className={l.rowEnd}>
              <StatusBadge tone={d.status === 'open' ? 'warn' : 'info'}>{statusText(d.status)}</StatusBadge>
              <SidePanel kind="secondary" label={t('respond')} name={t('respondNamed', { name })} title={t('respondDispute')} sub={name}>
                <div className={l.quote}>
                  <p>{d.reason}</p>
                  <p>{t('readingFromTo', { from: reading.previous_reading ?? '—', to: reading.current_reading ?? '—' })} · {new Date(d.raised_at).toLocaleDateString(DATE_LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric' })}</p>
                </div>
                <PanelForm action={resolveAction} submit={t('save')}>
                  <input type="hidden" name="reading_id" value={reading.id} />
                  <Field id={`status-${reading.id}`} label={t('status')}>
                    <select id={`status-${reading.id}`} name="status" className={ui.select} defaultValue={d.status}>
                      <option value="open">{t('statusOpen')}</option>
                      <option value="reviewed">{t('statusReviewed')}</option>
                      <option value="resolved">{t('statusResolved')}</option>
                    </select>
                  </Field>
                  <Field id={`response-${reading.id}`} label={t('response')}>
                    <textarea id={`response-${reading.id}`} name="admin_response" className={ui.textarea} defaultValue={d.admin_response ?? ''} />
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
      <PageTop title={navTitle(lang, 'disputes')} line={t('disputesLine')} />
      <Card>
        <CardTabs label={t('disputesByStatus')} tabs={[
          { id: 'open', label: t('statusOpen'), badge: open.length, content: list(open) },
          { id: 'reviewed', label: t('statusReviewed'), badge: reviewed.length, content: list(reviewed) },
        ]} />
      </Card>
    </Kit>
  )
}

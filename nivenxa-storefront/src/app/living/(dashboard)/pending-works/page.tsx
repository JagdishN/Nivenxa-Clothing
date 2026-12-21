import { readAll, WITH_TOTAL, writeError } from '@/lib/living/readOrFail'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { formatCurrency } from '@/lib/living/format'
import type { PendingItem } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
import { getApartmentToday } from '@/lib/living/today'
import { navTitle } from '@/app/living/_ui/nav'

async function addPendingItemAction(formData: FormData) {
  'use server'
  const { supabase, apartment, userId } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)

  const description = String(formData.get('description') ?? '').trim()
  const amount = Number(formData.get('amount') ?? 0) || 0
  const reason = String(formData.get('reason') ?? '').trim()
  const raisedAt = String(formData.get('raised_at') ?? '').trim()

  if (!description) {
    await setLivingError(t('needWorkDescription'))
    redirect('/living/pending-works')
  }

  const { error } = await supabase.from('living_pending_items').insert({
    apartment_id: apartment.id,
    description,
    amount,
    reason: reason || null,
    raised_at: raisedAt || (await getApartmentToday(supabase, apartment.id)),
    created_by: userId,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/pending-works')
  }
  await setLivingNotice(t('added'))
  redirect('/living/pending-works')
}

async function resolvePendingItemAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const id = String(formData.get('id') ?? '')
  const error = writeError(await supabase
    .from('living_pending_items')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('id', id)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/pending-works')
  }
  await setLivingNotice(t('markedResolved'))
  redirect('/living/pending-works')
}

async function reopenPendingItemAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const id = String(formData.get('id') ?? '')
  const error = writeError(await supabase
    .from('living_pending_items')
    .update({ status: 'pending', resolved_at: null })
    .eq('id', id)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/pending-works')
  }
  await setLivingNotice(t('reopened'))
  redirect('/living/pending-works')
}

async function deletePendingItemAction(id: string) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin', 'treasurer'])
  const lang = await getLang(), t = translator(COMM, lang)
  const error = writeError(await supabase.from('living_pending_items').delete().eq('id', id).eq('apartment_id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, lang))
    redirect('/living/pending-works')
  }
  await setLivingNotice(t('removed'))
  redirect('/living/pending-works')
}

export default async function LivingPendingWorksPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin', 'treasurer']), getLang()])
  const t = translator(COMM, lang)
  const today = await getApartmentToday(supabase, apartment.id)
  const items = await readAll<PendingItem>('the pending works', () => supabase.from('living_pending_items').select('*', WITH_TOTAL).eq('apartment_id', apartment.id).order('raised_at', { ascending: false }).order('id'))

  const pending = items.filter((i) => i.status === 'pending')
  const resolved = items.filter((i) => i.status === 'resolved')
  const totalPending = pending.reduce((sum, i) => sum + i.amount, 0)

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '0.3rem' }}>
        {navTitle(lang, 'pendingWorks')}
      </h1>
      <p className={theme.muted} style={{ marginBottom: '1.5rem' }}>
        {t('pendingIntro')}
      </p>

      <div className={homeStyles.grid} style={{ marginBottom: '1.5rem' }}>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{t('pendingItems')}</div>
          <div className={homeStyles.statValue}>{pending.length}</div>
        </div>
        <div className={theme.card}>
          <div className={homeStyles.statLabel}>{t('pendingAmount')}</div>
          <div className={`${homeStyles.statValue} ${totalPending > 0 ? theme.warnText : ''}`}>{formatCurrency(totalPending)}</div>
          <div className={homeStyles.statSub}>{t('notInCycle')}</div>
        </div>
      </div>

      <Tabs
        tabs={[
          {
            id: 'pending',
            label: t('pending'),
            badge: pending.length,
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <h2 className={homeStyles.sectionTitle}>{t('addPendingItem')}</h2>
                  <form action={addPendingItemAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 2, minWidth: '12rem' }}>
                      <label className={theme.label} htmlFor="description">
                        {t('description')}
                      </label>
                      <input id="description" name="description" className={theme.input} placeholder={t('pendingExample')} required />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="amount">
                        {t('estimatedAmount')}
                      </label>
                      <input id="amount" name="amount" type="number" step="0.01" min="0" className={theme.input} />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="raised_at">
                        {t('date')}
                      </label>
                      <input id="raised_at" name="raised_at" type="date" className={theme.input} defaultValue={today} />
                    </div>
                    <div className={theme.field} style={{ marginBottom: 0, flex: 1, minWidth: '12rem' }}>
                      <label className={theme.label} htmlFor="reason">
                        {t('whyNotInCycle')}
                      </label>
                      <input id="reason" name="reason" className={theme.input} placeholder={t('whyExample')} />
                    </div>
                    <button type="submit" className={theme.button}>
                      <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{t('add')}
                    </button>
                  </form>
                </div>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('description')}</th>
                          <th className={theme.num}>{t('amount')}</th>
                          <th>{t('reason')}</th>
                          <th>{t('raised')}</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {pending.map((item) => (
                          <tr key={item.id}>
                            <td>{item.description}</td>
                            <td className={theme.num}>
                              <span className={item.amount > 0 ? theme.warnText : undefined}>{formatCurrency(item.amount)}</span>
                            </td>
                            <td>{item.reason ?? '—'}</td>
                            <td>{new Date(item.raised_at).toLocaleDateString('en-IN')}</td>
                            <td>
                              <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <form action={resolvePendingItemAction}>
                                  <input type="hidden" name="id" value={item.id} />
                                  <button type="submit" className={theme.buttonGhost}>
                                    {t('markResolved')}
                                  </button>
                                </form>
                                <ConfirmSubmitButton
                                  formAction={deletePendingItemAction.bind(null, item.id)}
                                  confirmMessage={t('deletePendingConfirm')}
                                  className={theme.iconButtonDanger}
                                  title={t('delete')}
                                >
                                  <MaterialIcon name="delete" size={18} />
                                </ConfirmSubmitButton>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {pending.length === 0 && (
                          <tr>
                            <td colSpan={5} className={theme.muted}>
                              {t('nothingPending')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ),
          },
          {
            id: 'resolved',
            label: t('resolvedTab'),
            badge: resolved.length,
            content: (
              <div className={theme.card}>
                <div className={theme.tableScroll}>
                  <table className={theme.table}>
                    <thead>
                      <tr>
                        <th>{t('description')}</th>
                        <th className={theme.num}>{t('amount')}</th>
                        <th>{t('resolvedOn')}</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {resolved.map((item) => (
                        <tr key={item.id}>
                          <td>{item.description}</td>
                          <td className={theme.num}>{formatCurrency(item.amount)}</td>
                          <td>{item.resolved_at ? new Date(item.resolved_at).toLocaleDateString('en-IN') : '—'}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                              <form action={reopenPendingItemAction}>
                                <input type="hidden" name="id" value={item.id} />
                                <button type="submit" className={theme.buttonGhost}>
                                  {t('reopen')}
                                </button>
                              </form>
                              <ConfirmSubmitButton
                                formAction={deletePendingItemAction.bind(null, item.id)}
                                confirmMessage={t('deletePendingConfirm')}
                                className={theme.iconButtonDanger}
                                title={t('delete')}
                              >
                                <MaterialIcon name="delete" size={18} />
                              </ConfirmSubmitButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {resolved.length === 0 && (
                        <tr>
                          <td colSpan={4} className={theme.muted}>
                            {t('nothingResolved')}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ),
          },
        ]}
      />
    </>
  )
}

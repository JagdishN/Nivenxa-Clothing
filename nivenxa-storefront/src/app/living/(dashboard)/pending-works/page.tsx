import { readAll, WITH_TOTAL, writeError } from '@/lib/living/readOrFail'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import type { PendingItem } from '@/lib/living/types'
import { getLang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { COMM } from '@/app/living/_ui/text/community'
import ConfirmSubmitButton from '../ConfirmSubmitButton'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import CardTabs from '@/app/living/_ui/CardTabs'
import MoneyTile, { MoneyTiles } from '@/app/living/_ui/MoneyTile'
import { buttonClass } from '@/app/living/_ui/Button'
import { DateText, Money } from '@/app/living/_ui/ui'
import { Due } from '@/app/living/_ui/Views'
import { DATE_LOCALE } from '@/lib/living/formatText'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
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
  const date = (v: string | null) => <DateText value={v} locale={DATE_LOCALE[lang]} />
  const remove = (item: PendingItem) => <ConfirmSubmitButton formAction={deletePendingItemAction.bind(null, item.id)} confirmMessage={t('deletePendingConfirm')} className={buttonClass('text')} title={t('removeNamed', { name: item.description })}>{t('remove')}</ConfirmSubmitButton>

  // the form that stood above the list, the same fields and action
  const add = (
    <SidePanel icon="plus" label={t('addAPendingItem')} title={t('addPendingItem')}>
      <PanelForm action={addPendingItemAction} submit={t('add')} emptyAfter>
        <Field id="description" label={t('description')} hint={t('pendingExample')}><input id="description" name="description" className={ui.input} aria-describedby="description-hint" required /></Field>
        <Field id="amount" label={t('estimatedAmount')}><input id="amount" name="amount" type="number" step="0.01" min="0" className={ui.input} /></Field>
        <Field id="raised_at" label={t('date')}><input id="raised_at" name="raised_at" type="date" className={ui.input} defaultValue={today} /></Field>
        <Field id="reason" label={t('whyNotInCycle')} hint={t('whyExample')}><input id="reason" name="reason" className={ui.input} aria-describedby="reason-hint" /></Field>
      </PanelForm>
    </SidePanel>
  )

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'pendingWorks')} line={t('pendingLine')} help={t('pendingIntro')} helpInHead>{add}</PageTop>
      <MoneyTiles>
        <MoneyTile kind="plain" count label={t('pendingItems')} value={pending.length} />
        <MoneyTile kind="due" label={t('pendingAmountNotInCycle')} value={totalPending} />
      </MoneyTiles>
      <Card>
        <CardTabs label={t('worksByStatus')} tabs={[
          { id: 'pending', label: t('pending'), badge: pending.length, content: (
            <Table plain caption={t('pending')} rows={pending} rowKey={(i) => i.id} empty={<p className={l.empty}>{t('nothingPending')}</p>} columns={[
              { key: 'description', label: t('description'), part: 'name', render: (i) => <strong>{i.description}</strong> },
              { key: 'amount', label: t('amount'), numeric: true, part: 'amount', render: (i) => (i.amount > 0 ? <Due><Money value={i.amount} /></Due> : <Money value={i.amount} />) },
              { key: 'reason', label: t('whyNotInCycle'), render: (i) => i.reason ?? '—' },
              { key: 'raised', label: t('raised'), render: (i) => date(i.raised_at) },
              { key: 'actions', label: '', part: 'status', render: (i) => (
                <span className={l.actions}>
                  <form action={resolvePendingItemAction}>
                    <input type="hidden" name="id" value={i.id} />
                    <button type="submit" className={buttonClass('secondary')}>{t('markResolved')}</button>
                  </form>
                  {remove(i)}
                </span>
              ) },
            ]} />
          ) },
          { id: 'resolved', label: t('resolvedTab'), badge: resolved.length, content: (
            <Table plain caption={t('resolvedTab')} rows={resolved} rowKey={(i) => i.id} empty={<p className={l.empty}>{t('nothingResolved')}</p>} columns={[
              { key: 'description', label: t('description'), part: 'name', render: (i) => <strong>{i.description}</strong> },
              { key: 'amount', label: t('amount'), numeric: true, part: 'amount', render: (i) => <Money value={i.amount} /> },
              { key: 'resolved', label: t('resolvedOn'), render: (i) => date(i.resolved_at) },
              { key: 'actions', label: '', part: 'status', render: (i) => (
                <span className={l.actions}>
                  <form action={reopenPendingItemAction}>
                    <input type="hidden" name="id" value={i.id} />
                    <button type="submit" className={buttonClass('secondary')}>{t('reopen')}</button>
                  </form>
                  {remove(i)}
                </span>
              ) },
            ]} />
          ) },
        ]} />
      </Card>
    </Kit>
  )
}

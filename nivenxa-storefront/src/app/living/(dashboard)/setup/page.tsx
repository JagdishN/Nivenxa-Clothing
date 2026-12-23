import { writeError } from '@/lib/living/readOrFail'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireMembership } from '@/lib/living/auth'
import { parseFlatTemplate } from '@/lib/living/apartments'
import { setLivingError, setLivingNotice } from '@/lib/living/flash'
import { getFlats, getPendingClaims } from '@/lib/living/queries'
import { getLang, type Lang } from '@/lib/living/i18n'
import { dbErrorText } from '@/lib/living/messages'
import { translator } from '@/app/living/_ui/i18n'
import { LSU } from '@/app/living/_ui/text/legacySetup'
import { navTitle } from '@/app/living/_ui/nav'
import { LOCALE } from '@/app/living/_ui/i18n'
import Kit from '@/app/living/_ui/Kit'
import { PageTop } from '@/app/living/_ui/PageTop'
import { Card } from '@/app/living/_ui/Page'
import CardTabs from '@/app/living/_ui/CardTabs'
import Table from '@/app/living/_ui/Table'
import SidePanel from '@/app/living/_ui/SidePanel'
import SplitButton from '@/app/living/_ui/SplitButton'
import PanelForm, { Field } from '@/app/living/_ui/PanelForm'
import FileBox from '@/app/living/_ui/FileBox'
import { buttonClass } from '@/app/living/_ui/Button'
import { Money } from '@/app/living/_ui/ui'
import ui from '@/app/living/_ui/ui.module.scss'
import l from '@/app/living/_ui/Lists.module.scss'
import s from './Setup.module.scss'

// The platform's absolute ceiling on Apartment.flat_count itself (validated
// when that field is set/edited) — NOT the number used for the "X / Y" cap
// on adding flats day-to-day. That's apartment.flat_count, the Admin's own
// configured building size, set at signup and editable below.
const PLATFORM_MAX_FLATS = 75

const tl = async () => { const lang = await getLang(); return { lang, t: translator(LSU, lang) } }

/** The flat-sheet parser reports in English; show its known messages in the reader's language. */
function flatParserText(message: string, lang: Lang): string {
  if (lang === 'en') return message
  const t = translator(LSU, lang)
  if (message.startsWith('The uploaded file has no worksheet')) return t('noWorksheet')
  if (message.startsWith('Could not find a "flat_no" column')) return t('noFlatNoColumn')
  const m = /^Row (\d+): flat_no "(.*)" is duplicated/.exec(message)
  if (m) return t('rowDuplicate', { n: m[1], flat: m[2] })
  return dbErrorText(message, lang)
}

async function uploadFlatsAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const file = formData.get('file') as File | null
  if (!file || file.size === 0) {
    await setLivingError((await tl()).t('chooseFile'))
    redirect('/living/setup')
  }

  const { rows, errors } = await parseFlatTemplate(await file.arrayBuffer())
  if (rows.length === 0) {
    { const { lang, t } = await tl(); await setLivingError(errors[0] ? flatParserText(errors[0], lang) : t('noFlatsInFile')) }
    redirect('/living/setup')
  }

  const existing = await getFlats(supabase, apartment.id)
  if (existing.length + rows.length > apartment.flat_count) {
    await setLivingError((await tl()).t('overCount', { total: existing.length + rows.length, count: apartment.flat_count }))
    redirect('/living/setup')
  }

  const { error } = await supabase.from('living_flats').insert(
    rows.map((row) => ({
      apartment_id: apartment.id,
      flat_no: row.flat_no,
      owner_name: row.owner_name,
      owner_contact: row.owner_contact,
    }))
  )
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }

  { const { t } = await tl(); await setLivingNotice(errors.length > 0 ? t('addedSkipped', { n: rows.length, skipped: errors.length }) : t('added', { n: rows.length })) }
  redirect('/living/setup')
}

async function addFlatAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const existing = await getFlats(supabase, apartment.id)
  if (existing.length >= apartment.flat_count) {
    await setLivingError((await tl()).t('atCount', { count: apartment.flat_count }))
    redirect('/living/setup')
  }

  const { error } = await supabase.from('living_flats').insert({
    apartment_id: apartment.id,
    flat_no: String(formData.get('flat_no') ?? '').trim(),
    owner_name: String(formData.get('owner_name') ?? '').trim() || null,
    owner_contact: String(formData.get('owner_contact') ?? '').trim() || null,
  })
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('flatAdded'))
  redirect('/living/setup')
}

/** Edits exactly one flat — the pencil-icon row edit on the Flats table, not a bulk save. */
async function updateSingleFlatAction(flatId: string, formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])

  const flatNo = String(formData.get('flat_no') ?? '').trim()
  if (!flatNo) {
    await setLivingError((await tl()).t('flatNoRequired'))
    redirect('/living/setup')
  }
  const ownerName = String(formData.get('owner_name') ?? '').trim()
  const ownerContact = String(formData.get('owner_contact') ?? '').trim()
  const sqFtRaw = formData.get('sq_ft')
  const shareOverrideRaw = formData.get('share_override')
  const excludedFromBilling = formData.get('excluded') === 'on'
  const mergeInto = String(formData.get('merge_into') ?? '').trim()

  const error = writeError(await supabase
    .from('living_flats')
    .update({
      flat_no: flatNo,
      owner_name: ownerName || null,
      owner_contact: ownerContact || null,
      sq_ft: sqFtRaw === null || sqFtRaw === '' ? null : Number(sqFtRaw),
      share_override: shareOverrideRaw === null || shareOverrideRaw === '' ? null : Number(shareOverrideRaw),
      excluded_from_billing: excludedFromBilling,
      merged_into_flat_id: mergeInto || null,
    })
    .eq('id', flatId)
    .eq('apartment_id', apartment.id)
    .select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('flatUpdated'))
  redirect('/living/setup')
}

async function updateFlatCountAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const flatCount = Number(formData.get('flat_count') ?? 0)
  if (flatCount < 1 || flatCount > PLATFORM_MAX_FLATS) {
    await setLivingError((await tl()).t('countRange', { max: PLATFORM_MAX_FLATS }))
    redirect('/living/setup')
  }

  const existing = await getFlats(supabase, apartment.id)
  if (flatCount < existing.length) {
    await setLivingError((await tl()).t('countBelowExisting', { n: existing.length }))
    redirect('/living/setup')
  }

  const error = writeError(await supabase.from('living_apartments').update({ flat_count: flatCount }).eq('id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('countUpdated'))
  redirect('/living/setup')
}

async function updateSharedCostDivisorAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const raw = String(formData.get('shared_cost_divisor') ?? '').trim()
  const divisor = raw === '' ? null : Number(raw)
  if (divisor !== null && (!Number.isFinite(divisor) || divisor <= 0)) {
    await setLivingError((await tl()).t('divisorInvalid'))
    redirect('/living/setup')
  }

  const error = writeError(await supabase.from('living_apartments').update({ shared_cost_divisor: divisor }).eq('id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('divisorUpdated'))
  redirect('/living/setup')
}

async function updateOpeningCashBalanceAction(formData: FormData) {
  'use server'
  const { supabase, apartment } = await requireMembership(['admin'])
  const raw = String(formData.get('opening_cash_balance') ?? '').trim()
  const balance = raw === '' ? null : Number(raw)
  if (balance !== null && !Number.isFinite(balance)) {
    await setLivingError((await tl()).t('openingInvalid'))
    redirect('/living/setup')
  }

  const error = writeError(await supabase.from('living_apartments').update({ opening_cash_balance: balance }).eq('id', apartment.id).select('id'))
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('openingUpdated'))
  redirect('/living/setup')
}

async function approveClaimAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['admin'])
  const { error } = await supabase.rpc('living_approve_claim', { p_claim_id: String(formData.get('claim_id')) })
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('requestApproved'))
  redirect('/living/setup')
}

async function rejectClaimAction(formData: FormData) {
  'use server'
  const { supabase } = await requireMembership(['admin'])
  const { error } = await supabase.rpc('living_reject_claim', { p_claim_id: String(formData.get('claim_id')) })
  if (error) {
    await setLivingError(dbErrorText(error.message, await getLang()))
    redirect('/living/setup')
  }
  await setLivingNotice((await tl()).t('requestDeclined'))
  redirect('/living/setup')
}

export default async function LivingSetupPage() {
  const [{ supabase, apartment }, lang] = await Promise.all([requireMembership(['admin']), getLang()])
  const t = translator(LSU, lang)
  const [flats, claims] = await Promise.all([getFlats(supabase, apartment.id), getPendingClaims(supabase, apartment.id)])
  const num = (v: number) => v.toLocaleString(LOCALE[lang])
  const dash = <span className={s.none} aria-label={t('none')}>—</span>
  const noOwner = flats.filter((f) => !f.owner_name).length
  const merged = flats.some((f) => f.merged_into_flat_id)
  const line = [flats.length === 1 ? t('flatsOne') : t('flatsN', { n: flats.length }), t('withoutOwnerN', { n: noOwner })].join(' · ')
  const field = (id: string, label: string, input: ReactNode, hint?: string) => <Field id={id} label={label} hint={hint}>{input}</Field>

  // the ways to add flats the page already had: one by hand (the main part), the template upload, and the set flat count, each in a side panel with the same fields and action
  const addOne = (
    <PanelForm action={addFlatAction} submit={t('addFlat')} emptyAfter>
      {field('flat_no', t('flatNumber'), <input id="flat_no" name="flat_no" className={ui.input} required />)}
      {field('owner_name', t('ownerName'), <input id="owner_name" name="owner_name" className={ui.input} />)}
      {field('owner_contact', t('ownerContact'), <input id="owner_contact" name="owner_contact" className={ui.input} />)}
    </PanelForm>
  )
  const upload = (
    <PanelForm action={uploadFlatsAction} submit={t('upload')} emptyAfter>
      <p className={l.lead}>{t('bulkIntro')} <code>flat_no</code>, <code>owner_name</code>, <code>owner_contact</code>.</p>
      <FileBox name="file" accept=".xlsx" title={t('spreadsheetFile')} choose={t('spreadsheetFile')} label={t('spreadsheetFile')} required />
    </PanelForm>
  )
  const count = (
    <PanelForm action={updateFlatCountAction} submit={t('update')}>
      {field('flat_count', t('configuredCount'), <input id="flat_count" name="flat_count" type="number" min={1} max={PLATFORM_MAX_FLATS} className={ui.input} defaultValue={apartment.flat_count} aria-describedby="flat_count-hint" />,
        (flats.length === 1 ? t('countHint1', { max: PLATFORM_MAX_FLATS }) : t('countHint', { max: PLATFORM_MAX_FLATS, n: flats.length })))}
    </PanelForm>
  )

  // one flat in a side panel: the same fields and action as the row's pencil form had; the join-code email moves here from the row
  const editFlat = (flat: (typeof flats)[number]) => {
    const fid = `flat-${flat.id}`, others = flats.filter((o) => o.id !== flat.id)
    const mailBody = [t('mailGreeting', { name: flat.owner_name ?? t('mailThere') }), '', t('mailInvite', { apartment: apartment.name, flat: flat.flat_no }), '', t('mailCode', { code: apartment.join_code }), '', t('mailHow')].join('\n')
    const mail = flat.owner_contact?.includes('@')
      ? <p className={l.lead}><a href={`mailto:${flat.owner_contact}?subject=${encodeURIComponent(t('mailSubject', { apartment: apartment.name }))}&body=${encodeURIComponent(mailBody)}`} title={t('emailJoinCode', { to: flat.owner_contact })}>{t('sendJoinCode')}</a></p> : null
    return (
      <SidePanel kind="text" label={t('edit')} name={t('editFlat', { flat: flat.flat_no })} title={t('editFlatTitle')} sub={t('flatLabel', { flat: flat.flat_no })}>
        {mail}
        <PanelForm action={updateSingleFlatAction.bind(null, flat.id)} submit={t('save')}>
          {field(`${fid}-no`, t('flat'), <input id={`${fid}-no`} name="flat_no" className={ui.input} defaultValue={flat.flat_no} required />)}
          <div className={l.two}>
            {field(`${fid}-owner`, t('owner'), <input id={`${fid}-owner`} name="owner_name" className={ui.input} defaultValue={flat.owner_name ?? ''} />)}
            {field(`${fid}-contact`, t('contact'), <input id={`${fid}-contact`} name="owner_contact" className={ui.input} defaultValue={flat.owner_contact ?? ''} />)}
            {field(`${fid}-sqft`, t('areaSqFt'), <input id={`${fid}-sqft`} name="sq_ft" className={ui.input} type="number" step="0.01" defaultValue={flat.sq_ft ?? ''} />)}
            {field(`${fid}-share`, t('splitOverride'), <input id={`${fid}-share`} name="share_override" className={ui.input} type="number" step="0.01" defaultValue={flat.share_override ?? ''} />)}
          </div>
          <label className={s.check}><input type="checkbox" name="excluded" defaultChecked={flat.excluded_from_billing} /> {t('sharedMeter')}</label>
          {field(`${fid}-merge`, t('mergeWaterInto'), <select id={`${fid}-merge`} name="merge_into" className={ui.select} defaultValue={flat.merged_into_flat_id ?? ''}>
            <option value="">{t('none')}</option>{others.map((o) => <option key={o.id} value={o.id}>{o.flat_no}</option>)}</select>)}
        </PanelForm>
      </SidePanel>
    )
  }

  const flatsTable = (
    <>
      <Table plain caption={t('flatsTable')} rows={flats} rowKey={(f) => f.id} empty={<p className={l.empty}>{t('noFlats')}</p>} columns={[
        { key: 'flat', label: t('flat'), part: 'name', render: (f) => <strong>{t('flatLabel', { flat: f.flat_no })}</strong> },
        { key: 'owner', label: t('owner'), render: (f) => f.owner_name ?? dash },
        { key: 'contact', label: t('contact'), render: (f) => f.owner_contact ?? dash },
        { key: 'area', label: t('areaSqFt'), numeric: true, render: (f) => (f.sq_ft == null ? dash : num(Number(f.sq_ft))) },
        { key: 'share', label: t('splitOverride'), numeric: true, render: (f) => (f.share_override == null ? dash : num(Number(f.share_override))) },
        { key: 'meter', label: t('waterMeter'), render: (f) => (f.excluded_from_billing ? t('sharedCommon') : dash) },
        ...(merged ? [{ key: 'merged', label: t('mergedInto'), render: (f: (typeof flats)[number]) => (flats.find((o) => o.id === f.merged_into_flat_id) ? t('flatLabel', { flat: flats.find((o) => o.id === f.merged_into_flat_id)!.flat_no }) : dash) }] : []),
        { key: 'edit', label: '', part: 'status', render: (f) => <span className={s.end}>{editFlat(f)}</span> },
      ]} />
    </>
  )

  // the common split: the two figures the tab set, each with Change in a side panel (the same fields and actions)
  const split = (
    <div className={s.settings}>
      <section className={s.setting}>
        <div className={s.settingText}>
          <h3>{t('splitTitle')}</h3>
          <p>{t('splitIntro')}</p>
          <p className={s.value}>{t('dividedBy')}: <strong>{num(apartment.shared_cost_divisor ?? flats.length)}</strong> · {apartment.shared_cost_divisor ? t('overrideNote') : t('autoNote')}</p>
        </div>
        <SidePanel kind="secondary" label={t('change')} name={`${t('change')}: ${t('splitTitle')}`} title={t('splitTitle')}>
          <PanelForm action={updateSharedCostDivisorAction} submit={t('update')}>
            <p className={l.lead}>{t('splitIntro')}</p>
            {field('shared_cost_divisor', t('divisor'), <input id="shared_cost_divisor" name="shared_cost_divisor" type="number" min={1} className={ui.input} defaultValue={apartment.shared_cost_divisor ?? ''} placeholder={String(flats.length)} aria-describedby="shared_cost_divisor-hint" />,
              t('dividingBy', { n: apartment.shared_cost_divisor ?? flats.length }))}
          </PanelForm>
        </SidePanel>
      </section>
      <section className={s.setting}>
        <div className={s.settingText}>
          <h3>{t('openingBalance')}</h3>
          <p>{t('openingIntroBefore')} <Link href="/living/statements">{t('statementsLink')}</Link>. {t('openingIntroAfter')}</p>
          <p className={s.value}>{apartment.opening_cash_balance == null ? t('openingNone') : <strong><Money value={apartment.opening_cash_balance} /></strong>}</p>
        </div>
        <SidePanel kind="secondary" label={t('change')} name={`${t('change')}: ${t('openingBalance')}`} title={t('openingBalance')}>
          <PanelForm action={updateOpeningCashBalanceAction} submit={t('update')}>
            {field('opening_cash_balance', t('openingBalance'), <input id="opening_cash_balance" name="opening_cash_balance" type="number" step="0.01" className={ui.input} defaultValue={apartment.opening_cash_balance ?? ''} placeholder="0" />)}
          </PanelForm>
        </SidePanel>
      </section>
    </div>
  )

  // join requests: Approve and Decline side by side, the same forms and actions
  const requests = claims.length === 0 ? <p className={l.empty}>{t('noRequests')}</p> : (
    <ul className={l.rows}>
      {claims.map((claim) => (
        <li key={claim.id}>
          <span className={l.rowMain}><strong>{t('flatLabel', { flat: claim.flat.flat_no })}</strong> <span className={s.muted}>{t('requestFrom', { who: claim.requester_email ?? claim.requester_phone ?? t('noContact') })}</span></span>
          <span className={l.actions}>
            <form action={approveClaimAction}><input type="hidden" name="claim_id" value={claim.id} /><button type="submit" className={buttonClass('primary')}>{t('approve')}</button></form>
            <form action={rejectClaimAction}><input type="hidden" name="claim_id" value={claim.id} /><button type="submit" className={buttonClass('secondary')}>{t('decline')}</button></form>
          </span>
        </li>
      ))}
    </ul>
  )

  return (
    <Kit>
      <PageTop title={navTitle(lang, 'apartmentSetup')} line={line} help={t('flatsHelp')} helpInHead>
        <SplitButton actions={[
          { id: 'add', label: t('addFlats'), title: t('addManually'), icon: 'plus', content: addOne },
          { id: 'upload', label: t('bulkImport'), title: t('bulkUpload'), content: upload },
          { id: 'count', label: t('configuredCount'), content: count },
        ]} />
      </PageTop>
      <Card>
        <CardTabs label={t('flatsTabsLabel')} tabs={[
          { id: 'flats', label: t('tabFlats'), badge: flats.length, content: flatsTable },
          { id: 'split', label: t('tabSplit'), content: split },
          { id: 'requests', label: t('tabRequests'), badge: claims.length, content: requests },
        ]} />
      </Card>
    </Kit>
  )
}

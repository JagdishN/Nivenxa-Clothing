import { writeError } from '@/lib/living/readOrFail'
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
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import Tabs from '../Tabs'
import FlatRow from './FlatRow'
import styles from './Setup.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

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

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '1.5rem' }}>
        {navTitle(lang, 'apartmentSetup')}
      </h1>

      <Tabs
        tabs={[
          {
            id: 'flats',
            label: t('tabFlats'),
            content: (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.75rem' }}>
                  <h2 className={homeStyles.sectionTitle} style={{ margin: 0 }}>
                    {t('flatsCount', { n: flats.length, count: apartment.flat_count })}
                  </h2>
                  <form action={updateFlatCountAction} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <label htmlFor="flat_count" className={theme.muted} style={{ fontSize: '0.85rem' }}>
                      {t('configuredCount')}
                    </label>
                    <input
                      id="flat_count"
                      name="flat_count"
                      type="number"
                      min={1}
                      max={PLATFORM_MAX_FLATS}
                      className={theme.input}
                      style={{ width: '5rem' }}
                      defaultValue={apartment.flat_count}
                    />
                    <button type="submit" className={theme.buttonGhost}>
                      {t('update')}
                    </button>
                  </form>
                </div>

                {/* An action, not a peer view — a <details> disclosure rather than a tab, opened on demand instead of always taking up its own place in the tab row. */}
                <details className={styles.addFlats}>
                  <summary className={`${theme.button} ${styles.addFlatsSummary}`}>
                    <MaterialIcon name="add" size={16} style={{ marginRight: '0.3rem' }} />
                    {t('addFlats')}
                  </summary>
                  <div className={styles.addFlatsPanel}>
                    <div className={theme.card}>
                      <h2 className={homeStyles.sectionTitle}>{t('bulkUpload')}</h2>
                      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                        {t('bulkIntro')} <code>flat_no</code>, <code>owner_name</code>, <code>owner_contact</code>.
                      </p>
                      <form action={uploadFlatsAction}>
                        <div className={theme.field}>
                          <input type="file" name="file" accept=".xlsx" aria-label={t('spreadsheetFile')} required />
                        </div>
                        <button type="submit" className={theme.button}>
                          {t('upload')}
                        </button>
                      </form>
                    </div>

                    <div className={theme.card}>
                      <h2 className={homeStyles.sectionTitle}>{t('addManually')}</h2>
                      <form action={addFlatAction} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                        <div className={theme.field} style={{ marginBottom: 0 }}>
                          <label className={theme.label} htmlFor="flat_no">
                            {t('flatNumber')}
                          </label>
                          <input id="flat_no" name="flat_no" className={theme.input} required />
                        </div>
                        <div className={theme.field} style={{ marginBottom: 0 }}>
                          <label className={theme.label} htmlFor="owner_name">
                            {t('ownerName')}
                          </label>
                          <input id="owner_name" name="owner_name" className={theme.input} />
                        </div>
                        <div className={theme.field} style={{ marginBottom: 0 }}>
                          <label className={theme.label} htmlFor="owner_contact">
                            {t('ownerContact')}
                          </label>
                          <input id="owner_contact" name="owner_contact" className={theme.input} />
                        </div>
                        <button type="submit" className={theme.button}>
                          <MaterialIcon name="add" size={16} style={{ marginRight: "0.3rem" }} />{t('addFlat')}
                        </button>
                      </form>
                    </div>
                  </div>
                </details>

                <div className={theme.card}>
                  <div className={theme.tableScroll}>
                    <table className={theme.table}>
                      <thead>
                        <tr>
                          <th>{t('flat')}</th>
                          <th>{t('owner')}</th>
                          <th>{t('contact')}</th>
                          <th className={theme.num}>{t('sqFt')}</th>
                          <th className={theme.num}>{t('splitOverride')}</th>
                          <th>{t('waterMeter')}</th>
                          <th>{t('mergedInto')}</th>
                          <th aria-label={t('actions')}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {flats.map((flat) => (
                          <FlatRow
                            key={flat.id}
                            flat={flat}
                            otherFlats={flats.filter((other) => other.id !== flat.id)}
                            apartmentName={apartment.name}
                            joinCode={apartment.join_code}
                            action={updateSingleFlatAction.bind(null, flat.id)}
                          />
                        ))}
                        {flats.length === 0 && (
                          <tr>
                            <td colSpan={8} className={theme.muted}>
                              {t('noFlats')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <p className={theme.muted} style={{ marginTop: '0.75rem' }}>
                    {t('flatsHelp')}
                  </p>
                </div>
              </>
            ),
          },
          {
            id: 'split',
            label: t('tabSplit'),
            content: (
              <>
                <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {t('splitIntro')}
                  </p>
                  <form action={updateSharedCostDivisorAction} style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem' }}>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="shared_cost_divisor">
                        {t('divisor')}
                      </label>
                      <input
                        id="shared_cost_divisor"
                        name="shared_cost_divisor"
                        type="number"
                        min={1}
                        className={theme.input}
                        style={{ width: '6rem' }}
                        defaultValue={apartment.shared_cost_divisor ?? ''}
                        placeholder={String(flats.length)}
                      />
                    </div>
                    <button type="submit" className={theme.buttonGhost}>
                      {t('update')}
                    </button>
                  </form>
                  <p className={theme.muted} style={{ marginTop: '0.5rem' }}>
                    {t('dividingBy', { n: apartment.shared_cost_divisor ?? flats.length })}{' '}
                    {apartment.shared_cost_divisor ? t('overrideNote') : t('autoNote')}
                  </p>
                </div>

                <div className={theme.card}>
                  <p className={theme.muted} style={{ marginBottom: '1rem' }}>
                    {t('openingIntroBefore')} <Link href="/living/statements">{t('statementsLink')}</Link>. {t('openingIntroAfter')}
                  </p>
                  <form action={updateOpeningCashBalanceAction} style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem' }}>
                    <div className={theme.field} style={{ marginBottom: 0 }}>
                      <label className={theme.label} htmlFor="opening_cash_balance">
                        {t('openingBalance')}
                      </label>
                      <input
                        id="opening_cash_balance"
                        name="opening_cash_balance"
                        type="number"
                        step="0.01"
                        className={theme.input}
                        style={{ width: '10rem' }}
                        defaultValue={apartment.opening_cash_balance ?? ''}
                        placeholder="0"
                      />
                    </div>
                    <button type="submit" className={theme.buttonGhost}>
                      {t('update')}
                    </button>
                  </form>
                </div>
              </>
            ),
          },
          {
            id: 'requests',
            label: t('tabRequests'),
            badge: claims.length,
            content: (
              <div className={homeStyles.rowList}>
                {claims.map((claim) => (
                  <div key={claim.id} className={homeStyles.row}>
                    <span>
                      {t('flatLabel', { flat: claim.flat.flat_no })}
                      <span className={theme.muted}> — {claim.requester_email ?? claim.requester_phone ?? t('noContact')}</span>
                    </span>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <form action={approveClaimAction}>
                        <input type="hidden" name="claim_id" value={claim.id} />
                        <button type="submit" className={theme.buttonGhost}>
                          {t('approve')}
                        </button>
                      </form>
                      <form action={rejectClaimAction}>
                        <input type="hidden" name="claim_id" value={claim.id} />
                        <button type="submit" className={theme.buttonGhost}>
                          {t('decline')}
                        </button>
                      </form>
                    </div>
                  </div>
                ))}
                {claims.length === 0 && <p className={theme.muted}>{t('noRequests')}</p>}
              </div>
            ),
          },
        ]}
      />
    </>
  )
}

'use client'

import { useState } from 'react'
import { IconCheck, IconPencil, IconX } from '@tabler/icons-react'
import type { Flat } from '@/lib/living/types'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LSU } from '@/app/living/_ui/text/legacySetup'
import MaterialIcon from '../../MaterialIcon'
import theme from '../../LivingTheme.module.scss'
import styles from './Setup.module.scss'

/**
 * Read-only by default — a whole table of always-editable inputs looked
 * like a spreadsheet and invited accidental edits. Clicking the pencil
 * swaps this one row into a form; saving (or cancelling) swaps it back.
 * Saving redirects the whole page (see updateSingleFlatAction), which
 * naturally remounts this component back to view mode with fresh data —
 * no need to reset local state after a successful save.
 */
export default function FlatRow({
  flat,
  otherFlats,
  action,
  apartmentName,
  joinCode,
}: {
  flat: Flat
  otherFlats: { id: string; flat_no: string }[]
  action: (formData: FormData) => void
  apartmentName: string
  joinCode: string
}) {
  const t = translator(LSU, useLang())
  const [editing, setEditing] = useState(false)
  const fid = `flat-${flat.id}`

  if (!editing) {
    const contactIsEmail = flat.owner_contact?.includes('@')
    const mailBody = [
      t('mailGreeting', { name: flat.owner_name ?? t('mailThere') }),
      '',
      t('mailInvite', { apartment: apartmentName, flat: flat.flat_no }),
      '',
      t('mailCode', { code: joinCode }),
      '',
      t('mailHow'),
    ].join('\n')
    const mailHref = `mailto:${flat.owner_contact}?subject=${encodeURIComponent(t('mailSubject', { apartment: apartmentName }))}&body=${encodeURIComponent(mailBody)}`

    return (
      <tr className={styles.flatRowView}>
        <td>{flat.flat_no}</td>
        <td>{flat.owner_name ?? '—'}</td>
        <td>{flat.owner_contact ?? '—'}</td>
        <td className={theme.num}>{flat.sq_ft ?? '—'}</td>
        <td className={theme.num}>{flat.share_override ?? '—'}</td>
        <td>{flat.excluded_from_billing ? t('sharedCommon') : '—'}</td>
        <td>{otherFlats.find((f) => f.id === flat.merged_into_flat_id)?.flat_no ?? '—'}</td>
        <td>
          <div style={{ display: 'flex', gap: '0.2rem' }}>
            {contactIsEmail && (
              <a href={mailHref} className={theme.iconButton} title={t('emailJoinCode', { to: flat.owner_contact ?? '' })} aria-label={t('emailJoinCode', { to: flat.owner_contact ?? '' })}>
                <MaterialIcon name="mail" size={18} />
              </a>
            )}
            <button type="button" className={theme.iconButton} title={t('editFlat', { flat: flat.flat_no })} aria-label={t('editFlat', { flat: flat.flat_no })} onClick={() => setEditing(true)}>
              <IconPencil size={18} stroke={1.75} />
            </button>
          </div>
        </td>
      </tr>
    )
  }

  return (
    <tr>
      <td colSpan={8}>
        <form action={action} className={styles.editForm}>
          <div className={theme.field} style={{ marginBottom: 0, width: '6rem' }}>
            <label className={theme.label} htmlFor={`${fid}-no`}>{t('flat')}</label>
            <input id={`${fid}-no`} name="flat_no" className={theme.input} defaultValue={flat.flat_no} required />
          </div>
          <div className={theme.field} style={{ marginBottom: 0, width: '10rem' }}>
            <label className={theme.label} htmlFor={`${fid}-owner`}>{t('owner')}</label>
            <input id={`${fid}-owner`} name="owner_name" className={theme.input} defaultValue={flat.owner_name ?? ''} />
          </div>
          <div className={theme.field} style={{ marginBottom: 0, width: '10rem' }}>
            <label className={theme.label} htmlFor={`${fid}-contact`}>{t('contact')}</label>
            <input id={`${fid}-contact`} name="owner_contact" className={theme.input} defaultValue={flat.owner_contact ?? ''} />
          </div>
          <div className={theme.field} style={{ marginBottom: 0, width: '6rem' }}>
            <label className={theme.label} htmlFor={`${fid}-sqft`}>{t('sqFt')}</label>
            <input id={`${fid}-sqft`} name="sq_ft" className={theme.input} type="number" step="0.01" defaultValue={flat.sq_ft ?? ''} />
          </div>
          <div className={theme.field} style={{ marginBottom: 0, width: '7rem' }}>
            <label className={theme.label} htmlFor={`${fid}-share`}>{t('splitOverride')}</label>
            <input id={`${fid}-share`} name="share_override" className={theme.input} type="number" step="0.01" defaultValue={flat.share_override ?? ''} />
          </div>
          <div className={theme.field} style={{ marginBottom: 0 }}>
            <label className={theme.label} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <input type="checkbox" name="excluded" defaultChecked={flat.excluded_from_billing} />
              {t('sharedMeter')}
            </label>
          </div>
          <div className={theme.field} style={{ marginBottom: 0, width: '9rem' }}>
            <label className={theme.label} htmlFor={`${fid}-merge`}>{t('mergeWaterInto')}</label>
            <select id={`${fid}-merge`} name="merge_into" className={theme.select} defaultValue={flat.merged_into_flat_id ?? ''}>
              <option value="">{t('none')}</option>
              {otherFlats.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.flat_no}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: '0.2rem' }}>
            <button type="submit" className={theme.iconButtonSuccess} title={t('save')} aria-label={t('save')}>
              <IconCheck size={18} stroke={1.75} />
            </button>
            <button type="button" className={theme.iconButtonDanger} title={t('cancel')} aria-label={t('cancel')} onClick={() => setEditing(false)}>
              <IconX size={18} stroke={1.75} />
            </button>
          </div>
        </form>
      </td>
    </tr>
  )
}

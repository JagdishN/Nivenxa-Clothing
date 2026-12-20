'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LW } from '@/app/living/_ui/text/legacyWater'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import theme from '../../LivingTheme.module.scss'

export interface ReadingRowData {
  flatId: string
  flatNo: string
  previous: number | null
  current: number | null
  flagged: boolean
  flaggedNote: string | null
}

/**
 * Previous/Current are controlled here (not defaultValue) purely so
 * Consumption can update on every keystroke instead of only after a
 * save-and-reload round trip — the save itself still goes through the same
 * server action as a plain form submit, nothing about persistence changes.
 */
export default function ReadingsTable({ rows, month, save }: { rows: ReadingRowData[]; month: string; save: (formData: FormData) => Promise<KeepResult> }) {
  const t = translator(LW, useLang())
  const [values, setValues] = useState(() => new Map(rows.map((r) => [r.flatId, { previous: r.previous, current: r.current }])))

  function setField(flatId: string, field: 'previous' | 'current', raw: string) {
    setValues((prev) => {
      const next = new Map(prev)
      next.set(flatId, { ...next.get(flatId)!, [field]: raw === '' ? null : Number(raw) })
      return next
    })
  }

  return (
    <KeepForm action={save}>
      <input type="hidden" name="month" value={month} />
      <div className={theme.card}>
        <div className={theme.tableScroll}>
          <table className={theme.table}>
            <thead>
              <tr>
                <th>{t('flat')}</th>
                <th className={theme.num}>{t('previous')}</th>
                <th className={theme.num}>{t('current')}</th>
                <th className={theme.num}>{t('consumption')}</th>
                <th>{t('meterBroken')}</th>
                <th>{t('note')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const v = values.get(row.flatId)!
                const consumption = v.current !== null && v.previous !== null ? v.current - v.previous : null
                return (
                  <tr key={row.flatId}>
                    <td>{row.flatNo}</td>
                    <td>
                      <input
                        name={`previous_${row.flatId}`}
                        aria-label={t('fieldForFlat', { field: t('previous'), flat: row.flatNo })}
                        className={theme.input}
                        type="number"
                        step="0.01"
                        value={v.previous ?? ''}
                        onChange={(e) => setField(row.flatId, 'previous', e.target.value)}
                      />
                    </td>
                    <td>
                      <input
                        name={`current_${row.flatId}`}
                        aria-label={t('fieldForFlat', { field: t('current'), flat: row.flatNo })}
                        className={theme.input}
                        type="number"
                        step="0.01"
                        value={v.current ?? ''}
                        onChange={(e) => setField(row.flatId, 'current', e.target.value)}
                      />
                    </td>
                    <td className={theme.num}>{consumption !== null ? consumption.toLocaleString('en-IN') : '—'}</td>
                    <td>
                      <input type="checkbox" name={`flagged_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('meterBroken'), flat: row.flatNo })} defaultChecked={row.flagged} />
                    </td>
                    <td>
                      <input name={`flagged_note_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('note'), flat: row.flatNo })} className={theme.input} defaultValue={row.flaggedNote ?? ''} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <button type="submit" className={theme.button} style={{ marginTop: '1rem' }}>
          {t('save')}
        </button>
      </div>
    </KeepForm>
  )
}

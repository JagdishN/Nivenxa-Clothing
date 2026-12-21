'use client'
import { useState } from 'react'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LW } from '@/app/living/_ui/text/legacyWater'
import KeepForm, { type KeepResult } from '@/app/living/_ui/KeepForm'
import Button, { Buttons } from '@/app/living/_ui/Button'
import { Stack } from '@/app/living/_ui/PageTop'
import Table from '@/app/living/_ui/Table'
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
      <Stack>
        <Table fields caption={t('readings')} rows={rows} rowKey={(row) => row.flatId} columns={[
          { key: 'f', label: t('flat'), render: (row) => row.flatNo },
          { key: 'p', label: t('previous'), numeric: true, render: (row) => <input name={`previous_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('previous'), flat: row.flatNo })} className={theme.input} type="number" inputMode="decimal" step="0.01" value={values.get(row.flatId)!.previous ?? ''} onChange={(e) => setField(row.flatId, 'previous', e.target.value)} /> },
          { key: 'c', label: t('current'), numeric: true, render: (row) => <input name={`current_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('current'), flat: row.flatNo })} className={theme.input} type="number" inputMode="decimal" step="0.01" value={values.get(row.flatId)!.current ?? ''} onChange={(e) => setField(row.flatId, 'current', e.target.value)} /> },
          { key: 'u', label: t('consumption'), numeric: true, part: 'amount', render: (row) => { const v = values.get(row.flatId)!; return v.current !== null && v.previous !== null ? (v.current - v.previous).toLocaleString('en-IN') : '—' } },
          { key: 'b', label: t('meterBroken'), render: (row) => <input type="checkbox" name={`flagged_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('meterBroken'), flat: row.flatNo })} defaultChecked={row.flagged} /> },
          { key: 'n', label: t('note'), render: (row) => <input name={`flagged_note_${row.flatId}`} aria-label={t('fieldForFlat', { field: t('note'), flat: row.flatNo })} className={theme.input} defaultValue={row.flaggedNote ?? ''} /> },
        ]} />
        <Buttons><Button type="submit" kind="primary">{t('save')}</Button></Buttons>
      </Stack>
    </KeepForm>
  )
}

'use client'
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { setLivingFlashClient } from '@/lib/living/flashClient'
import { useLang } from '@/app/living/_ui/LangContext'
import { translator } from '@/app/living/_ui/i18n'
import { LW } from '@/app/living/_ui/text/legacyWater'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import styles from './UploadReadingsForm.module.scss'

interface FlatOption {
  id: string
  flatNo: string
  previous: number | null
}

interface ExtractedRow {
  flat_no: string
  current_reading: number
  confidence: 'high' | 'low'
}

interface ReviewRow {
  flatId: string
  flatNo: string
  previous: number | null
  current: number | null
  confidence: 'high' | 'low' | 'unmatched' | 'not-found'
}

const normalize = (flatNo: string) => flatNo.trim().toLowerCase()

// One calm message (LW.unreadable) for any extraction failure — a failed call, a timeout,
// or output that didn't parse. Shown instead of the server's own error
// text (logged to the console instead), so it stays exact regardless of
// cause. The ReadingsTable on this same page always stays available, so
// "please enter readings manually" is never a dead end.

/**
 * Upload → Claude vision extracts flat_no/reading pairs → this builds a
 * review table (matched against the apartment's real flats, consumption
 * computed live) → Admin corrects anything wrong → Confirm applies it via
 * a Server Action. Never saves anything without that confirm step — a
 * misread digit here becomes a wrong bill, so nothing is automatic.
 */
export default function UploadReadingsForm({
  flats,
  apply,
}: {
  flats: FlatOption[]
  apply: (entries: { flatId: string; current: number }[]) => Promise<{ error?: string }>
}) {
  const router = useRouter()
  const t = translator(LW, useLang())
  const [step, setStep] = useState<'upload' | 'review'>('upload')
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<ReviewRow[]>([])
  const [unmatched, setUnmatched] = useState<ExtractedRow[]>([])

  function pickFile(f: File | null) {
    setFile(f)
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return f ? URL.createObjectURL(f) : null
    })
  }

  async function extract(e: FormEvent) {
    e.preventDefault()
    if (!file) return
    setError(null)
    setPending(true)

    const formData = new FormData()
    formData.append('file', file)
    let data: { rows?: ExtractedRow[]; error?: string }
    try {
      const res = await fetch('/api/living/extract-readings', { method: 'POST', body: formData })
      data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'extract-readings failed')
    } catch (err) {
      // Logged for debugging; never shown — the admin always sees the one
      // calm unreadable message below instead, regardless of cause.
      console.error('extract-readings:', err instanceof Error ? err.message : err)
      setPending(false)
      setError(t('unreadable'))
      return
    }
    setPending(false)

    const extractedByFlatNo = new Map((data.rows ?? []).map((r) => [normalize(r.flat_no), r]))
    const matched: ReviewRow[] = flats.map((f) => {
      const key = normalize(f.flatNo)
      const found = extractedByFlatNo.get(key)
      extractedByFlatNo.delete(key)
      return {
        flatId: f.id,
        flatNo: f.flatNo,
        previous: f.previous,
        current: found?.current_reading ?? null,
        confidence: found ? found.confidence : 'not-found',
      }
    })
    setRows(matched)
    setUnmatched([...extractedByFlatNo.values()])
    setStep('review')
  }

  function setCurrent(flatId: string, raw: string) {
    setRows((prev) => prev.map((r) => (r.flatId === flatId ? { ...r, current: raw === '' ? null : Number(raw) } : r)))
  }

  async function confirm() {
    setPending(true)
    setError(null)
    const entries = rows.filter((r): r is ReviewRow & { current: number } => r.current !== null).map((r) => ({ flatId: r.flatId, current: r.current }))
    const result = await apply(entries)
    setPending(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setLivingFlashClient('notice', t('appliedFromPhoto', { n: entries.length }))
    router.push('/living/water')
  }

  if (step === 'upload') {
    return (
      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <h2 className={homeStyles.sectionTitle}>{t('uploadTitle')}</h2>
        <p className={theme.muted} style={{ marginBottom: '1rem' }}>
          {t('uploadIntro')}
        </p>
        {error && <div className={theme.alert}>{error}</div>}
        <form onSubmit={extract}>
          <div className={theme.field}>
            <input type="file" aria-label={t('photoFile')} accept="image/jpeg,image/png,image/gif,image/webp" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the file just chosen (a blob: URL); next/image cannot optimise it and must not send it anywhere */}
          {previewUrl && <img src={previewUrl} alt={t('sheetPreview')} className={styles.preview} />}
          <button type="submit" className={theme.button} disabled={!file || pending}>
            {pending ? t('readingPhoto') : t('extract')}
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
      <h2 className={homeStyles.sectionTitle}>{t('reviewTitle')}</h2>
      <p className={theme.muted} style={{ marginBottom: '1rem' }}>
        {t('reviewIntroBefore')} <span className={theme.pillFlag}>{t('lowConfidence')}</span> {t('reviewIntroAfter')}
      </p>
      <p className={styles.aiLabel}>{t('aiLabel')}</p>
      {error && <div className={theme.alert}>{error}</div>}
      <div className={styles.reviewLayout}>
        {previewUrl && (
          <div className={styles.photoPane}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the file just chosen (a blob: URL); next/image cannot optimise it and must not send it anywhere */}
            <img src={previewUrl} alt={t('sheet')} className={styles.photo} />
          </div>
        )}
        <div className={theme.tableScroll}>
          <table className={theme.table}>
            <thead>
              <tr>
                <th>{t('flat')}</th>
                <th className={theme.num}>{t('previous')}</th>
                <th className={theme.num}>{t('current')}</th>
                <th className={theme.num}>{t('consumption')}</th>
                <th>{t('status')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const consumption = row.current !== null && row.previous !== null ? row.current - row.previous : null
                return (
                  <tr key={row.flatId}>
                    <td>{row.flatNo}</td>
                    <td className={theme.num}>{row.previous ?? '—'}</td>
                    <td>
                      <input
                        aria-label={t('fieldForFlat', { field: t('current'), flat: row.flatNo })}
                        className={theme.input}
                        type="number"
                        step="0.01"
                        value={row.current ?? ''}
                        onChange={(e) => setCurrent(row.flatId, e.target.value)}
                      />
                    </td>
                    <td className={theme.num}>{consumption !== null ? consumption.toLocaleString('en-IN') : '—'}</td>
                    <td>
                      {row.confidence === 'low' && <span className={theme.pillFlag}>{t('lowConfidence')}</span>}
                      {row.confidence === 'not-found' && <span className={theme.pillBrass}>{t('notOnSheet')}</span>}
                      {row.confidence === 'high' && <span className={theme.pillOk}>{t('matched')}</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {unmatched.length > 0 && (
        <p className={theme.muted} style={{ marginTop: '0.75rem' }}>
          {t('unmatchedNote', { list: unmatched.map((u) => `"${u.flat_no}"`).join(', ') })}
        </p>
      )}

      <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
        <button type="button" className={theme.button} onClick={confirm} disabled={pending}>
          {pending ? t('saving') : t('confirmSave')}
        </button>
        <button type="button" className={theme.buttonGhost} onClick={() => setStep('upload')} disabled={pending}>
          {t('startOver')}
        </button>
      </div>
    </div>
  )
}

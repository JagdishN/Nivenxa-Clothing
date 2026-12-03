'use client'
// Progress on the Openings list. It lives in the browser, so nothing is rendered until it has been read.
import { useSyncExternalStore } from 'react'
import { isFinished } from '@/lib/chess/lessonCompletion'
import { parseProgress, readRaw, subscribeProgress } from '@/lib/chess/openingProgress'
import bar from '../basics/BasicsList.module.scss'
import styles from './OpeningsList.module.scss'

function useProgress() {
  const raw = useSyncExternalStore(subscribeProgress, readRaw, () => null)
  return raw === null ? null : parseProgress(raw)
}

export function OpeningsProgressBar({ slugs }: { slugs: string[] }) {
  const progress = useProgress()
  if (!progress) return null
  const completed = slugs.filter((slug) => isFinished(progress[slug]?.status)).length
  const percent = Math.round((completed / slugs.length) * 100)
  return (
    <div className={bar.progressBlock}>
      <p className={bar.progressLabel}>
        <span>
          {completed} of {slugs.length} completed
        </span>
        <span className={bar.progressPercent}>{percent}%</span>
      </p>
      <div className={bar.progressTrack}>
        <div className={bar.progressFill} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}

/** Different words and marks for each result; "completed" alone never claims the learner did it unaided. */
export function OpeningBadge({ slug }: { slug: string }) {
  const status = useProgress()?.[slug]?.status
  if (status === 'independent') return <span className={styles.badgeIndependent}>✓ On your own</span>
  if (status === 'with_help') return <span className={styles.badgeHelp}>◐ With help</span>
  if (status === 'completed') return <span className={styles.badgeDone}>Completed</span>
  if (status === 'in_progress') return <span className={styles.badgeDone}>In progress</span>
  return null
}

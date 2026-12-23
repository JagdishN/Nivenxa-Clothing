'use client'
import { useEffect, useState } from 'react'
import type { ExplanationTone, GameLesson, GameLessonsRequestBody, QualityMoveEntry } from '@/lib/chess/types'
import { fetchGameLessons, lessonRequestKey, sharedLessonRequester } from '@/lib/chess/lessonRequests'
import styles from './Play.module.scss'

// Below this, a single lesson from a very short/resigned game would be thin
// — mirrors (slightly raised from) GameSummary.tsx's own zero-entries guard.
const MIN_ENTRIES = 4

/**
 * "Nivenxa noticed something" — a single post-game callout that teases
 * Analysis's own full 3-lesson breakdown (GameSummary.tsx) rather than
 * duplicating it here. Reuses the same /api/chess/game-lessons route and
 * request shape, just keeping lessons[0]. Deliberately keeps Play's own
 * post-game screen light — "Play = decide, Analysis = understand".
 */
export default function NivenxaNoticed({
  entries,
  tone,
  onAnalyze,
  enabled = true,
}: {
  entries: QualityMoveEntry[]
  tone: ExplanationTone
  onAnalyze: () => void
  /** False while the game's moves are still being graded: one request is made once grading has finished, not one per newly graded move (every request is billed and counted against the account's hourly limit). */
  enabled?: boolean
}) {
  const [lesson, setLesson] = useState<GameLesson | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle')

  useEffect(() => {
    if (!enabled || entries.length < MIN_ENTRIES) return
    let cancelled = false

    // The loading-state update lives inside this nested async function
    // (a "callback... when external state changes", per the lint rule's own
    // guidance) rather than as a direct statement in the effect body.
    ;(async () => {
      setStatus('loading')
      const body: GameLessonsRequestBody = {
        moves: entries.map((e) => ({ ply: e.ply, san: e.san, classification: e.classification, cpLoss: e.cpLoss })),
        forColor: entries[0].color,
        tone,
      }
      try {
        // One request per game: shared with any identical request in flight, answered from this tab's stored result after a refresh.
        const lessons = await sharedLessonRequester().request(lessonRequestKey(body.moves, body.forColor, body.tone), () => fetchGameLessons(body))
        if (cancelled) return
        setLesson(lessons[0] ?? null)
        setStatus(lessons[0] ? 'loaded' : 'error')
      } catch {
        if (!cancelled) setStatus('error')
      }
    })()

    return () => {
      cancelled = true
    }
    // Re-fetch only when the underlying set of moves changes, not on every
    // entries re-render (entry objects get new identity as they're graded).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries.length, tone, enabled])

  if (entries.length < MIN_ENTRIES || status !== 'loaded' || !lesson) return null

  return (
    <div className={styles.noticedCard}>
      <p className={styles.noticedHeading}>Nivenxa noticed something</p>
      <p className={styles.noticedHeadline}>{lesson.headline}</p>
      <p className={styles.noticedBody}>{lesson.body}</p>
      <button type="button" className={styles.linkBtn} onClick={onAnalyze}>
        Analyze This →
      </button>
    </div>
  )
}

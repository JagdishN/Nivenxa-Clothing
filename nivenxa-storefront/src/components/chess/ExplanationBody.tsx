import type { MoveAnalysisEntry } from '@/lib/chess/types'
import { cleanInsightText as clean } from '@/lib/chess/insightFeed'
import styles from './ExplanationBody.module.scss'

/**
 * Renders a StructuredExplanation-shaped MoveAnalysisEntry: headline, body
 * paragraph, then either bullets (why a solid move works) or a suggestion
 * (what to consider instead of a weak one), an optional watch-out line, and
 * an optional standing "Remember" tip. At 'plain' depth (no headline — e.g.
 * Master, or Expert live) there's no headline, just the original paragraph.
 *
 * Shared by Play's live/review feed and the Analysis Player's explanation
 * panel — extracted from play/page.tsx so both render identically.
 */
// Shown under every rendered explanation, regardless of shape — this
// component is the single place both AI-explanation endpoints
// (explain-move, explain-engine-purpose) ultimately render through, so one
// label here covers both.
function AiLabel({ source }: { source?: MoveAnalysisEntry['explanationSource'] }) {
  if (source === 'evidence') return <p className={styles.aiLabel}>Engine analysis · the engine&apos;s own look at this move</p>
  if (source === 'facts') return <p className={styles.aiLabel}>Engine description · a plain statement of the move, no AI</p>
  return <p className={styles.aiLabel}>AI-generated · checked against the board, but may occasionally be wrong</p>
}

export default function ExplanationBody({ entry }: { entry: MoveAnalysisEntry }) {
  if (!entry.headline) {
    return entry.explanation ? (
      <>
        <p className={styles.calloutText}>{clean(entry.explanation)}</p>
        <AiLabel source={entry.explanationSource} />
      </>
    ) : null
  }

  return (
    <>
      <p className={styles.calloutHeadline}>{clean(entry.headline)}</p>
      {entry.explanation && <p className={styles.calloutText}>{clean(entry.explanation)}</p>}
      {entry.bullets && entry.bullets.length > 0 && (
        <div className={styles.calloutSection}>
          <span className={styles.calloutSectionLabel}>{entry.kind === 'quality' ? 'Why it works' : 'Why it helps'}</span>
          <ul className={styles.calloutBullets}>
            {entry.bullets.map((b, i) => (
              <li key={i}>{clean(b)}</li>
            ))}
          </ul>
        </div>
      )}
      {entry.suggestion && (
        <div className={styles.calloutSection}>
          <span className={styles.calloutSectionLabel}>Better idea</span>
          <p className={styles.calloutText}>{clean(entry.suggestion)}</p>
        </div>
      )}
      {entry.notice && (
        <p className={styles.calloutWatch}>
          <strong>Watch:</strong> {clean(entry.notice)}
        </p>
      )}
      {entry.remember && (
        <div className={styles.calloutSection}>
          <span className={styles.calloutSectionLabel}>Remember</span>
          <p className={styles.calloutText}>{clean(entry.remember)}</p>
        </div>
      )}
      <AiLabel source={entry.explanationSource} />
    </>
  )
}

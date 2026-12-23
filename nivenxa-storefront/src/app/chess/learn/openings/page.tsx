import Link from 'next/link'
import { OPENING_CATEGORIES, OPENINGS, DIFFICULTY_LABEL, DIFFICULTY_EMOJI } from '@/lib/chess/openings/data'
import styles from './OpeningsList.module.scss'
import { OpeningBadge, OpeningsProgressBar } from './OpeningsProgress'
import { PRINCIPLES_LESSON } from '@/lib/chess/openings/principles'
import { seoMetadata } from '@/lib/seo'

// One icon per category (not per opening) — visual polish to match Chess
// Basics' card icons without a new per-opening data field. Reused by every
// opening within that category.
const CATEGORY_ICON: Record<string, string> = {
  'e4-e5': '⚔️',
  'e4-other': '🛡️',
  d4: '♛',
  c4: '🧭',
}

// One running number across the whole page (01, 02, 03…), matching Chess
// Basics — built once, at module load, as a plain lookup rather than a
// mutable counter incremented during render (which this project's
// react-hooks/immutability lint rule rejects, even for a mutation local to
// one render pass).
const CARD_NUMBER: Record<string, number> = (() => {
  const map: Record<string, number> = {}
  let n = 0
  for (const category of OPENING_CATEGORIES) {
    for (const slug of category.openingSlugs) {
      n += 1
      map[slug] = n
    }
  }
  return map
})()

const PROGRESS_SLUGS = [PRINCIPLES_LESSON.slug, ...OPENINGS.map((o) => o.slug)]

export const metadata = seoMetadata({
  title: 'Chess Openings — Simple Ways to Start a Game | NIVENXA Chess',
  description:
    "Learn simple ways to start a chess game, from the Italian Game to the Queen's Gambit. Watch the moves, then try the opening yourself.",
  path: '/chess/learn/openings',
})

export default function ChessLearnOpeningsPage() {
  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <Link href="/chess/learn" className={styles.breadcrumb}>
          ← Back to Learn
        </Link>
        <h1 className={styles.heading}>Openings</h1>
        <p className={styles.subtext}>Learn how to start a chess game and why your first moves matter.</p>
        <OpeningsProgressBar slugs={PROGRESS_SLUGS} />
      </section>

      {/* One recommendation, not a two-tier chain of links on top of the
          catalogue below — every opening already has its own card, so a
          second navigation system on top of the grid was more to parse
          than a beginner needs. */}
      <div className={styles.recommendStrip}>
        <p className={styles.recommendHeading}>
          New to openings?{' '}
          <Link href={PRINCIPLES_LESSON.path} className={styles.recommendChainLink}>
            Start with the 5 opening principles
          </Link>
        </p>
      </div>

      {/* Moved out of the hero (was the 4th stacked layer before the cards) —
          sits right above the groups instead, close to the per-card
          difficulty badges it's actually explaining. */}
      <p className={styles.difficultyKey}>
        Difficulty: {DIFFICULTY_EMOJI.start} {DIFFICULTY_LABEL.start} · {DIFFICULTY_EMOJI.next} {DIFFICULTY_LABEL.next} ·{' '}
        {DIFFICULTY_EMOJI.later} {DIFFICULTY_LABEL.later}
      </p>

      <div className={styles.startGroup}>
        <p className={styles.groupHeading}>Start here</p>
        <div className={styles.grid}>
          <Link href={PRINCIPLES_LESSON.path} className={`${styles.card} ${styles.cardRecommended}`}>
            <span className={styles.cardTop}>
              <span className={styles.cardIcon} aria-hidden="true">
                🧩
              </span>
              <OpeningBadge slug={PRINCIPLES_LESSON.slug} />
            </span>
            <h2 className={styles.cardTitle}>{PRINCIPLES_LESSON.title}</h2>
            <p className={styles.cardDesc}>{PRINCIPLES_LESSON.subtitle}</p>
            <span className={styles.cardFooter}>
              <span className={styles.cardDifficulty}>
                {DIFFICULTY_EMOJI.start} {DIFFICULTY_LABEL.start}
              </span>
              <span className={styles.cardDifficulty}>~{PRINCIPLES_LESSON.estimatedMinutes} min</span>
              <span className={styles.cardCta}>Learn →</span>
            </span>
          </Link>
        </div>
      </div>

      {OPENING_CATEGORIES.map((category) => (
        <div key={category.slug} className={styles.group}>
          <p className={styles.groupHeading}>{category.title}</p>
          <p className={styles.groupIntro}>{category.intro}</p>
          <p className={styles.groupNotation}>{category.notation}</p>
          <div className={styles.grid}>
            {category.openingSlugs.map((slug) => {
              const opening = OPENINGS.find((o) => o.slug === slug)
              if (!opening) return null
              return (
                <Link
                  key={slug}
                  href={`/chess/learn/openings/${slug}`}
                  className={`${styles.card} ${opening.difficulty === 'start' ? styles.cardRecommended : ''}`}
                >
                  <span className={styles.cardTop}>
                    <span className={styles.cardIcon} aria-hidden="true">
                      {CATEGORY_ICON[category.slug] ?? '♟️'}
                    </span>
                    <OpeningBadge slug={slug} />
                    <span className={styles.cardNumber}>{String(CARD_NUMBER[slug]).padStart(2, '0')}</span>
                  </span>
                  <h2 className={styles.cardTitle}>{opening.name}</h2>
                  <p className={styles.cardDesc}>{opening.summary}</p>
                  <span className={styles.cardFooter}>
                    <span
                      className={`${styles.cardSide} ${opening.playedBy === 'white' ? styles.cardSideWhite : styles.cardSideBlack}`}
                    >
                      <span className={styles.cardSideIcon} aria-hidden="true">
                        {opening.playedBy === 'white' ? '♔' : '♚'}
                      </span>
                      {opening.playedBy === 'white' ? 'For White' : 'For Black'}
                    </span>
                    <span className={styles.cardDifficulty}>
                      {DIFFICULTY_EMOJI[opening.difficulty]} {DIFFICULTY_LABEL[opening.difficulty]}
                    </span>
                    <span className={styles.cardCta}>Learn →</span>
                  </span>
                </Link>
              )
            })}
          </div>
        </div>
      ))}
    </main>
  )
}

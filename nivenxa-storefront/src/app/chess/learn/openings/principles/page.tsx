import Link from 'next/link'
import { PRINCIPLES_LESSON as LESSON } from '@/lib/chess/openings/principles'
import { seoMetadata } from '@/lib/seo'
import PrinciplesLesson from './PrinciplesLesson'
import styles from './PrinciplesLesson.module.scss'

export const metadata = seoMetadata({
  title: '5 Chess Opening Principles for Beginners | NIVENXA Chess',
  description: 'Learn five simple ideas for starting a chess game, practise each one on the board, then check yourself on new positions.',
  path: LESSON.path,
})

export default function OpeningPrinciplesPage() {
  return (
    <main className={styles.page}>
      <section className={styles.hero}>
        <nav className={styles.breadcrumb} aria-label="Breadcrumb">
          <Link href="/chess/learn">Learn</Link>
          <span aria-hidden="true">→</span>
          <Link href="/chess/learn/openings">Openings</Link>
        </nav>
        <h1 className={styles.heading}>{LESSON.title}</h1>
        <p className={styles.subtext}>
          {LESSON.subtitle} · ~{LESSON.estimatedMinutes} min
        </p>
      </section>

      <PrinciplesLesson />
    </main>
  )
}

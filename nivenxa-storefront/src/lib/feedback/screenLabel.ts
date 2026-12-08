import type { FeedbackApp } from './types'

const SEPARATOR = ' → ' // "→"

function titleCase(segment: string): string {
  return segment
    .split('-')
    .map((word) => (word.length ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ')
}

/**
 * Turns a raw pathname into a human-readable "Learn -> Openings -> Italian
 * Game"-style label — no per-page opt-in required, so every screen in both
 * apps gets automatic context today. A future pass can let a specific page
 * override this with something richer (exact move, game id) without
 * changing this fallback's contract.
 */
/**
 * Optional per-application resolver for a dynamic [slug] segment (an opening, a lesson, a tactic): returns the real content name or null. The shared feedback
 * module knows nothing about any application's content; Chess supplies its own resolver (lib/chess/feedbackScreenLabels.ts). Without one, the slug is prettified.
 */
export type SlugResolver = (parent: string, slug: string) => string | null

export function deriveScreenLabel(app: FeedbackApp, pathname: string, resolveSlug?: SlugResolver): { label: string; route: string } {
  const route = pathname || '/'
  const segments = route.split('/').filter(Boolean)

  // Drop the leading app segment ('chess' / 'living') and any Next.js route
  // group segments (e.g. '(dashboard)') — neither carries reader-facing meaning.
  const meaningful = segments.filter((s) => s !== app && !(s.startsWith('(') && s.endsWith(')')))

  if (meaningful.length === 0) {
    return { label: app === 'chess' ? 'Chess Home' : 'Living Home', route }
  }

  const parts: string[] = []
  for (let i = 0; i < meaningful.length; i++) {
    const segment = meaningful[i]
    const parent = meaningful[i - 1]
    const looksLikeSlug = /-/.test(segment) || (parent && ['openings', 'basics', 'tactics'].includes(parent))
    if (resolveSlug && parent && looksLikeSlug) {
      parts.push(resolveSlug(parent, segment) ?? titleCase(segment))
    } else {
      parts.push(titleCase(segment))
    }
  }

  return { label: parts.join(SEPARATOR), route }
}

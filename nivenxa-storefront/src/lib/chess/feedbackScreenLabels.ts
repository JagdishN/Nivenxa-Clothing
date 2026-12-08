import { getOpening } from '@/lib/chess/openings/data'
import { getBasicsLesson } from '@/lib/chess/basics/data'
import { getTactic } from '@/lib/chess/tactics/data'

// Chess's resolver for the shared feedback module's screen labels (see lib/feedback/screenLabel.ts): turns a dynamic [slug] segment into the real
// content name. Kept in Chess so the shared feedback code, which Living also loads, carries no Chess content.
export function resolveChessSlug(parent: string, slug: string): string | null {
  if (parent === 'openings') return getOpening(slug)?.name ?? null
  if (parent === 'basics') return getBasicsLesson(slug)?.name ?? null
  if (parent === 'tactics') return getTactic(slug)?.name ?? null
  return null
}

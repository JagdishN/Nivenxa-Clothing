import { getThemeSummaries } from '@/lib/chess/puzzles'
import { BASICS } from '@/lib/chess/basics/data'
import { TACTICS } from '@/lib/chess/tactics/data'
import { ENDGAMES } from '@/lib/chess/endgames/data'
import { OPENINGS } from '@/lib/chess/openings/data'
import { RULES } from '@/lib/chess/rules/data'

/**
 * The dynamic Chess URLs for the sitemap: puzzle themes that currently have at least one puzzle (from live data, not the full curated list, so an emptied
 * theme drops out on its own) plus every learn lesson. A failed puzzle load drops the puzzle URLs from this run rather than failing the whole sitemap.
 */
export async function chessDynamicSitemapPaths(): Promise<string[]> {
  const themeSummaries = await getThemeSummaries().catch(() => [])
  return [
    ...themeSummaries.map((t) => `/chess/puzzles/${t.theme}`),
    ...BASICS.map((l) => `/chess/learn/basics/${l.slug}`),
    ...TACTICS.map((l) => `/chess/learn/tactics/${l.slug}`),
    ...ENDGAMES.map((l) => `/chess/learn/endgames/${l.slug}`),
    ...OPENINGS.map((l) => `/chess/learn/openings/${l.slug}`),
    ...RULES.map((l) => `/chess/learn/rules/${l.slug}`),
  ]
}

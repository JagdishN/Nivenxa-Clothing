import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/seo'
import { chessDynamicSitemapPaths } from '@/lib/chess/sitemapPaths'

// The home page is the bare origin, matching its canonical link exactly.
function url(path: string): string {
  return path === '/' ? `${SITE_URL}/` : `${SITE_URL}${path}`
}

// Every real, publicly indexable route that returns 200 and declares ITSELF as its canonical. Deliberately left out:
//  - /ventures: a "Coming Soon" placeholder (noindex), nothing to rank;
//  - /studio/<locale> for every locale but English: the Studio holding page is identical in all 16 languages, so each
//    canonicalises to /studio/en (see studio/[locale]/page.tsx) and only that URL is listed;
//  - tournament result and feedback pages (noindex: they name participants), /admin, auth pages, session-only tool
//    pages under /chess/analysis and /chess/activity, and every /living dashboard route (all behind a login).
// No lastmod / changefreq / priority: none of them has a reliable source, and inventing one is worse than omitting it.
const STATIC_ROUTES = [
  '/',
  '/technologies',
  '/living',
  '/chess',
  '/chess/play',
  '/chess/learn',
  '/chess/learn/basics',
  '/chess/learn/tactics',
  '/chess/learn/endgames',
  '/chess/learn/openings',
  '/chess/learn/openings/principles',
  '/chess/learn/rules',
  // Real standalone content (a chess-history timeline).
  '/chess/learn-more',
  '/chess/analysis',
  '/chess/puzzles',
  '/chess/tournaments',
  '/chess/tournaments/archive',
  '/chess/tournaments/gallery',
  '/studio/en',
  // Public notices and contact details.
  '/contact',
  '/privacy',
  '/terms',
  '/chess/privacy',
  '/chess/terms',
  '/living/privacy',
  '/living/terms',
] as const

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = STATIC_ROUTES.map((path) => ({ url: url(path) }))

  // Each application contributes its own dynamic paths; this file no longer knows any application's content.
  for (const path of await chessDynamicSitemapPaths()) entries.push({ url: url(path) })

  return entries
}

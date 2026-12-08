import type { NextConfig } from 'next'
import path from 'node:path'
import createNextIntlPlugin from 'next-intl/plugin'
import { STUDIO_REDIRECTS } from './src/lib/studioRedirects'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

const nextConfig: NextConfig = {
  // Exposes package.json's own "version" to the client — first real consumer
  // is the Feedback widget's "App version" field (src/components/feedback).
  env: {
    NEXT_PUBLIC_APP_VERSION: process.env.npm_package_version,
  },
  // The dev-only floating "N" build-activity indicator sits bottom-left by
  // default, exactly where lesson panels (Chess Learn) place their own
  // Next/step controls — it has no equivalent in production, so disabling it
  // costs nothing there and removes a real overlap in dev.
  devIndicators: false,
  // Lets a second, isolated dev server (synthetic UI testing) use its own build folder so it never shares state with, or disturbs, another dev server. Unset = the normal .next.
  distDir: process.env.NIVENXA_DIST_DIR || '.next',
  async redirects() {
    // /studio has no page of its own (404); the real entry point is /studio/en. One permanent hop, no chain.
    return [
      { source: '/studio', destination: '/studio/en', permanent: true },
      ...STUDIO_REDIRECTS,
      // Short, shareable links for NIVENXA's 2nd Chess Tournament (temporary redirects: the target may change later).
      {
        source: '/chess/2/gallery',
        destination: '/chess/tournaments/gallery?from=80a9c1e5-ef75-438f-b822-c951a1b501c6#event-2026-11-15',
        permanent: false,
      },
      {
        source: '/chess/2/feedback',
        destination: '/chess/tournaments/80a9c1e5-ef75-438f-b822-c951a1b501c6/feedback',
        permanent: false,
      },
    ]
  },
  turbopack: {
    // Shared platform packages live in ../packages (see tsconfig.json paths). They are plain TypeScript with no dependencies, so the bundler may read them directly.
    root: path.join(__dirname, '..'),
    resolveAlias: {
      'next-intl/config': './src/i18n/request.ts',
    },
  },
  experimental: {
    serverActions: {
      // Next's own default is 1MB — silently rejected (HTTP 413) before the
      // Server Action even runs, which surfaces to the browser as a bare
      // "Failed to fetch" with no useful message. Living's Documents page
      // (and any other Server-Action-based file upload) needs real headroom
      // for a photographed/scanned receipt or invoice, which routinely runs
      // several MB. This is a global Next.js limit — it does not affect the
      // API-Route-based uploads (feedback screenshots, water readings, chess
      // scoresheets), which parse their own FormData and aren't subject to
      // Server Actions' body parser at all.
      bodySizeLimit: '15mb',
    },
  },
}

export default withNextIntl(nextConfig)

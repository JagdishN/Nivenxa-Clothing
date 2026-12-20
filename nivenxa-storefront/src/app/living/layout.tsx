import { IBM_Plex_Mono, IBM_Plex_Sans, Source_Serif_4 } from 'next/font/google'
import { readLivingFlash } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import ReadyGuard from './_ui/ReadyGuard'
import DrawAnswers from './_ui/DrawAnswers'
import DocumentLang from './_ui/DocumentLang'
import { LangProvider } from './_ui/LangContext'
import { seoMetadata } from '@/lib/seo'
import Toast from './Toast'
import { translator } from './_ui/i18n'
import { COMM } from './_ui/text/community'
import theme from './LivingTheme.module.scss'
import { LIVING_VARS } from './_ui/tokens'
import './print.css'

const sourceSerif = Source_Serif_4({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-living-serif', display: 'swap' })
const plexSans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-living-sans', display: 'swap' })
const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-living-mono', display: 'swap' })

// Every page under /living reads the caller's session (cookies()) at some
// point — landing/login/signup to redirect an already-signed-in visitor,
// everything under app/ to enforce membership. None of it can be
// statically prerendered; set once here so every nested route inherits it,
// same reasoning as the chess puzzle pages' own `force-dynamic`.
export const dynamic = 'force-dynamic'

// Subtree-wide FALLBACK title/description only. It carries no canonical: a canonical shared by every page under /living
// would point the login, signup and dashboard pages at the landing page. The landing page (living/page.tsx) sets the
// canonical for /living itself.
export const metadata = seoMetadata({
  title: 'NIVENXA Living — Built for Standalone Apartments',
  description:
    'Maintenance, water billing, and collections for standalone apartment buildings — without hiring a society management company.',
})

export default async function LivingLayout({ children }: { children: React.ReactNode }) {
  const flash = await readLivingFlash()
  const lang = await getLang()
  return (
    // lang= declares the reader's language for everything Living renders, from the first byte; DocumentLang also sets <html lang> (PG-D5).
    <div lang={lang} className={`${theme.theme} ${sourceSerif.variable} ${plexSans.variable} ${plexMono.variable}`} style={LIVING_VARS}>
      <DocumentLang lang={lang} />
      {/* Google Material Icons ligature font — see MaterialIcon.tsx. React/Next.js hoist a <link> rendered anywhere in the tree into <head>. */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/icon?family=Material+Icons" />
      <Toast initial={flash} dismissLabel={translator(COMM, lang)('dismissNotification')} />
      {/* The reader's language for client components that sit outside the dashboard layout, such as error.tsx */}
      <LangProvider lang={lang}><ReadyGuard /><DrawAnswers />{children}</LangProvider>
    </div>
  )
}

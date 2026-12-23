import Link from 'next/link'
import { PARENT_META_DESCRIPTION, PARENT_META_TITLE, parentStructuredData, seoMetadata } from '@/lib/seo'
import SiteFooter from '@/components/global/SiteFooter'
import styles from './page.module.scss'

// The home page shows three things: NIVENXA Chess, NIVENXA Living and NIVENXA Technologies, each app with its availability (Living stays "In development" until it is released). NIVENXA Studio is not
// promoted here; its routes and assets under /studio stay exactly as they are.
const PARENT_FOOTER_COLUMNS = [
  {
    title: 'Brands',
    links: [
      { label: 'NIVENXA Technologies', href: '/technologies' },
    ],
  },
  {
    title: 'Apps',
    links: [
      { label: 'NIVENXA Chess', href: '/chess' },
      { label: 'NIVENXA Living', href: '/living' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Privacy Notice', href: '/privacy' },
      { label: 'Website Terms', href: '/terms' },
      { label: 'Contact', href: '/contact' },
    ],
  },
]

export const metadata = seoMetadata({
  title: PARENT_META_TITLE,
  description: PARENT_META_DESCRIPTION,
  path: '/',
})

export default function RootPage() {
  return (
    <>
    {/* One Organization + one WebSite, only here at the root (see parentStructuredData). */}
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(parentStructuredData()) }} />
    <div style={{
      background: 'var(--nivenxa-bg-primary, #F2EDE6)',
      color: 'var(--nivenxa-text-primary, #1A1A1A)',
      minHeight: '100vh',
      fontFamily: 'var(--font-inter, system-ui, sans-serif)',
    }}>

      {/* Hero — wordmark only, no navigation */}
      <section style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '50vh',
        padding: 'clamp(50px, 9.5vw, 112px) 40px clamp(38px, 6.5vw, 77px)',
        textAlign: 'center',
        borderBottom: '1px solid rgba(26,26,26,0.08)',
      }}>
        <h1 style={{
          fontFamily: 'var(--font-playfair, Georgia, serif)',
          fontSize: 'clamp(36px, 7vw, 80px)',
          fontWeight: 400,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          margin: '0 0 28px',
          lineHeight: 1,
        }}>
          NIVENXA
        </h1>
        <p style={{
          fontSize: 'clamp(14px, 1.8vw, 17px)',
          fontWeight: 400,
          color: 'rgba(26,26,26,0.72)',
          letterSpacing: '0.01em',
          lineHeight: 1.5,
          margin: 0,
        }}>
          Independent ventures. Built with intention.
        </p>
      </section>

      {/* About */}
      <section style={{
        padding: 'clamp(38px, 5.5vw, 64px) 40px',
        maxWidth: '680px',
        margin: '0 auto',
        borderBottom: '1px solid rgba(26,26,26,0.08)',
      }}>
        <p style={{
          fontSize: '16px',
          lineHeight: 1.80,
          color: 'rgba(26,26,26,0.70)',
          margin: 0,
        }}>
          NIVENXA is built around a simple idea — that the things we make
          and use should be considered carefully. NIVENXA Chess and
          NIVENXA Living are our apps; NIVENXA Technologies builds software
          for businesses.
        </p>
      </section>

      {/* What we make: two apps and one brand, the same card for each */}
      <section style={{
        padding: 'clamp(38px, 5.5vw, 64px) 40px',
        maxWidth: '980px',
        margin: '0 auto',
      }}>
        <p style={{
          fontSize: '11px',
          fontWeight: 600,
          letterSpacing: '0.15em',
          textTransform: 'uppercase',
          color: 'rgba(26,26,26,0.66)',
          margin: '0 0 24px',
          textAlign: 'center',
        }}>
          What we make
        </p>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: '24px',
        }}>
          {[
            {
              name: 'NIVENXA Chess',
              kind: 'App',
              status: 'Available',
              text: 'Play, learn and practise chess with plain-language coaching, curated puzzles and tournaments.',
              href: '/chess',
              cta: 'Open NIVENXA Chess',
            },
            {
              name: 'NIVENXA Living',
              kind: 'App',
              status: 'In development',
              text: 'Maintenance, water billing and collections for standalone apartment buildings.',
              href: '/living',
              cta: 'See NIVENXA Living',
            },
            {
              name: 'NIVENXA Technologies',
              kind: 'Brand',
              status: '',
              text: 'Business software, AI-enabled systems and digital products.',
              href: '/technologies',
              cta: 'Explore Technologies',
            },
          ].map((item) => (
            <div key={item.name} className={styles.card} style={{
              background: '#FFFFFF',
              border: '1px solid #E5DDD5',
              padding: '36px',
              display: 'flex',
              flexDirection: 'column',
            }}>
              <p style={{
                fontSize: '10px',
                fontWeight: 700,
                letterSpacing: '0.18em',
                textTransform: 'uppercase',
                color: 'rgba(26,26,26,0.62)',
                margin: '0 0 6px',
              }}>
                {item.kind}{item.status ? <> · <span style={{ color: item.status === 'Available' ? '#1F6B3A' : '#8A5A12' }}>{item.status}</span></> : null}
              </p>
              <h2 style={{
                fontFamily: 'var(--font-playfair, Georgia, serif)',
                fontSize: '20px',
                fontWeight: 400,
                margin: '0 0 16px',
              }}>
                {item.name}
              </h2>
              <p style={{
                fontSize: '15px',
                lineHeight: 1.70,
                color: 'rgba(26,26,26,0.70)',
                margin: '0 0 32px',
                flex: 1,
              }}>
                {item.text}
              </p>
              <Link
                href={item.href}
                style={{
                  display: 'inline-block',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: 'var(--nivenxa-cta-forest, #1C2E1E)',
                  textDecoration: 'none',
                  letterSpacing: '0.02em',
                }}
              >
                {item.cta} <span className={styles.cardCtaArrow}>→</span>
              </Link>
            </div>
          ))}
        </div>
      </section>

    </div>
    <SiteFooter columns={PARENT_FOOTER_COLUMNS} hideProductColumn />
    </>
  )
}

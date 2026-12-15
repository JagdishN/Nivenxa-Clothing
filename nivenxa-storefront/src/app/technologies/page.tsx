import Link from 'next/link'
import { seoMetadata } from '@/lib/seo'
import { LEGAL_ENTITY, legalEntityWhatsAppLink } from '@/lib/legalEntity'
import AppFooter from '@/components/global/AppFooter/AppFooter'
import s from './page.module.scss'

// NIVENXA Technologies, still one page (Redesign proposal, section 17): what we build, current work, our own products, contact.
// Only statements we can stand behind: no client names, industries, outcome or speed claims. The invoice-reading work is described, never linked:
// the extraction application itself is a separate workstream and is not touched here.
export const metadata = seoMetadata({
  title: 'NIVENXA Technologies — Business software and AI-enabled systems',
  description: 'We design and build business software, AI-enabled systems and digital products, and we make our own apps, NIVENXA Chess and NIVENXA Living.',
  path: '/technologies',
})

const PHONE_WA = legalEntityWhatsAppLink("Hi NIVENXA, I'd like to talk about a project.")

const WHAT_WE_BUILD = [
  { title: 'Business software', text: 'Web applications for the everyday work of a business: records, approvals, billing and reports.' },
  { title: 'AI-enabled systems', text: 'Software that reads documents and structures what it finds, with a person reviewing the result before it is used.' },
  { title: 'Mobile applications', text: 'Apps for iOS and Android that work alongside a web system.' },
  { title: 'Integrations', text: 'Connecting payment gateways, third-party services and existing systems.' },
  { title: 'Automation and dashboards', text: 'Internal tools that take repetitive steps off people’s hands and show the figures that matter.' },
  { title: 'Cloud and delivery', text: 'Hosting, automated builds and careful releases.' },
]

const INVOICE_STEPS = [
  { title: 'Receive', text: 'Invoices arrive as files or photos.' },
  { title: 'Read', text: 'The text and figures on each invoice are read.' },
  { title: 'Structure', text: 'The details on each invoice are put into fields.' },
  { title: 'Review', text: 'A person checks and corrects the result.' },
  { title: 'Deliver', text: 'The checked data is delivered as CSV or into a database.' },
]

const PRODUCTS = [
  { title: 'NIVENXA Chess', text: 'Play, learn and practise chess with plain-language coaching, puzzles and tournaments.', href: '/chess', link: 'Open NIVENXA Chess', live: true },
  { title: 'NIVENXA Living', text: 'Maintenance, water billing, expenses and collections for standalone apartment buildings.', href: '/living', link: 'See NIVENXA Living', live: false },
]

export default function TechnologiesPage() {
  return (
    <>
      <div className={s.page}>
        <header className={s.header}>
          <Link href="/" className={s.home}>NIVENXA</Link>
          <nav aria-label="On this page" className={s.jump}>
            <a href="#build">What we build</a><a href="#work">Current work</a><a href="#products">Our products</a><a href="#contact">Contact</a>
          </nav>
        </header>
        <main>
          <section className={s.section} aria-labelledby="tech-title">
            <p className={s.eyebrow}>NIVENXA Technologies</p>
            <h1 id="tech-title" className={s.h1}>Business software and AI-enabled systems, built carefully.</h1>
            <p className={s.lead}>We design and build software for businesses, and we make our own apps. Tell us what you need and we will tell you plainly what we can do.</p>
            <div className={s.actions}><a href="#contact" className={s.btn}>Start a conversation</a><a href="#work" className={s.btnQuiet}>See current work</a></div>
          </section>
          <section id="build" className={s.section} aria-labelledby="build-title">
            <p className={s.eyebrow}>What we build</p>
            <h2 id="build-title" className={s.h2}>What we can build for you</h2>
            <div className={s.grid}>{WHAT_WE_BUILD.map((x) => <div key={x.title} className={s.card}><h3>{x.title}</h3><p>{x.text}</p></div>)}</div>
          </section>
          <section id="work" className={s.section} aria-labelledby="work-title">
            <p className={s.eyebrow}>Current work</p>
            <h2 id="work-title" className={s.h2}>Reading pharmaceutical invoices</h2>
            <span className={s.badgeDev}>In development</span>
            <p className={s.lead}>A system that turns pharmaceutical purchase invoices into checked, structured data.</p>
            <ol className={s.steps}>{INVOICE_STEPS.map((x) => <li key={x.title}><strong>{x.title}</strong>{x.text}</li>)}</ol>
            <p className={s.note}>It is still being built and tested. We make no claim yet about its accuracy or speed.</p>
          </section>
          <section id="products" className={s.section} aria-labelledby="products-title">
            <p className={s.eyebrow}>Our own products</p>
            <h2 id="products-title" className={s.h2}>Apps we make and run</h2>
            <div className={s.grid}>{PRODUCTS.map((x) => <div key={x.title} className={s.card}>
              <span className={x.live ? s.badgeLive : s.badgeDev}>{x.live ? 'Available' : 'In development'}</span>
              <h3>{x.title}</h3><p>{x.text}</p>
              <Link href={x.href} className={s.cardLink}>{x.link} →</Link>
            </div>)}</div>
          </section>
          <section id="contact" className={s.section} aria-labelledby="contact-title" style={{ borderBottom: 0 }}>
            <p className={s.eyebrow}>Contact</p>
            <h2 id="contact-title" className={s.h2}>Talk to us about a project</h2>
            <p className={s.lead}>A product idea, a system that needs improving, or documents you would like read automatically: write or call, and we will reply.</p>
            <div className={s.actions}>
              <a href={`mailto:${LEGAL_ENTITY.email}`} className={s.btn}>Email us</a>
              <a href={PHONE_WA} target="_blank" rel="noopener noreferrer" className={s.btnQuiet}>WhatsApp us</a>
            </div>
            <div className={s.contact}>
              <div><p>Email</p><a href={`mailto:${LEGAL_ENTITY.email}`}>{LEGAL_ENTITY.email}</a></div>
              <div><p>Phone</p><a href={LEGAL_ENTITY.phoneTel}>{LEGAL_ENTITY.phone}</a></div>
            </div>
          </section>
        </main>
      </div>
      <AppFooter app="technologies" />
    </>
  )
}

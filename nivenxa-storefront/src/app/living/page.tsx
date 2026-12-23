import { redirect } from 'next/navigation'
import { seoMetadata } from '@/lib/seo'
import { getLivingSession } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { safeLivingRedirectPath } from '@/lib/auth/safeRedirect'
import LivingFooter from './_ui/LivingFooter'
import AuthDrawerProvider from './AuthDrawerProvider'
import AuthTrigger from './AuthTrigger'
import PublicHeader from './_ui/PublicHeader'
import Moments from './_ui/Moments'
import Icon, { type IconName } from './_ui/Icon'
import { LANDING } from './_ui/text/landing'
import { START } from './_ui/text/start'
import { translator } from './_ui/i18n'
import p from './_ui/Public.module.scss'
import s from './_ui/Landing.module.scss'

// The canonical for /living itself. /living?auth=login and ?redirect=... open the same page, so they all name this URL.
export const metadata = seoMetadata({
  title: 'NIVENXA Living — monthly bills and accounts for standalone apartments',
  description: 'Every month someone in your building works out the bills with a notebook, a calculator and a stream of messages. Nivenxa Living gives that person their evening back, and gives every resident the same honest figures.',
  path: '/living',
})

// Prompt L: a story in six parts (owner boards "Living public page · desktop" and "· phone"). Every amount and flat number below is a sample drawn on the page;
// nothing here reads apartment data. Residents and managers both use Sign in; Register opens the existing registration flow.
export default async function LivingLandingPage({ searchParams }: { searchParams: Promise<{ auth?: string; redirect?: string }> }) {
  const { auth, redirect: redirectParam } = await searchParams
  const session = await getLivingSession()
  // Signed in already: go where they were headed (validated), else the app home.
  if (session) redirect(safeLivingRedirectPath(redirectParam))
  const lang = await getLang(), t = translator(LANDING, lang)
  // "Sign in" is the same word as on the header button (START.signIn), so the page and the header never disagree.
  const member = <p className={s.member}>{t('member')} <AuthTrigger mode="login" className={s.link}>{translator(START, lang)('signIn')}</AuthTrigger></p>
  const principles: [IconName, 't1' | 't2' | 't3' | 't4'][] = [['users', 't1'], ['lock', 't2'], ['history', 't3'], ['home', 't4']]
  const steps = ['s1', 's2', 's3'] as const

  return (
    <AuthDrawerProvider initialMode={auth === 'login' ? 'login' : null} initialRedirect={safeLivingRedirectPath(redirectParam)} lang={lang}>
      <div className={p.page}>
        <PublicHeader lang={lang} drawer />
        <main id="main">
          {/* 1. Opening */}
          <section className={s.hero} aria-labelledby="l-title">
            <div className={s.heroText}>
              <p className={s.label}>{t('label')}</p>
              <h1 id="l-title" className={s.h1}>{t('title')}</h1>
              <p className={s.lead}>{t('lead')}</p>
              <div className={s.actions}>
                <AuthTrigger mode="signup" className={s.cta}>{t('register')}</AuthTrigger>
                {member}
              </div>
              <p className={s.note}>{t('note')}</p>
            </div>
            <figure className={s.art} aria-label={t('example')}>
              <div className={`${s.card} ${s.before}`}>
                <div className={s.cardHead}><span className={`${s.icon} ${s.toneWarn}`} aria-hidden><Icon name="book" /></span>
                  <div><p className={s.cardTitle}>{t('before')}</p><p className={s.cardLine}>{t('beforeLine')}</p></div></div>
                <ul className={s.chips}>{(['chip1', 'chip2', 'chip3', 'chip4', 'chip5'] as const).map((k) => <li key={k}>{t(k)}</li>)}</ul>
              </div>
              <div className={`${s.card} ${s.with}`}>
                <div className={s.cardHead}><span className={`${s.icon} ${s.toneOk}`} aria-hidden><Icon name="check" /></span>
                  <div><p className={s.cardTitle}>{t('withLiving')}</p><p className={s.cardLine}>{t('withLine')}</p></div></div>
                <div className={s.pair}>
                  <dl className={s.have}><dt>{t('collected')}</dt><dd>₹78,400</dd></dl>
                  <dl className={s.collect}><dt>{t('toCollect')}</dt><dd>₹6,100</dd></dl>
                </div>
              </div>
            </figure>
          </section>

          {/* 2. A month in your building */}
          <div className={s.band}>
            <section className={s.section} aria-labelledby="l-month">
              <div className={s.head}><p className={s.label}>{t('monthLabel')}</p><h2 id="l-month" className={s.h2}>{t('monthTitle')}</h2><p className={s.sub}>{t('monthLead')}</p></div>
              <Moments label={t('monthTitle')} dotsLabel={t('dots')} dotLabels={[1, 2, 3, 4].map((n) => t('dot', { n, all: 4 }))}>
                <article className={`${s.card} ${s.moment}`}>
                  <span className={`${s.icon} ${s.toneCurrent}`} aria-hidden><Icon name="camera" /></span>
                  <h3><span className={s.when}>{t('m1When')}</span><br />{t('m1Title')}</h3><p>{t('m1Body')}</p>
                  <dl className={`${s.sample} ${s.sampleReadings}`}>
                    <dt>{t('exFlat', { n: 101 })}</dt><dd>48,210</dd>
                    <dt>{t('exFlat', { n: 102 })}</dt><dd>51,904</dd>
                    <dt>{t('exFlat', { n: 103 })}</dt><dd className={s.toCheck}>{t('exCheck')}</dd>
                  </dl>
                </article>
                <article className={`${s.card} ${s.moment}`}>
                  <span className={`${s.icon} ${s.toneCurrent}`} aria-hidden><Icon name="receipt" /></span>
                  <h3><span className={s.when}>{t('m2When')}</span><br />{t('m2Title')}</h3><p>{t('m2Body')}</p>
                  <div className={s.sample}>
                    <div className={s.row}><span>{t('exMaintenance')}</span><b>₹2,400</b></div>
                    <div className={s.row}><span>{t('exWater', { litres: '6,200' })}</span><b>₹1,150</b></div>
                    <div className={`${s.row} ${s.total}`}><span>{t('exFlatMonth', { n: 101 })}</span><b>₹3,550</b></div>
                  </div>
                </article>
                <article className={`${s.card} ${s.moment}`}>
                  <span className={`${s.icon} ${s.toneCurrent}`} aria-hidden><Icon name="bank" /></span>
                  <h3><span className={s.when}>{t('m3When')}</span><br />{t('m3Title')}</h3><p>{t('m3Body')}</p>
                  <div className={s.sample}>
                    <div className={s.row}><span>{t('exUpi', { n: 101 })}</span><b>₹3,550</b></div>
                    <div className={s.matched}><Icon name="check" size={16} />{t('exMatched', { receipt: 'R-000126' })}</div>
                  </div>
                </article>
                <article className={`${s.card} ${s.moment}`}>
                  <span className={`${s.icon} ${s.toneCurrent}`} aria-hidden><Icon name="chart" /></span>
                  <h3><span className={s.when}>{t('m4When')}</span><br />{t('m4Title')}</h3><p>{t('m4Body')}</p>
                  <div className={s.sample}>
                    <div className={s.row}><span>{t('exLift')}</span><b>₹6,000</b></div>
                    <div className={s.tags}><span className={s.tagGrey}>{t('exBill')}</span><span className={s.tagOk}>{t('exSecond')}</span></div>
                  </div>
                </article>
              </Moments>
            </section>
          </div>

          {/* 3. Why residents trust it */}
          <section className={s.section} aria-labelledby="l-trust">
            <div className={s.head}><p className={s.label}>{t('trustLabel')}</p><h2 id="l-trust" className={s.h2}>{t('trustTitle')}</h2></div>
            <ul className={s.principles}>
              {principles.map(([icon, k]) => <li key={k}><span className={`${s.icon} ${s.toneTag}`} aria-hidden><Icon name={icon} /></span><h3>{t(`${k}Title`)}</h3><p>{t(`${k}Body`)}</p></li>)}
            </ul>
          </section>

          {/* 4. Made for standalone buildings (no number of flats is named on this page) */}
          <div className={s.standOuter}>
            <section className={s.stand} aria-labelledby="l-stand">
              <span className={`${s.icon} ${s.iconBig} ${s.toneCurrent}`} aria-hidden><Icon name="building" size={28} /></span>
              <div><h2 id="l-stand" className={s.label}>{t('standLabel')}</h2><p className={s.standBody}>{t('standBody')}</p><p className={s.standMore}>{t('standMore')}</p></div>
            </section>
          </div>

          {/* 5. Start this evening */}
          <div className={s.band}>
            <section className={`${s.section} ${s.start}`} aria-labelledby="l-start">
              <div className={s.startText}>
                <div className={s.head}><p className={s.label}>{t('startLabel')}</p><h2 id="l-start" className={s.h2}>{t('startTitle')}</h2></div>
                <ol className={s.steps}>{steps.map((k, i) => <li key={k}><span className={s.num} aria-hidden>{i + 1}</span><div><h3>{t(`${k}Title`)}</h3><p>{t(`${k}Body`)}</p></div></li>)}</ol>
              </div>
              <div className={s.ready}>
                <h3>{t('readyTitle')}</h3><p>{t('readyBody')}</p>
                <AuthTrigger mode="signup" className={s.cta}>{t('register')}</AuthTrigger>
                {member}
              </div>
            </section>
          </div>
        </main>
        <LivingFooter lang={lang} apps builtBy />
      </div>
    </AuthDrawerProvider>
  )
}

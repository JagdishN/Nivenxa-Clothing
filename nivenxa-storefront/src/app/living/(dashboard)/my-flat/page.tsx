import { requireMembership } from '@/lib/living/auth'
import { getLang } from '@/lib/living/i18n'
import { getFlats } from '@/lib/living/queries'
import { translator } from '@/app/living/_ui/i18n'
import { RES } from '@/app/living/_ui/text/resident'
import theme from '../../LivingTheme.module.scss'
import homeStyles from '../Home.module.scss'
import { navTitle } from '@/app/living/_ui/nav'

export default async function LivingMyFlatPage() {
  const [{ supabase, membership, apartment }, lang] = await Promise.all([requireMembership(['owner']), getLang()])
  const t = translator(RES, lang)

  const flats = membership.flat_id ? await getFlats(supabase, apartment.id) : []
  const flat = flats.find((f) => f.id === membership.flat_id)
  if (!flat) {
    return (
      <div className={theme.card}>
        <p className={theme.muted}>{t('notLinked')}</p>
      </div>
    )
  }

  return (
    <>
      <h1 className={theme.heading} style={{ fontSize: '1.6rem', marginBottom: '1.5rem' }}>
        {navTitle(lang, 'myFlat')}
      </h1>

      <div className={theme.card} style={{ marginBottom: '1.5rem' }}>
        <div className={homeStyles.billSummary}>
          <div className={homeStyles.billLine}>
            <span>{t('flat')}</span>
            <span>{flat.flat_no}</span>
          </div>
          <div className={homeStyles.billLine}>
            <span>{t('ownerName')}</span>
            <span>{flat.owner_name ?? '—'}</span>
          </div>
          <div className={homeStyles.billLine}>
            <span>{t('contact')}</span>
            <span>{flat.owner_contact ?? '—'}</span>
          </div>
          {flat.sq_ft && (
            <div className={homeStyles.billLine}>
              <span>{t('area')}</span>
              <span>{t('sqft', { n: flat.sq_ft.toLocaleString('en-IN') })}</span>
            </div>
          )}
        </div>
        <p className={theme.muted} style={{ marginTop: '1rem' }}>
          {t('wrongDetails')}
        </p>
      </div>

      <div className={theme.card}>
        <h2 className={homeStyles.sectionTitle}>{apartment.name}</h2>
        <div className={homeStyles.billSummary}>
          <div className={homeStyles.billLine}>
            <span>{t('address')}</span>
            <span>{apartment.address}</span>
          </div>
          <div className={homeStyles.billLine}>
            <span>{t('needHelp')}</span>
            <span>{apartment.admin_contact}</span>
          </div>
        </div>
      </div>
    </>
  )
}

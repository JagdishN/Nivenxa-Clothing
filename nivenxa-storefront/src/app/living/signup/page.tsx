import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { getLang } from '@/lib/living/i18n'
import LivingFooter from '../_ui/LivingFooter'
import OtpForm from '../_auth/OtpForm'
import PublicHeader from '../_ui/PublicHeader'
import Icon from '../_ui/Icon'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'
import { CreateForm, JoinForm } from './Forms'
import s from '../_ui/Public.module.scss'

export const metadata: Metadata = { robots: { index: false, follow: true } }

// Registration: (1) confirm an email with a code, (2) register a new apartment or join one. This is the only place either happens.
// A person who already belongs to an apartment goes home; one whose email the administrator already put on a flat is attached at once;
// one waiting for approval sees that their request was sent.
export default async function LivingSignupPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams
  const lang = await getLang(), t = translator(START, lang)
  const supabase = await createLivingServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const frame = (body: React.ReactNode) => (
    <div className={s.page}><PublicHeader lang={lang} drawer={false} signedInAs={user ? (user.email ?? user.phone ?? null) : undefined} /><main id="main" className={s.narrow}>{body}</main><LivingFooter lang={lang} /></div>
  )

  if (!user) return frame(<><h1 className={s.title}>{t('register')}</h1><p className={s.sub}>{t('registerLead')}</p><div className={s.otpBox}><OtpForm mode="signup" lang={lang} /></div></>)

  const { data: membership } = await supabase.from('living_memberships').select('id').eq('user_id', user.id).maybeSingle()
  if (membership) redirect('/living/home')
  const { data: autoClaim } = await supabase.rpc('living_auto_claim_by_contact')
  if ((autoClaim as { status?: string } | null)?.status === 'attached') redirect('/living/home')
  const { data: pending } = await supabase.from('living_flat_claims').select('*, flat:living_flats(flat_no), apartment:living_apartments(name)')
    .eq('requested_by', user.id).eq('status', 'pending').order('requested_at', { ascending: false }).maybeSingle()
  if (pending) {
    const p = pending as unknown as { flat: { flat_no: string } | null; apartment: { name: string } | null }
    return frame(<><h1 className={s.title}>{t('requestSent')}</h1><p className={s.sub}>{t('requestSentBody', { apartment: p.apartment?.name ?? '—', flat: p.flat?.flat_no ?? '—' })}</p></>)
  }

  if (tab === 'create') return frame(<><Link href="/living/signup" className={s.back}>{t('back')}</Link><h1 className={s.title}>{t('createTitle')}</h1><p className={s.sub}>{t('createLead')}</p><CreateForm lang={lang} /></>)
  if (tab === 'join') return frame(<><Link href="/living/signup" className={s.back}>{t('back')}</Link><h1 className={s.title}>{t('joinTitle')}</h1><JoinForm lang={lang} /></>)
  return frame(
    <>
      <h1 className={s.title}>{t('setupTitle')}</h1>
      <p className={s.sub}>{t('setupLead')}</p>
      <div className={s.choices}>
        <Link href="/living/signup?tab=create" className={s.choice}><Icon name="building" size={28} /><strong>{t('chooseCreate')}</strong><span>{t('chooseCreateHint')}</span></Link>
        <Link href="/living/signup?tab=join" className={s.choice}><Icon name="users" size={28} /><strong>{t('chooseJoin')}</strong><span>{t('chooseJoinHint')}</span></Link>
      </div>
    </>,
  )
}

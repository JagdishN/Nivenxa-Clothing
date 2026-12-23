'use client'
import { useRouter } from 'next/navigation'
import type { Lang } from '@/lib/living/i18n-shared'
import LivingOtpFlow from './LivingOtpFlow'

/** The email-code form on /living/signup (no session yet). After the server confirms the code the page reloads and shows the next step. */
export default function OtpForm({ mode, lang }: { mode: 'login' | 'signup'; lang?: Lang }) {
  const router = useRouter()
  return <LivingOtpFlow shouldCreateUser={mode === 'signup'} lang={lang} onVerified={() => { router.refresh() }} />
}

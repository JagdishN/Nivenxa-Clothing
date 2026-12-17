'use server'
import { redirect } from 'next/navigation'
import { createLivingServerClient } from '@/lib/living/supabaseServer'
import { setLivingFlash, setLivingNotice } from '@/lib/living/flash'
import { getLang } from '@/lib/living/i18n'
import { START } from '../_ui/text/start'
import { translator } from '../_ui/i18n'

/** Sign-out from the public Living pages (PG-D4: a signed-in person who has no apartment yet, on the registration page). */
export async function publicSignOutAction(): Promise<void> {
  const t = translator(START, await getLang())
  const supabase = await createLivingServerClient()
  const { error } = await supabase.auth.signOut()
  if (error) {
    // Still signed in: say so and stay on the registration page.
    await setLivingFlash('error', t('signOutFailed'))
    redirect('/living/signup')
  }
  await setLivingNotice(t('signedOut'))
  redirect('/living')
}

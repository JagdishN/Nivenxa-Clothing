'use client'
import { useState } from 'react'
import { APARTMENT_COOKIE } from '@/lib/living/apartmentContextRules'
import { useT } from '../_ui/LangContext'
import { GUARD } from '../_ui/text/guard'
import theme from '../LivingTheme.module.scss'

/** Gives up the choice of the other apartment. A full page load, so nothing of the earlier screens stays. */
function leave() {
  document.cookie = `${APARTMENT_COOKIE}=; path=/living; max-age=0; samesite=lax`
  window.location.assign('/living/home')
}
export default function GoHomeApartment({ home }: { home: string }) {
  const t = useT(GUARD), [going, setGoing] = useState(false)
  return <button type="button" className={theme.button} style={{ width: '100%' }} disabled={going} onClick={() => { setGoing(true); leave() }}>{t('goHomeApartment', { home })}</button>
}

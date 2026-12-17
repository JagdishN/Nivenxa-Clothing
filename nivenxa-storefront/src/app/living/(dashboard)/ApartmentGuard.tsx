'use client'
import { useEffect, useRef, useState } from 'react'
import { APARTMENT_CHANNEL, APARTMENT_COOKIE } from '@/lib/living/apartmentContextRules'
import { useT } from '../_ui/LangContext'
import { APTS } from '../_ui/text/apartments'
import s from '../_ui/ui.module.scss'

const readChoice = () => document.cookie.split('; ').find((c) => c.startsWith(APARTMENT_COOKIE + '='))?.split('=')[1] ?? null

/**
 * PG-D2: a tab rendered for one apartment must not act after the person switched to another apartment in a different tab (the next request would work in the
 * new apartment). When the apartment choice changes elsewhere (another tab announces it, or the tab regains focus and the choice differs from the one it was
 * rendered with), this tab is covered by a dialog that explains and offers only "Reload"; the page underneath is made inert, so nothing can be submitted.
 * The server still decides everything: this only keeps a person from acting on a screen that no longer matches.
 */
export default function ApartmentGuard({ renderedChoice, apartmentName }: { renderedChoice: string | null; apartmentName: string }) {
  const t = useT(APTS)
  const [stale, setStale] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const check = () => { if (readChoice() !== renderedChoice) setStale(true) }
    // a fresh render (after a switch in THIS tab) tells the other tabs
    let ch: BroadcastChannel | null = null
    try { ch = new BroadcastChannel(APARTMENT_CHANNEL); ch.onmessage = check; ch.postMessage('changed') } catch { /* older browser: focus checks below still apply */ }
    const onVis = () => { if (document.visibilityState === 'visible') check() }
    window.addEventListener('focus', check); document.addEventListener('visibilitychange', onVis)
    return () => { ch?.close(); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', onVis) }
  }, [renderedChoice])
  useEffect(() => {
    const main = document.getElementById('nx-living-app')
    if (stale) { main?.setAttribute('inert', ''); button.current?.focus() } else main?.removeAttribute('inert')
  }, [stale])
  if (!stale) return null
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="nx-stale-title" aria-describedby="nx-stale-body"
      style={{ position: 'fixed', inset: 0, zIndex: 1000, display: 'grid', placeItems: 'center', background: 'rgb(0 0 0 / 0.45)', padding: '1rem' }}>
      <div style={{ background: 'var(--nx-surface)', color: 'var(--nx-text)', borderRadius: 12, padding: '1.25rem 1.5rem', maxWidth: 440, boxShadow: '0 10px 30px rgb(0 0 0 / 0.25)' }}>
        <h2 id="nx-stale-title" style={{ marginTop: 0, fontSize: '1.15rem' }}>{t('staleTitle')}</h2>
        <p id="nx-stale-body">{t('staleBody', { name: apartmentName })}</p>
        <button ref={button} type="button" className={s.btn} onClick={() => window.location.reload()}>{t('reload')}</button>
      </div>
    </div>
  )
}

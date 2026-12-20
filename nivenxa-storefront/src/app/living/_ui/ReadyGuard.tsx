'use client'
import { useEffect } from 'react'
import { useT } from './LangContext'
import { GUARD } from './text/guard'
import s from './ReadyGuard.module.scss'

/**
 * RV-18: a button pressed before the page's program has reached it did nothing at all. This small script is part of the first HTML, so it runs before everything else. While a button or form is not connected
 * yet, a press on it is stopped and the person is told so; focus stays where it is, so Enter or Space a moment later works. Links are left alone: they work without the program.
 * "Connected" is read from the mark React puts on an element when it takes it over. If a later React version no longer does that, our own marker (below) shows it once the page runs, and nothing is stopped.
 */
const EARLY = `(function(){if(window.__livingEarly)return;window.__livingEarly=1;
var on=function(e){for(var k in e)if(k.indexOf('__reactProps$')===0)return true;return false};
var live=function(e){if(window.__livingReady){var m=document.getElementById('nx-ready');if(!m||!on(m))return true}return on(e)};
var say=function(){var b=document.getElementById('nx-loading');if(b){b.hidden=false;b.firstChild.textContent=b.getAttribute('data-loading');window.__livingPressed=1}};
var stop=function(ev,e){ev.preventDefault();ev.stopImmediatePropagation();say()};
document.addEventListener('click',function(ev){var e=ev.target&&ev.target.closest&&ev.target.closest('button,input[type=submit],[role=button]');if(e&&!e.disabled&&!live(e))stop(ev,e)},true);
document.addEventListener('submit',function(ev){var f=ev.target;if(f&&f.tagName==='FORM'&&(f.getAttribute('method')||'').toLowerCase()!=='get'&&!live(f))stop(ev,f)},true)})()`

declare global { interface Window { __livingReady?: boolean; __livingPressed?: number } }

export default function ReadyGuard() {
  const t = useT(GUARD)
  useEffect(() => {
    window.__livingReady = true
    const box = document.getElementById('nx-loading')
    if (!box || !window.__livingPressed) return
    // the person pressed too early: say when it works, then leave
    const text = box.firstChild as HTMLElement | null, wait = setInterval(() => {
      const waiting = [...document.querySelectorAll('button, form')].some((e) => !Object.keys(e).some((k) => k.startsWith('__reactProps$')))
      if (waiting) return
      clearInterval(wait); if (text) text.textContent = box.getAttribute('data-ready'); setTimeout(() => { box.hidden = true }, 4000)
    }, 150)
    const end = setTimeout(() => { clearInterval(wait); box.hidden = true }, 15000)
    return () => { clearInterval(wait); clearTimeout(end) }
  }, [])
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: EARLY }} />
      <span id="nx-ready" hidden />
      {/* shown by the script above, before React runs: hence not React state */}
      <div id="nx-loading" hidden suppressHydrationWarning className={s.box} role="status" data-loading={t('stillLoading')} data-ready={t('readyNow')}><span suppressHydrationWarning /></div>
    </>
  )
}

'use client'
import { useEffect } from 'react'
import { useT } from './LangContext'
import { GUARD } from './text/guard'
import s from './ReadyGuard.module.scss'

/**
 * RV-18: a button pressed before the page's program has reached it did nothing at all. This small script is part of the first HTML, so it runs before everything else. While a button or form is not connected
 * yet, a press on it is stopped and the person is told so; focus stays where it is, so Enter or Space a moment later works. Links are left alone: they work without the program.
 * RV-20: the messages are in the page from the start and are only shown and hidden. Text written into the page before React took it over made React throw the page away and build it again: the message and what was
 * typed were lost. The press itself is never repeated: the person presses again.
 * What was typed or chosen that early stays on the screen, but React does not tell the form about it, so the form would send something else than it shows. It is therefore handed to the form once (handOver below).
 * "Connected" is read from the mark React puts on an element when it takes it over. If a later React version no longer does that, our own marker (below) shows it once the page runs, and nothing is stopped.
 */
const EARLY = `(function(){if(window.__livingEarly)return;window.__livingEarly=1;
var on=function(e){for(var k in e)if(k.indexOf('__reactProps$')===0)return true;return false};
var live=function(e){if(window.__livingReady){var m=document.getElementById('nx-ready');if(!m||!on(m))return true}return on(e)};
var say=function(){var b=document.getElementById('nx-loading');if(b){b.hidden=false;window.__livingPressed=1}};
var stop=function(ev,e){ev.preventDefault();ev.stopImmediatePropagation();say()};
document.addEventListener('click',function(ev){var e=ev.target&&ev.target.closest&&ev.target.closest('button,input[type=submit],[role=button]');if(e&&!e.disabled&&!live(e))stop(ev,e)},true);
var typed=window.__livingTyped=[],note=function(ev){var e=ev.target;if(!e||!/^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)||e.type==='file')return;var early=!live(e);if(!early&&!ev.isTrusted)return;
for(var i=typed.length;i--;)if(typed[i][0]===e)typed.splice(i,1);if(early)typed.push([e,/^(checkbox|radio)$/.test(e.type)?e.checked:e.value])};
document.addEventListener('input',note,true);document.addEventListener('change',note,true);
document.addEventListener('submit',function(ev){var f=ev.target;if(f&&f.tagName==='FORM'&&(f.getAttribute('method')||'').toLowerCase()!=='get'&&!live(f))stop(ev,f)},true)})()`

declare global { interface Window { __livingReady?: boolean; __livingPressed?: number; __livingTyped?: [Field, string | boolean][] } }
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
const PROPS = '__reactProps$'
const propsOf = (e: Element) => { const k = Object.keys(e).find((x) => x.startsWith(PROPS)); return k ? (e as unknown as Record<string, { value?: unknown; checked?: unknown }>)[k] : null }

/**
 * Gives the form what the person typed or chose in a field before the page was ready (`want`). True when there is nothing (more) to do. The value was kept when it was typed, because the first change draws the form
 * again and empties the other fields. A field that the page does not control holds its own value; a chosen file is never handed over, because choosing one sends it.
 */
function handOver(e: Field, want: string | boolean): boolean {
  if (!e.isConnected) return true
  const own = propsOf(e); if (!own) return false
  if (typeof want === 'boolean') {
    const box = e as HTMLInputElement; if (own.checked == null || (!!own.checked === want && box.checked === want)) return true
    box.checked = !want; box.click(); return false      // back, and chosen again: that is the change React listens to
  }
  if (own.value == null || (String(own.value) === want && e.value === want)) return true
  if (e instanceof HTMLSelectElement) {
    if (e.multiple) return true
    e.value = want; if (e.value !== want) return true      // the choice is no longer offered
    e.dispatchEvent(new Event('change', { bubbles: true })); return false
  }
  // React compares with the value it last saw: that is emptied first, then the text is put in without React noticing, so that the event counts as a change
  const at = document.activeElement === e && /^(text|search|tel|url|password|textarea)$/.test(e.type) ? [e.selectionStart, e.selectionEnd] : null
  e.value = ''; Object.getOwnPropertyDescriptor(e instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype, 'value')?.set?.call(e, want)
  if (at) e.setSelectionRange(at[0], at[1])
  e.dispatchEvent(new Event('input', { bubbles: true })); return false
}

export default function ReadyGuard() {
  const t = useT(GUARD)
  useEffect(() => {
    window.__livingReady = true
    const box = document.getElementById('nx-loading'), typed = (window.__livingTyped ??= [])
    let tries = 0, leave: ReturnType<typeof setTimeout> | undefined
    // until every button and form is connected: one field at a time, so that each change builds on the one before it
    const wait = setInterval(() => {
      if (typed.length) { if (handOver(...typed[0]) || (propsOf(typed[0][0]) && ++tries > 60)) { typed.shift(); tries = 0 } return }
      if ([...document.querySelectorAll('button, form')].some((e) => !propsOf(e))) return
      clearInterval(wait); if (!box || !window.__livingPressed) return
      // the person pressed too early: say when it works, then leave
      const [loading, ready] = [...box.children] as HTMLElement[]; loading.hidden = true; ready.hidden = false; leave = setTimeout(() => { box.hidden = true }, 4000)
    }, 50)
    const end = setTimeout(() => { clearInterval(wait); if (box) box.hidden = true }, 15000)
    return () => { clearInterval(wait); clearTimeout(end); clearTimeout(leave) }
  }, [])
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: EARLY }} />
      <span id="nx-ready" hidden />
      {/* shown by the script above, before React runs: hence not React state. Both texts are here from the start (RV-20) */}
      <div id="nx-loading" hidden suppressHydrationWarning className={s.box} role="status"><span>{t('stillLoading')}</span><span hidden>{t('readyNow')}</span></div>
    </>
  )
}

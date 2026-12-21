import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { HOME } from '../../src/app/living/_ui/text/home'
import { attentionRows } from '../../src/app/living/(dashboard)/home/attention'
import type { AttentionItem } from '../../src/lib/living/dashboard'

// The managers' overview (docs/living-ui-rules.md): real plurals in every language, and icon colours that are used for icons only.
const LANGS = ['en', 'te', 'hi'] as const

test('the overview counts with real plurals in every language', () => {
  for (const [one, many] of [['dFixOne', 'dFix'], ['dDecisionOne', 'dDecision'], ['dOverdueOne', 'dOverdue'], ['dMeterOne', 'dMeter']] as const) for (const l of LANGS) {
    assert.match(HOME[one][l], /1/, `${one} ${l} names the single one`)
    assert.ok(!HOME[one][l].includes('{n}') && HOME[many][l].includes('{n}'), `${many} ${l}`)
    assert.notEqual(HOME[one][l], HOME[many][l].replace('{n}', '1'), `${one} ${l} is a sentence of its own`)
  }
  const page = readFileSync('src/app/living/(dashboard)/home/ManagerHome.tsx', 'utf8')
  for (const [k, v] of Object.entries(HOME)) if (page.includes(`'${k}'`)) for (const l of LANGS) assert.ok(!/\((s|es)\)/.test(v[l]), `${k} ${l}: no "(s)"`)
})
test('the subject colours are used by the subject icon only', () => {
  const css = readFileSync('src/app/living/_ui/SubjectIcon.module.scss', 'utf8'), page = readFileSync('src/app/living/(dashboard)/home/Overview.module.scss', 'utf8')
  assert.ok(css.includes('--nx-subject-water') && !page.includes('--nx-subject'))
})
test('the next step is the first open item; a step without an item gets its own row; nothing is lost', () => {
  const item = (key: AttentionItem['key'], text: AttentionItem['text'], tone: AttentionItem['tone'], href: string): AttentionItem => ({ key, text, tone, href, vars: {} })
  const setup = item('setup', 'aSetup', 'warn', '/living/start'), billing = item('billing', 'aBillingFix', 'bad', '/b'), overdue = item('overdue', 'aOverdue', 'bad', '/o'), meters = item('meters', 'aMeters', 'warn', '/w')
  const all = attentionRows({ attention: [setup, billing, meters], next: { text: 'nextSetup', href: '/living/start' } })
  assert.deepEqual(all.map((r) => r.text), ['aSetup', 'aBillingFix', 'aMeters'])
  const collect = attentionRows({ attention: [meters, overdue], next: { text: 'nextCollect', href: '/p' } })
  assert.deepEqual(collect.map((r) => [r.text, r.href]), [['collect', '/p'], ['aOverdue', '/o'], ['aMeters', '/w']])
  assert.deepEqual(attentionRows({ attention: [], next: { text: 'nextNone', href: null } }), [])
})
test('help is an info icon everywhere, with a label that names what it explains', () => {
  const help = readFileSync('src/app/living/_ui/Explain.tsx', 'utf8')
  assert.ok(help.includes('<summary aria-label={`${title}: ') && help.includes("name=\"info\""))
  assert.ok(!readFileSync('src/app/living/_ui/SidePanel.tsx', 'utf8').includes('howItWorks') && readFileSync('src/app/living/_ui/PageTop.tsx', 'utf8').includes('<Explain'))
})

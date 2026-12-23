import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LIVING_RADIUS, LIVING_TOKENS as c } from '../../src/app/living/_ui/tokens'
import { moneyLook } from '../../src/app/living/_ui/money'
import { LANGS } from '../../src/lib/living/i18n-shared'
import { contrastRatio } from '../../../packages/brand-tokens/src/index'

// The final look (docs/living-ui-rules.md: Colours, Money, Cards, Header).
const ui = (f: string) => readFileSync(`src/app/living/_ui/${f}`, 'utf8')

test('an amount has the colours of what it is; red always means something to pay or collect', () => {
  assert.equal(moneyLook('have', 440893), 'have'); assert.equal(moneyLook('have', 0), 'have'); assert.equal(moneyLook('have', '-1200.50'), 'due')
  assert.equal(moneyLook('due', '25500.00'), 'due')
  for (const x of [0, '0.00', null, undefined, -5]) assert.equal(moneyLook('due', x), 'none', String(x))
  assert.equal(moneyLook('advance', 6700), 'advance'); assert.equal(moneyLook('advance', '0'), 'none')
  assert.equal(moneyLook('collect', 0), 'collect'); assert.equal(moneyLook('collect', 9), 'collect')
})
test('every new text colour can be read on its background (4.5 to 1)', () => {
  const pairs: [string, string][] = [[c.moneyHave, c.moneyHaveSoft], [c.moneyHaveLabel, c.moneyHaveSoft], [c.moneyDue, c.moneyDueSoft], [c.moneyAdvance, c.moneyAdvanceSoft], [c.moneyAdvanceLabel, c.moneyAdvanceSoft], [c.moneyCollect, c.moneyCollectSoft],
    [c.moneyCollectLabel, c.moneyCollectSoft], [c.moneyNone, c.moneyNoneSoft], [c.moneyNoneLabel, c.moneyNoneSoft], [c.tag, c.tagSoft], [c.onAvatar, c.avatar], [c.onCurrent, c.current], [c.text, c.currentSoft], [c.textSecondary, c.currentSoft], [c.text, c.tile], [c.textSecondary, c.tile], [c.text, c.hover]]
  for (const [fg, bg] of pairs) assert.ok(contrastRatio(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrastRatio(fg, bg).toFixed(2)}`)
})
test('links are never Peacock, and the selected menu item, tab, step and list row are', () => {
  for (const f of ['../(dashboard)/home/Overview.module.scss', 'Page.module.scss', 'Kit.module.scss']) assert.ok(!/[^-]color: var\(--nx-(primary|current)\)/.test(ui(f)), f)
  for (const f of ['AppShell.module.scss', 'Choices.module.scss', 'Steps.module.scss']) { assert.ok(ui(f).includes('var(--nx-current)'), f); assert.ok(!ui(f).includes('--nx-active'), f) }
})
test('cards share one style: white, 20px corners and a shadow', () => {
  assert.deepEqual(LIVING_RADIUS, { card: 20, tile: 14, row: 12, list: 16 })
  for (const f of ['Page', 'Steps', 'Table', 'Kit', 'ui']) assert.ok(ui(`${f}.module.scss`).includes('@include card;'), f)
})
test('the row of a step is a white card under the tabs, fixed with them, and its buttons sit above the bottom menu on a phone', () => {
  const bar = ui('StepBar.module.scss')
  assert.ok(/\.card \{ @include card;/.test(bar) && /\$gap: 16px/.test(bar) && /padding-block-start: \$gap/.test(bar), 'a card like the steps card, 16px below the tabs')
  assert.ok(/\.card \{ display: block; min-height: 0; padding: 0; background: none; border-radius: 0; box-shadow: none; \}/.test(bar), 'on phone no card: the fixed bar stays as it was')
  assert.ok(/<div className=\{s\.tabsRow\}><div className=\{s\.gutter\}><SectionTabs /.test(ui('AppShell.tsx')) && /\.tabsRow \{ flex: none;[^\n]*background: var\(--nx-surface\)/.test(ui('AppShell.module.scss')), 'the tabs row reaches the right edge, like the header')
  assert.ok(/position: sticky; inset-block-start: 0;/.test(bar), 'sticky, under the tabs, which stay in place above the scrolling area')
  assert.ok(/min-height: \$row/.test(bar) && /\$row: 60px/.test(bar), 'about 60px high')
  assert.ok(/inset-block-end: calc\(56px/.test(bar) && bar.includes('html[data-nx-keyboard]'), 'phone: fixed above the bottom menu, out of the way of the keyboard')
  assert.ok(!/inset-block-end: 0/.test(bar), 'never a bar at the end of the page')
})
test('the language list names each language in its own words and in English, with a letter of its script', () => {
  assert.deepEqual(LANGS.map((l) => [l.code, l.letter, l.native, l.english]), [['en', 'A', 'English', 'English'], ['te', 'అ', 'తెలుగు', 'Telugu'], ['hi', 'अ', 'हिन्दी', 'Hindi']])
})
test('the account button shows the role, never a name, and its menu keeps every action', () => {
  const menu = ui('AccountMenu.tsx')
  for (const x of ['/living/apartments', '/living/terms', '/living/privacy', 'otherApps.map', 'onFeedback()', 'action={onSignOut}', 'LanguageRows']) assert.ok(menu.includes(x), x)
  assert.ok(!/ownerName|flat/i.test(menu.replace(/\/\*[\s\S]*?\*\//g, '')))
})

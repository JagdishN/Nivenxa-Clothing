import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { navFor, TAB_ICON } from '../../src/app/living/_ui/nav'
import { LIVING_TOKENS as tok } from '../../src/app/living/_ui/tokens'

// The tabs of a section: soft card tabs with an icon (docs/living-ui-rules.md, Tabs of a section).
const ui = (f: string) => readFileSync(`src/app/living/_ui/${f}`, 'utf8')
const icons = ui('Icon.tsx')

test('every page on the tabs of a section has an icon from the app\'s own set, for every role', () => {
  for (const role of ['admin', 'treasurer', 'owner'] as const) for (const fin of [true, false]) for (const a of navFor(role, fin)) for (const x of a.items) {
    const name = TAB_ICON[x.key]
    assert.ok(name && new RegExp(`\\n  ${name}: '`).test(icons), `${role} ${a.key} ${x.key}`)
  }
})
test('Monthly billing: a checklist, a drop, a wrench, a receipt and a bar chart', () => {
  assert.deepEqual([TAB_ICON.monthlyBilling, TAB_ICON.water, TAB_ICON.maintenance, TAB_ICON.bills, TAB_ICON.billingOverview], ['checklist', 'drop', 'wrench', 'receipt', 'chart'])
})
test('icons are 16px in a 26px square, hidden from screen readers; More has three dots and keeps the current page\'s name', () => {
  const t = ui('SectionTabs.tsx')
  assert.ok(/className=\{s\.tabIcon\} aria-hidden="true">\{name \? <Icon name=\{name\} size=\{16\} \/>/.test(t))
  assert.ok(t.includes("{square('more')}<span className={s.tabName}>{end}</span>"))
  assert.ok(/aria-current=\{o\.id === active \? 'page' : undefined\}/.test(t) && /aria-current=\{current \? 'page' : undefined\}/.test(t))
})
test('one rounded track; the current tab is a white card with its icon in Peacock', () => {
  const c = ui('Choices.module.scss')
  assert.ok(/\.tabs \{[^}]*padding-block: 8px;/.test(c), '8px above and below')
  assert.ok(/\.track \{[^}]*padding: 4px; border-radius: 14px; background: var\(--nx-current-soft\);/.test(c), 'the track')
  assert.ok(/\.tab \{[^]*?height: 40px;[^]*?padding: 0 14px;[^]*?border-radius: 12px;/.test(c), 'a tab')
  assert.ok(/&:hover:not\(\[aria-current\]\) \{ background: var\(--nx-tab-hover\)/.test(c), 'hover')
  assert.ok(/&\[aria-current='page'\] \{ background: var\(--nx-surface\); color: var\(--nx-text\); font-weight: 600; box-shadow: var\(--nx-shadow-tab\); \}/.test(c), 'selected')
  assert.ok(/\.tab\[aria-current='page'\] \.tabIcon \{ background: var\(--nx-current-soft\); color: var\(--nx-current\); \}/.test(c), 'selected icon')
  assert.equal(tok.tabHover, '#FFFFFF99'); assert.equal(tok.shadowTab, '0 1px 2px #4E2A3F0F, 0 4px 12px #4E2A3F1A')
  assert.ok(/\.tabIcon \{[^}]*width: 26px; height: 26px; border-radius: 8px; color: var\(--nx-input-border\);/.test(c), 'icon square')
  assert.ok(/@media #\{\$touch\} \{ height: auto; min-height: 44px; \}/.test(c), '44px on touch')
})

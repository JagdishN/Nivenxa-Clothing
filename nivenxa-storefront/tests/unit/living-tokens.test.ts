import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { LIVING_SPACE, LIVING_TOKENS as c, LIVING_VARS, LIVING_WIDTH } from '../../src/app/living/_ui/tokens'
import { contrastRatio } from '../../../packages/brand-tokens/src/index'

const ROOT = path.join(__dirname, '..', '..', 'src', 'app', 'living')
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(tsx|ts|scss|css)$/.test(n) ? [p] : [] })
const code = (p: string) => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

test('text can be read on its background (WCAG AA), and borders and the focus ring can be seen', () => {
  const text: [string, string][] = [[c.text, c.background], [c.text, c.surface], [c.text, c.menu], [c.text, c.hover], [c.textSecondary, c.surface], [c.textSecondary, c.background], [c.textSecondary, c.hover],
    [c.onPrimary, c.primary], [c.onPrimary, c.primaryHover], [c.onPrimary, c.primaryPressed], [c.onActive, c.active], [c.onSelected, c.selected], [c.disabledText, c.disabledBackground],
    [c.success, c.successSoft], [c.warning, c.warningSoft], [c.error, c.errorSoft], [c.information, c.informationSoft], [c.success, c.surface], [c.warning, c.surface], [c.error, c.surface], [c.information, c.surface]]
  for (const [fg, bg] of text) assert.ok(contrastRatio(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrastRatio(fg, bg).toFixed(2)}`)
  for (const [fg, bg] of [[c.inputBorder, c.surface], [c.inputBorder, c.background], [c.focus, c.surface], [c.focus, c.background], [c.focus, c.menu], [c.chart3, c.surface]] as const) assert.ok(contrastRatio(fg, bg) >= 3, `${fg} on ${bg}`)
})
test('the spacing and the widths are those of the rules, and are available as variables', () => {
  assert.deepEqual(LIVING_SPACE, { page: 24, pagePhone: 16, section: 16, card: 16, heading: 12, field: 16, label: 8, button: 8, cellBlock: 12, cellInline: 16 })
  assert.deepEqual(LIVING_WIDTH, { page: 1200, wide: 1440 })
  const vars = LIVING_VARS as Record<string, string>
  assert.equal(vars['--nx-space-page-phone'], '16px'); assert.equal(vars['--nx-space-cell-inline'], '16px'); assert.equal(vars['--nx-width-wide'], '1440px')
})
test('no Living file types in a colour: they are all in tokens.ts', () => {
  const found = files(ROOT).filter((p) => !p.endsWith('tokens.ts')).flatMap((p) => (code(p).match(/(?<![\w&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b|\brgba?\(|\bhsla?\(/g) ?? []).map((m) => `${path.relative(ROOT, p)}: ${m}`))
  assert.deepEqual(found, [])
})
test('every --nx- variable a Living style asks for exists', () => {
  const known = new Set([...Object.keys(LIVING_VARS), '--nx-font', '--nx-visible-height', '--nx-visible-top'])
  const asked = new Set(files(ROOT).flatMap((p) => code(p).match(/var\((--nx-[a-z0-9-]+)/g) ?? []).map((m) => m.slice(4)))
  assert.deepEqual([...asked].filter((v) => !known.has(v)), [])
})

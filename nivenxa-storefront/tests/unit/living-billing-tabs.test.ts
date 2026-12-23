// The Monthly billing tabs with views (docs/living-ui-rules.md, Views of a page): the month in the header or none, the buttons that only opened another tab are gone, the old
// addresses open the merged views, and the late-charge rule reads "2% of the unpaid amount". Read from the source, like the other Living page tests.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { TABS } from '../../src/app/living/_ui/text/billingTabs'

const read = (f: string) => readFileSync(path.join(__dirname, '..', '..', 'src', 'app', 'living', '(dashboard)', f), 'utf8')
const PAGES = { water: 'finance/water/page.tsx', maintenance: 'finance/maintenance/page.tsx', bills: 'bills/BillsList.tsx', summary: 'billing/Summary.tsx', adjustments: 'finance/adjustments/page.tsx', late: 'finance/late-charges/page.tsx' }

test('the month of Water, Maintenance, Bills and Billing summary is in the header; Adjustments and Late charges have none; no arrows or month in the content', () => {
  for (const k of ['water', 'maintenance', 'bills', 'summary'] as const) { const src = read(PAGES[k]); assert.match(src, /month=\{<HeaderMonth /, k); assert.doesNotMatch(src, /MonthPicker|MonthControl/, k) }
  for (const k of ['adjustments', 'late'] as const) assert.doesNotMatch(read(PAGES[k]), /HeaderMonth|MonthPicker|MonthControl|<Tabs /, k)
})

test('buttons that only opened another tab of the section are gone', () => {
  assert.doesNotMatch(read(PAGES.maintenance), /toMonthly/)
  assert.doesNotMatch(read(PAGES.bills), /sumTitle|t\('apply'\)/)
  assert.doesNotMatch(read(PAGES.summary), /seeBills|openBilling/)
  assert.doesNotMatch(read(PAGES.adjustments), /s_review/)
})

test('old addresses open the merged views', () => {
  const water = read(PAGES.water), maint = read(PAGES.maintenance)
  assert.match(water, /const ROUTINE = \['billing', 'readings', 'supply', 'history'\]/)
  assert.match(water, /const view = setup \? tab : tab === 'history' \? 'history' : 'billing'/)
  assert.match(maint, /\['readiness', 'calculation', 'preview', 'collection', 'history'\]\.includes/)
  assert.match(maint, /const view = tab === 'collection' \|\| tab === 'history' \? tab : 'readiness'/)
  assert.match(read(PAGES.bills), /FILTERS\.map\(\(f\) => \(\{ id: f, label: t\(`f_\$\{f\}`\), badge: [^}]+, href: qs\(f\) \}\)\)/)   // the same addresses (show=), each with its count
})

test('a late-charge percentage reads "2% of the unpaid amount", never "2% per cent"', () => {
  const late = read(PAGES.late)
  assert.match(late, /type: p\.charge_type === 'percentage' \? tb\('ofUnpaid'\)/)
  assert.equal(TABS.pctOfUnpaid.en.replace('{r}', '2'), '2% of unpaid amount')
})

test('More actions: publish and close come after the line, never first, and each keeps its confirmation and key', () => {
  const water = read(PAGES.water), maint = read(PAGES.maintenance)
  assert.match(water, /id: 'publish', label: x\('publishWaterOnly'\), path: `periods\/\$\{r\.period_id\}\/publish`, needsKey: true, confirm: t\('publishConfirm'\), divider: true/)
  assert.match(maint, /id: 'publish', label: x\('publishMaintOnly'\), path: `periods\/\$\{pid\}\/publish`, needsKey: true, confirm: t\('publishConfirm'\)/)
  assert.match(maint, /id: 'close', label: t\('closePeriod'\), path: `periods\/\$\{pid\}\/ops\/period\/set-status`, body: \{ status: 'closed' \}, confirm: t\('closeConfirm'\)/)
  assert.match(maint, /more\.findIndex\(\(a\) => a\.id !== 'calculate'\)/)
})

test('every new wording has English, Telugu and Hindi with the same placeholders', () => {
  for (const [k, v] of Object.entries(TABS)) {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join()
    for (const l of ['en', 'te', 'hi'] as const) assert.ok(v[l].trim(), `${k}.${l}`)
    assert.equal(ph(v.te), ph(v.en), `${k}.te`); assert.equal(ph(v.hi), ph(v.en), `${k}.hi`)
  }
})

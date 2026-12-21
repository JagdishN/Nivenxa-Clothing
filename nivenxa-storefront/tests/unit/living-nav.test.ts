import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activeFor, navFor, navHrefs, phoneBar, backFor, SHELL_TEXT } from '../../src/app/living/_ui/nav'

// The pages each role's menu offered before the redesign (the old top bar, AppNav.tsx), plus the pages added on purpose since (ADDED). Nothing else may appear or disappear.
const ADDED = { admin: ['/living/start'], treasurer: ['/living/start'], owner: [] as string[] } // step 2: Getting started
const STEP5 = ['/living/finance/approvals', '/living/finance/credits', '/living/finance/charges', '/living/finance/income', '/living/finance/deposits', '/living/finance/receipts', '/living/finance/history']
// step 4: automatic adjustments; step 5 (Group B): the money screens. Only with the financial module.
// step 7 (Group B): people and approvals, opening balances, audit history. Residents get people and approvals only (they may object to or confirm a recovery request).
const STEP7 = ['/living/finance/governance', '/living/finance/opening', '/living/finance/audit', '/living/finance/late-charges', '/living/finance/config']
const ADDED_FINANCE = { admin: ['/living/finance/adjustments', ...STEP5, ...STEP7], treasurer: ['/living/finance/adjustments', ...STEP5, ...STEP7], owner: ['/living/finance/governance', '/living/finance/claims'] } // R55 (package 7l): residents' own expense claims
const LEGACY = {
  admin: ['/living/home', '/living/billing', '/living/finance/billing', '/living/maintenance', '/living/water', '/living/bills', '/living/payments', '/living/billing/ledgers', '/living/finance/bank', '/living/finance/setup', '/living/finance/dashboard', '/living/statements', '/living/finance/reports', '/living/expenses', '/living/pending-works', '/living/service-providers', '/living/inventory', '/living/events', '/living/notices', '/living/meetings', '/living/requests', '/living/disputes', '/living/documents', '/living/setup', '/living/settings/slabs', '/living/settings/tankers'],
  treasurer: ['/living/home', '/living/billing', '/living/finance/billing', '/living/maintenance', '/living/bills', '/living/payments', '/living/billing/ledgers', '/living/finance/bank', '/living/finance/setup', '/living/finance/dashboard', '/living/statements', '/living/finance/reports', '/living/expenses', '/living/pending-works', '/living/service-providers', '/living/inventory', '/living/events', '/living/notices', '/living/meetings', '/living/requests', '/living/disputes', '/living/documents'],
  owner: ['/living/home', '/living/bill', '/living/my-payments', '/living/notices', '/living/meetings', '/living/statements', '/living/finance/reports', '/living/requests', '/living/documents', '/living/my-account', '/living/finance/notifications', '/living/my-flat'],
} as const
const FIN: Record<string, string> = { '/living/expenses': '/living/finance/expenses', '/living/maintenance': '/living/finance/maintenance', '/living/water': '/living/finance/water', '/living/payments': '/living/finance/payments', '/living/billing/ledgers': '/living/finance/ledger', '/living/my-account': '/living/finance/ledger', '/living/my-payments': '/living/finance/payments', '/living/bill': '/living/finance/my-bills' }

for (const role of ['admin', 'treasurer', 'owner'] as const) {
  for (const fm of [false, true]) {
    test(`${role} (finance module ${fm ? 'on' : 'off'}) is offered exactly the pages it had before`, () => {
      const want = [...new Set([...LEGACY[role], ...ADDED[role], ...(fm ? ADDED_FINANCE[role] : [])].map((h) => (fm ? FIN[h] ?? h : h)))].sort()
      assert.deepEqual(navHrefs(role, fm), want)
    })
  }
}
test('residents never see manager pages', () => {
  const hrefs = navHrefs('owner', true)
  for (const h of ['/living/finance/billing', '/living/finance/bank', '/living/finance/setup', '/living/finance/expenses', '/living/setup', '/living/bills']) assert.ok(!hrefs.includes(h), h)
})
test('every menu label exists in English, Telugu and Hindi with the same placeholders', () => {
  const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
  for (const [k, e] of Object.entries(SHELL_TEXT)) {
    for (const l of ['en', 'te', 'hi'] as const) assert.ok(e[l].trim(), `${k} ${l}`)
    assert.notEqual(e.te, e.en, `${k} te`); assert.notEqual(e.hi, e.en, `${k} hi`)
    assert.equal(ph(e.te), ph(e.en)); assert.equal(ph(e.hi), ph(e.en))
  }
  for (const role of ['admin', 'treasurer', 'owner'] as const) for (const a of navFor(role, true)) { assert.ok(SHELL_TEXT[a.key]); for (const x of a.items) assert.ok(SHELL_TEXT[x.key]) }
})
test('the phone bar shows the first four sections the role can open, then More', () => {
  for (const role of ['admin', 'treasurer', 'owner'] as const) for (const fm of [false, true]) {
    const areas = navFor(role, fm), bar = phoneBar(areas, role)
    assert.equal(bar.more, true)
    assert.deepEqual(bar.shown.map((a) => a.key), areas.slice(0, 4).map((a) => a.key))
  }
  assert.deepEqual(phoneBar(navFor('admin', true), 'admin').shown.map((a) => a.key), ['overview', 'billing', 'expenses', 'payments'])
})
test('a role with five sections or fewer has them all in the phone bar and no More', () => {
  const five = navFor('admin', true).slice(0, 5)
  assert.deepEqual(phoneBar(five, 'admin'), { shown: five, more: false })
})
test('one setting changes the order of the phone bar for a role; a section the role cannot open is skipped', () => {
  const areas = navFor('admin', true), bar = { places: 4, all: 5, order: { admin: ['payments', 'nothing'] } }
  assert.deepEqual(phoneBar(areas, 'admin', bar).shown.map((a) => a.key), ['payments', 'overview', 'billing', 'expenses'])
  assert.deepEqual(phoneBar(areas, 'treasurer', bar).shown.map((a) => a.key), ['overview', 'billing', 'expenses', 'payments'])
})
test('the back arrow leads to the section, or to the page a record belongs to; a main section has none', () => {
  const areas = navFor('admin', true)
  assert.equal(backFor(areas, '/living/home'), null)
  assert.equal(backFor(areas, '/living/finance/payments'), null)
  assert.equal(backFor(areas, '/living/finance/receipts'), '/living/finance/payments')
  assert.equal(backFor(areas, '/living/meetings/abc'), '/living/meetings')
  assert.equal(backFor(areas, '/living/apartments'), '/living/home')
})
test('the current page is found by the longest matching link', () => {
  const areas = navFor('admin', true)
  assert.deepEqual(activeFor(areas, '/living/home'), { area: 'overview', item: '/living/home' })
  assert.deepEqual(activeFor(areas, '/living/finance/ledger'), { area: 'payments', item: '/living/finance/ledger' })
  assert.deepEqual(activeFor(areas, '/living/billing'), { area: 'billing', item: '/living/billing' })
  assert.equal(activeFor(areas, '/living/expenses/123').area, null) // legacy page not in the finance menu: no area is falsely highlighted
  assert.equal(activeFor(areas, '/living/finance/expenses/abc').area, 'expenses')
  assert.equal(activeFor(areas, '/living/homework').area, null)
})

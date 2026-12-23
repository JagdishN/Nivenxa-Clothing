import { test } from 'node:test'
import assert from 'node:assert/strict'
import { navFor, navHrefs, navTitle, phoneBar, backFor, placeFor, SHELL_TEXT } from '../../src/app/living/_ui/nav'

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
const tabs = (role: 'admin' | 'treasurer' | 'owner', fm: boolean, area: string) => { const a = navFor(role, fm).find((x) => x.key === area)!; return { tabs: a.items.filter((x) => !x.more).map((x) => x.key), more: a.items.filter((x) => x.more).map((x) => x.key) } }
test('managers have the nine sections, in this order', () => {
  for (const role of ['admin', 'treasurer'] as const) for (const fm of [false, true]) assert.deepEqual(navFor(role, fm).map((a) => a.key), ['overview', 'billing', 'expenses', 'payments', 'reports', 'operations', 'community', 'documents', 'settings'])
})
test('each section has the tabs the owner chose, and the rest under More', () => {
  assert.deepEqual(tabs('admin', true, 'billing'), { tabs: ['monthlyBilling', 'water', 'maintenance', 'bills', 'billingOverview'], more: ['adjustments', 'lateCharges'] })
  assert.deepEqual(tabs('admin', true, 'payments'), { tabs: ['payments', 'receipts', 'approvals', 'ledgers', 'moneyHistory'], more: ['credits', 'charges', 'income', 'deposits', 'bank'] })
  assert.deepEqual(tabs('admin', true, 'settings'), { tabs: ['apartmentSetup', 'people', 'config', 'waterRates', 'tankers'], more: ['gettingStarted', 'financeSetup', 'opening', 'audit'] })
  assert.deepEqual(tabs('admin', true, 'reports'), { tabs: ['dashboard', 'statements', 'financialReports'], more: [] })
  assert.deepEqual(tabs('admin', true, 'operations'), { tabs: ['pendingWorks', 'providers', 'inventory'], more: [] })
  assert.deepEqual(tabs('admin', true, 'community'), { tabs: ['events', 'notices', 'meetings', 'requests', 'disputes'], more: [] })
})
test('a page the role is not offered is not a tab; a section left with only More pages shows them as tabs', () => {
  assert.deepEqual(tabs('treasurer', true, 'billing').tabs, ['monthlyBilling', 'maintenance', 'bills', 'billingOverview'])
  assert.deepEqual(tabs('treasurer', true, 'settings'), { tabs: ['people', 'config'], more: ['gettingStarted', 'financeSetup', 'opening', 'audit'] })
  assert.deepEqual(tabs('treasurer', false, 'settings'), { tabs: ['gettingStarted', 'financeSetup'], more: [] })
  assert.deepEqual(tabs('admin', false, 'payments'), { tabs: ['payments', 'ledgers'], more: ['bank'] })
  assert.deepEqual(tabs('owner', true, 'community'), { tabs: ['notices', 'meetings', 'requests', 'people'], more: [] })
  for (const role of ['admin', 'treasurer', 'owner'] as const) for (const fm of [false, true]) for (const a of navFor(role, fm)) assert.ok(a.items.filter((x) => !x.more).length <= 5, a.key)
})
test('a section opens the page it opened before', () => {
  assert.deepEqual(navFor('admin', true).map((a) => a.href), ['/living/home', '/living/finance/billing', '/living/finance/expenses', '/living/finance/payments', '/living/finance/dashboard', '/living/pending-works', '/living/events', '/living/documents', '/living/setup'])
  assert.equal(navFor('treasurer', true).at(-1)!.href, '/living/finance/setup')
})
const at = (role: 'admin' | 'treasurer' | 'owner', fm: boolean, path: string) => { const p = placeFor(role, fm, path); return [p.area, p.item, p.extra?.key ?? null] }
test('the current page is found by the longest matching link', () => {
  assert.deepEqual(at('admin', true, '/living/home'), ['overview', '/living/home', null])
  assert.deepEqual(at('admin', true, '/living/finance/ledger'), ['payments', '/living/finance/ledger', null])
  assert.deepEqual(at('admin', true, '/living/billing'), ['billing', '/living/billing', null])
  assert.deepEqual(at('admin', false, '/living/billing/ledgers/f1'), ['payments', '/living/billing/ledgers', null])
  assert.deepEqual(at('admin', true, '/living/homework'), [null, null, null])
  assert.deepEqual(at('admin', true, '/living/apartments'), [null, null, null])
})
test('an earlier address of a page belongs to the same section and tab as its new one, and the other way round', () => {
  assert.deepEqual(at('admin', true, '/living/expenses/123'), ['expenses', '/living/finance/expenses', null])
  assert.deepEqual(at('admin', true, '/living/billing/ledgers/f1'), ['payments', '/living/finance/ledger', null])
  assert.deepEqual(at('admin', true, '/living/payments/receipts/r1'), ['payments', '/living/finance/receipts', null])
  assert.deepEqual(at('admin', false, '/living/payments/receipts/r1'), ['payments', '/living/payments', null])
  assert.deepEqual(at('admin', false, '/living/finance/water'), ['billing', '/living/water', null])
  assert.deepEqual(at('admin', false, '/living/finance/ledger'), ['payments', '/living/billing/ledgers', null])
  assert.deepEqual(at('owner', false, '/living/finance/ledger'), ['accountHistory', '/living/my-account', null])
  assert.deepEqual(at('owner', true, '/living/payments/receipts/r1'), ['myPayments', '/living/finance/payments', null])
})
test('a page that is open without a menu entry still shows its section and its name', () => {
  assert.deepEqual(at('treasurer', true, '/living/finance/water'), ['billing', '/living/finance/water', 'water'])
  assert.deepEqual(at('admin', false, '/living/finance/my-bills'), ['billing', '/living/finance/my-bills', 'myBills'])
  assert.deepEqual(at('admin', true, '/living/finance/claims'), ['expenses', '/living/finance/claims', 'myClaims'])
  assert.deepEqual(at('admin', true, '/living/finance/notifications'), ['overview', '/living/finance/notifications', 'notifications'])
  assert.deepEqual(at('admin', false, '/living/activity'), ['overview', '/living/activity', 'overview'])
  assert.deepEqual(at('admin', false, '/living/finance/receipts'), ['payments', '/living/finance/receipts', 'receipts'])
  assert.deepEqual(at('owner', true, '/living/finance/receipts'), ['myPayments', '/living/finance/receipts', 'receipts'])
  assert.deepEqual(at('owner', true, '/living/finance/charges'), [null, null, null])
  assert.ok(!navHrefs('treasurer', true).includes('/living/finance/water'))
})
test('the back arrow leads to the section, or to the page a record belongs to; a main section has none', () => {
  assert.equal(backFor('admin', true, '/living/home'), null)
  assert.equal(backFor('admin', true, '/living/finance/payments'), null)
  assert.equal(backFor('admin', true, '/living/finance/receipts'), '/living/finance/payments')
  assert.equal(backFor('admin', true, '/living/meetings/abc'), '/living/meetings')
  assert.equal(backFor('admin', true, '/living/payments/receipts/r1'), '/living/finance/receipts')
  assert.equal(backFor('treasurer', true, '/living/finance/water'), '/living/finance/billing')
  assert.equal(backFor('admin', true, '/living/apartments'), '/living/home')
})
test('the title of a page is the name of its tab', () => {
  assert.equal(navTitle('en', 'financeSetup'), 'Setup and facilities'); assert.equal(navTitle('hi', 'financeSetup'), SHELL_TEXT.financeSetup.hi)
})

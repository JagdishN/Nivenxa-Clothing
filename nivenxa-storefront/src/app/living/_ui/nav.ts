// The Living navigation model: the sections of the left menu, the tabs of each section, and where a page belongs (pure data, tested in tests/unit/living-nav.test.ts).
// Each role sees exactly the pages it saw before the redesign: the server still decides what each page shows; the menu never offers a page a role could not open before.
import type { LivingRole } from '@/lib/living/types'
import type { Lang } from '@/lib/living/i18n-shared'
import type { IconName } from './Icon'

export type NavKey =
  | 'overview' | 'home' | 'billing' | 'billingOverview' | 'monthlyBilling' | 'maintenance' | 'water' | 'bills' | 'expenses' | 'payments' | 'myPayments' | 'ledgers'
  | 'accountHistory' | 'bank' | 'reports' | 'dashboard' | 'statements' | 'financialReports' | 'operations' | 'pendingWorks' | 'providers' | 'inventory' | 'community'
  | 'events' | 'notices' | 'meetings' | 'requests' | 'disputes' | 'documents' | 'settings' | 'apartmentSetup' | 'financeSetup' | 'waterRates' | 'tankers' | 'myBills'
  | 'more' | 'notifications' | 'myFlat' | 'gettingStarted' | 'adjustments' | 'credits' | 'charges' | 'income' | 'deposits' | 'receipts' | 'moneyHistory' | 'approvals'
  | 'people' | 'opening' | 'audit' | 'lateCharges' | 'config' | 'myClaims'
/** The icon of each page on the tabs of its section (docs/living-ui-rules.md, Tabs of a section). Every key has one, so a new page cannot appear without an icon. */
export const TAB_ICON: Record<NavKey, IconName> = {
  overview: 'home', home: 'home', billing: 'receipt', monthlyBilling: 'checklist', water: 'drop', maintenance: 'wrench', bills: 'receipt', billingOverview: 'chart', myBills: 'receipt',
  adjustments: 'calculator', lateCharges: 'percent', expenses: 'wallet', myClaims: 'wallet', payments: 'card', myPayments: 'card', receipts: 'receipt', approvals: 'check', ledgers: 'book',
  moneyHistory: 'history', accountHistory: 'history', credits: 'wallet', charges: 'plus', income: 'bank', deposits: 'bank', bank: 'bank', reports: 'chart', dashboard: 'grid',
  statements: 'file', financialReports: 'chart', operations: 'wrench', pendingWorks: 'wrench', providers: 'phone', inventory: 'box', community: 'users', events: 'calendar',
  notices: 'megaphone', meetings: 'chat', requests: 'message', disputes: 'scales', documents: 'folder', settings: 'settings', apartmentSetup: 'building', people: 'users', config: 'sliders',
  waterRates: 'drop', tankers: 'truck', gettingStarted: 'checklist', financeSetup: 'settings', opening: 'calendar', audit: 'search', notifications: 'bell', myFlat: 'building', more: 'more',
}
/** A page of a section. `more`: it is under "More" at the end of the section's row of tabs. */
export interface NavItem { key: NavKey; href: string; more?: true }
export interface NavArea { key: NavKey; icon: IconName; href: string; items: NavItem[] }

const i = (key: NavKey, href: string): NavItem => ({ key, href })
const m = (key: NavKey, href: string): NavItem => ({ key, href, more: true })
const managerAreas = (admin: boolean): NavArea[] => [
  { key: 'overview', icon: 'home', href: '/living/home', items: [] },
  { key: 'billing', icon: 'receipt', href: '/living/finance/billing', items: [i('monthlyBilling', '/living/finance/billing'), ...(admin ? [i('water', '/living/water')] : []), i('maintenance', '/living/maintenance'), i('bills', '/living/bills'), i('billingOverview', '/living/billing'),
    m('adjustments', '/living/finance/adjustments'), m('lateCharges', '/living/finance/late-charges')] },
  { key: 'expenses', icon: 'wallet', href: '/living/expenses', items: [] },
  { key: 'payments', icon: 'card', href: '/living/payments', items: [i('payments', '/living/payments'), i('receipts', '/living/finance/receipts'), i('approvals', '/living/finance/approvals'), i('ledgers', '/living/billing/ledgers'), i('moneyHistory', '/living/finance/history'),
    m('credits', '/living/finance/credits'), m('charges', '/living/finance/charges'), m('income', '/living/finance/income'), m('deposits', '/living/finance/deposits'), m('bank', '/living/finance/bank')] },
  { key: 'reports', icon: 'chart', href: '/living/finance/dashboard', items: [i('dashboard', '/living/finance/dashboard'), i('statements', '/living/statements'), i('financialReports', '/living/finance/reports')] },
  { key: 'operations', icon: 'wrench', href: '/living/pending-works', items: [i('pendingWorks', '/living/pending-works'), i('providers', '/living/service-providers'), i('inventory', '/living/inventory')] },
  { key: 'community', icon: 'users', href: '/living/events', items: [i('events', '/living/events'), i('notices', '/living/notices'), i('meetings', '/living/meetings'), i('requests', '/living/requests'), i('disputes', '/living/disputes')] },
  { key: 'documents', icon: 'folder', href: '/living/documents', items: [] },
  { key: 'settings', icon: 'settings', href: admin ? '/living/setup' : '/living/finance/setup', items: [...(admin ? [i('apartmentSetup', '/living/setup')] : []), i('people', '/living/finance/governance'), i('config', '/living/finance/config'), ...(admin ? [i('waterRates', '/living/settings/slabs'), i('tankers', '/living/settings/tankers')] : []),
    m('gettingStarted', '/living/start'), m('financeSetup', '/living/finance/setup'), m('opening', '/living/finance/opening'), m('audit', '/living/finance/audit')] },
]
// A resident's menu is short and in their words ("My bills", "Account history"); "ledger" never appears.
const ownerAreas: NavArea[] = [
  { key: 'home', icon: 'home', href: '/living/home', items: [] },
  { key: 'myBills', icon: 'receipt', href: '/living/bill', items: [] },
  { key: 'myPayments', icon: 'card', href: '/living/my-payments', items: [] },
  { key: 'accountHistory', icon: 'history', href: '/living/my-account', items: [] },
  // R55 (package 7l): the resident's own expense claims; only with the financial module
  { key: 'myClaims', icon: 'wallet', href: '/living/finance/claims', items: [] },
  { key: 'community', icon: 'users', href: '/living/notices', items: [i('notices', '/living/notices'), i('meetings', '/living/meetings'), i('requests', '/living/requests'), i('people', '/living/finance/governance')] },
  { key: 'reports', icon: 'chart', href: '/living/statements', items: [i('statements', '/living/statements'), i('financialReports', '/living/finance/reports')] },
  { key: 'documents', icon: 'folder', href: '/living/documents', items: [] },
  { key: 'notifications', icon: 'bell', href: '/living/finance/notifications', items: [] },
  { key: 'myFlat', icon: 'building', href: '/living/my-flat', items: [] },
]
// Where the financial module is on, the legacy billing pages are replaced by the finance screens.
export const FINANCE_HREF: Record<string, string> = { '/living/expenses': '/living/finance/expenses', '/living/maintenance': '/living/finance/maintenance', '/living/water': '/living/finance/water', '/living/payments': '/living/finance/payments', '/living/billing/ledgers': '/living/finance/ledger', '/living/my-account': '/living/finance/ledger', '/living/my-payments': '/living/finance/payments', '/living/bill': '/living/finance/my-bills' }
const FINANCE_ONLY = new Set(['/living/finance/claims', '/living/finance/adjustments', '/living/finance/approvals', '/living/finance/credits', '/living/finance/charges', '/living/finance/income', '/living/finance/deposits', '/living/finance/receipts', '/living/finance/history', '/living/finance/governance', '/living/finance/opening', '/living/finance/audit', '/living/finance/late-charges', '/living/finance/config'])
const fin = (h: string, on: boolean) => (on ? FINANCE_HREF[h] ?? h : h)

const areasOf = (role: LivingRole) => (role === 'owner' ? ownerAreas : managerAreas(role === 'admin'))
export function navFor(role: LivingRole, financeModule: boolean): NavArea[] {
  // Pages that exist only in the new financial module are left out of the menu when it is off.
  const only = (x: NavItem) => financeModule || !FINANCE_ONLY.has(x.href)
  return areasOf(role).filter((a) => financeModule || !FINANCE_ONLY.has(a.href)).map((a) => {
    const items = a.items.filter(only).map((x) => ({ ...x, href: fin(x.href, financeModule) }))
    // a "More" with nothing before it is no help: those pages are then the tabs
    return { ...a, href: fin(a.href, financeModule), items: items.some((x) => !x.more) ? items : items.map(({ key, href }) => ({ key, href })) }
  })
}
/** Every page a role's menu offers. */
export const navHrefs = (role: LivingRole, financeModule: boolean): string[] => [...new Set(navFor(role, financeModule).flatMap((a) => [a.href, ...a.items.map((x) => x.href)]))].sort()
/** Shorter words for the phone bar, where each label has about 75 px. */
export const PHONE_LABEL: Partial<Record<NavKey, ShellKey>> = { myPayments: 'payments', accountHistory: 'historyShort', billing: 'bills' }
/** Remembers whether the menu is collapsed. Kept here and not in AppShell: the server reads it too, and a server file cannot read a value from a 'use client' file. */
export const NAV_COOKIE = 'nx_living_nav'
/**
 * The phone bar. `places` sections and "More", or all of them when a role has at most `all` (then it needs no "More"). The sections come in menu order; to start a role's bar with others,
 * name them here, for example order: { owner: ['overview', 'payments'] } (a section the role cannot open is skipped).
 */
export const PHONE_BAR: { places: number; all: number; order: Partial<Record<LivingRole, string[]>> } = { places: 4, all: 5, order: {} }
export function phoneBar(areas: NavArea[], role: LivingRole, bar = PHONE_BAR): { shown: NavArea[]; more: boolean } {
  if (areas.length <= bar.all) return { shown: areas, more: false }
  const first = (bar.order[role] ?? []).flatMap((k) => areas.filter((a) => a.key === k))
  return { shown: [...first, ...areas.filter((a) => !first.includes(a))].slice(0, bar.places), more: true }
}

const match = (path: string, href: string) => (href === '/living/home' ? path === href : path === href || path.startsWith(href + '/'))
const hrefsOf = (a: NavArea) => [a.href, ...a.items.map((x) => x.href)]

// Pages a role can open without a menu entry (from a link on a page, or by address), and the section they belong to.
const UNLISTED: Record<'manager' | 'owner', { area: NavKey; page: NavItem }[]> = {
  manager: [{ area: 'billing', page: i('water', '/living/finance/water') }, { area: 'billing', page: i('myBills', '/living/finance/my-bills') }, { area: 'expenses', page: i('myClaims', '/living/finance/claims') }, { area: 'overview', page: i('notifications', '/living/finance/notifications') }, { area: 'overview', page: i('overview', '/living/activity') }],
  owner: [{ area: 'myPayments', page: i('receipts', '/living/finance/receipts') }, { area: 'myPayments', page: i('moneyHistory', '/living/finance/history') }, { area: 'accountHistory', page: i('credits', '/living/finance/credits') }, { area: 'reports', page: i('expenses', '/living/finance/expenses') }],
}
/** The address a page has in this apartment's menu: the earlier and the newer address of one page are the same place. */
function inMenu(role: LivingRole, financeModule: boolean, path: string): string {
  const owner = role === 'owner'
  if (match(path, '/living/payments/receipts')) return owner ? fin('/living/my-payments', financeModule) : financeModule ? '/living/finance/receipts' : '/living/payments'
  for (const [earlier, newer] of Object.entries(FINANCE_HREF)) {
    if (financeModule) { if (match(path, earlier)) return newer + path.slice(earlier.length) }
    // two earlier pages can share a newer one (a resident's and a manager's): take this role's
    else if (match(path, newer) && areasOf(role).some((a) => hrefsOf(a).includes(earlier))) return earlier + path.slice(newer.length)
  }
  return path
}
/** Where the reader is: the section, the page in it (the longest matching link wins, so "/living/billing/ledgers" is Payments, not Billing), and `extra` when that page has no menu entry. */
export function placeFor(role: LivingRole, financeModule: boolean, path: string): { area: NavKey | null; item: string | null; extra: NavItem | null } {
  const at = inMenu(role, financeModule, path)
  let best: { area: NavKey; href: string; extra: NavItem | null } | null = null
  const see = (area: NavKey, href: string, extra: NavItem | null) => { if (match(at, href) && (!best || href.length > best.href.length)) best = { area, href, extra } }
  for (const a of navFor(role, financeModule)) for (const href of hrefsOf(a)) see(a.key, href, null)
  // a page of the financial module opened by its address in an apartment without the module: it only says so, in its own section
  if (!financeModule) for (const a of areasOf(role)) for (const x of a.items) if (FINANCE_ONLY.has(x.href)) see(a.key, x.href, { key: x.key, href: x.href })
  for (const u of UNLISTED[role === 'owner' ? 'owner' : 'manager']) see(u.area, u.page.href, u.page)
  const found = best as { area: NavKey; href: string; extra: NavItem | null } | null
  return { area: found?.area ?? null, item: found?.href ?? null, extra: found?.extra ?? null }
}
/** Where the phone's back arrow leads: from a page inside a section to that section, from anything deeper to the page it belongs to. Null on a main section (no arrow). */
export function backFor(role: LivingRole, financeModule: boolean, path: string): string | null {
  const areas = navFor(role, financeModule)
  if (areas.some((a) => a.href === path)) return null
  const { area, item } = placeFor(role, financeModule, path)
  if (!area || !item) return '/living/home'
  return item === path ? areas.find((a) => a.key === area)!.href : item
}
// The pages that show one month (?month=2026-12) in the newer Monthly billing.
const MONTHLY = new Set(['/living/finance/billing', '/living/finance/water', '/living/finance/maintenance', '/living/bills', '/living/billing'])
/** The address of a section's page with the month the reader has chosen, when both this page and that one have a month; otherwise the address as it is. */
export const withMonth = (href: string, path: string, month: string | null): string => (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && MONTHLY.has(path) && MONTHLY.has(href) ? `${href}?month=${month}` : href)
/** Pages whose main content is a wide table get a wider content area (1440 instead of 1200 px). */
const WIDE = ['/living/bills', '/living/billing/ledgers', '/living/maintenance', '/living/water', '/living/statements', '/living/finance/billing', '/living/finance/ledger', '/living/finance/water', '/living/finance/history', '/living/finance/reports']
export const isWide = (path: string): boolean => WIDE.some((h) => match(path, h))

type Entry = Record<Lang, string>
export const SHELL_TEXT = {
  overview: { en: 'Overview', te: 'సారాంశం', hi: 'सारांश' },
  home: { en: 'Home', te: 'హోమ్', hi: 'होम' },
  billing: { en: 'Monthly billing', te: 'నెలవారీ బిల్లింగ్', hi: 'मासिक बिलिंग' },
  monthlyBilling: { en: 'Prepare bills', te: 'బిల్లులు సిద్ధం చేయండి', hi: 'बिल तैयार करें' },
  billingOverview: { en: 'Billing summary', te: 'బిల్లింగ్ సారాంశం', hi: 'बिलिंग सारांश' },
  maintenance: { en: 'Maintenance', te: 'నిర్వహణ', hi: 'रखरखाव' },
  water: { en: 'Water', te: 'నీరు', hi: 'पानी' },
  bills: { en: 'Bills', te: 'బిల్లులు', hi: 'बिल' },
  expenses: { en: 'Expenses', te: 'ఖర్చులు', hi: 'ख़र्च' },
  payments: { en: 'Payments', te: 'చెల్లింపులు', hi: 'भुगतान' },
  myPayments: { en: 'My payments', te: 'నా చెల్లింపులు', hi: 'मेरे भुगतान' },
  ledgers: { en: 'Flat accounts', te: 'ఫ్లాట్ ఖాతాలు', hi: 'फ़्लैट खाते' },
  accountHistory: { en: 'Account history', te: 'ఖాతా చరిత్ర', hi: 'खाते का इतिहास' },
  bank: { en: 'Bank matching', te: 'బ్యాంక్ సరిపోల్చడం', hi: 'बैंक मिलान' },
  reports: { en: 'Reports', te: 'నివేదికలు', hi: 'रिपोर्ट' },
  dashboard: { en: 'Money at a glance', te: 'డబ్బు ఒక్క చూపులో', hi: 'पैसे की झलक' },
  statements: { en: 'Financial statements', te: 'ఆర్థిక నివేదికలు', hi: 'वित्तीय विवरण' },
  financialReports: { en: 'Detailed reports', te: 'వివరమైన నివేదికలు', hi: 'विस्तृत रिपोर्ट' },
  operations: { en: 'Operations', te: 'నిర్వహణ పనులు', hi: 'संचालन' },
  pendingWorks: { en: 'Pending works', te: 'పెండింగ్ పనులు', hi: 'बाक़ी काम' },
  providers: { en: 'Service providers', te: 'సేవా ప్రదాతలు', hi: 'सेवा प्रदाता' },
  inventory: { en: 'Inventory', te: 'సామగ్రి', hi: 'सामान' },
  community: { en: 'Community', te: 'సమాజం', hi: 'समुदाय' },
  events: { en: 'Events', te: 'కార్యక్రమాలు', hi: 'कार्यक्रम' },
  notices: { en: 'Notices', te: 'ప్రకటనలు', hi: 'सूचनाएँ' },
  meetings: { en: 'Meetings', te: 'సమావేశాలు', hi: 'बैठकें' },
  requests: { en: 'Requests', te: 'అభ్యర్థనలు', hi: 'अनुरोध' },
  disputes: { en: 'Reading disputes', te: 'రీడింగ్ వివాదాలు', hi: 'रीडिंग विवाद' },
  documents: { en: 'Documents', te: 'పత్రాలు', hi: 'दस्तावेज़' },
  settings: { en: 'Configuration', te: 'అమరికలు', hi: 'सेटिंग्स' },
  gettingStarted: { en: 'Getting started', te: 'ప్రారంభం', hi: 'शुरुआत' },
  adjustments: { en: 'Automatic adjustments', te: 'స్వయంచాలక సర్దుబాట్లు', hi: 'अपने-आप समायोजन' },
  credits: { en: 'Advances and money owed', te: 'ముందస్తులు, రావలసినవి', hi: 'अग्रिम और देय राशि' },
  charges: { en: 'Charge adjustments', te: 'ఛార్జీ సర్దుబాట్లు', hi: 'शुल्क समायोजन' },
  income: { en: 'Other income and transfers', te: 'ఇతర ఆదాయం, బదిలీలు', hi: 'अन्य आय और स्थानांतरण' },
  deposits: { en: 'Refundable deposits', te: 'తిరిగి ఇచ్చే డిపాజిట్లు', hi: 'वापसी योग्य जमा' },
  receipts: { en: 'Receipts', te: 'రసీదులు', hi: 'रसीदें' },
  moneyHistory: { en: 'Transaction history', te: 'లావాదేవీల చరిత్ర', hi: 'लेन-देन का इतिहास' },
  approvals: { en: 'Approvals', te: 'ఆమోదాలు', hi: 'स्वीकृतियाँ' },
  apartmentSetup: { en: 'Apartment setup', te: 'అపార్ట్‌మెంట్ అమరిక', hi: 'अपार्टमेंट सेटअप' },
  people: { en: 'People and approvals', te: 'వ్యక్తులు మరియు ఆమోదాలు', hi: 'लोग और मंज़ूरियाँ' },
  opening: { en: 'Opening balances', te: 'ప్రారంభ నిల్వలు', hi: 'शुरुआती शेष' },
  config: { en: 'Billing and approval settings', te: 'బిల్లింగ్, ఆమోద అమరికలు', hi: 'बिलिंग और मंज़ूरी सेटिंग' },
  lateCharges: { en: 'Late charges and disputes', te: 'ఆలస్య రుసుములు, వివాదాలు', hi: 'देर शुल्क और विवाद' },
  audit: { en: 'Audit history', te: 'ఆడిట్ చరిత్ర', hi: 'ऑडिट इतिहास' },
  financeSetup: { en: 'Setup and facilities', te: 'అమరిక మరియు సౌకర్యాలు', hi: 'सेटअप और सुविधाएँ' },
  waterRates: { en: 'Water rates', te: 'నీటి ధరలు', hi: 'पानी की दरें' },
  tankers: { en: 'Tanker rates', te: 'ట్యాంకర్ ధరలు', hi: 'टैंकर दरें' },
  myBills: { en: 'My bills', te: 'నా బిల్లులు', hi: 'मेरे बिल' },
  myClaims: { en: 'My expense claims', te: 'నా ఖర్చు క్లెయిమ్‌లు', hi: 'मेरे ख़र्च के दावे' },
  historyShort: { en: 'History', te: 'చరిత్ర', hi: 'इतिहास' },
  more: { en: 'More', te: 'మరిన్ని', hi: 'और' },
  notifications: { en: 'Notifications', te: 'నోటిఫికేషన్లు', hi: 'सूचनाएँ (अलर्ट)' },
  myFlat: { en: 'My flat', te: 'నా ఫ్లాట్', hi: 'मेरा फ़्लैट' },
  // shell
  mainMenu: { en: 'Main menu', te: 'ప్రధాన మెను', hi: 'मुख्य मेन्यू' },
  pagesIn: { en: 'Pages in {area}', te: '{area} లోని పేజీలు', hi: '{area} के पेज' },
  skip: { en: 'Skip to the main content', te: 'ప్రధాన భాగానికి వెళ్ళండి', hi: 'मुख्य सामग्री पर जाएँ' },
  collapse: { en: 'Collapse menu', te: 'మెను చిన్నది చేయండి', hi: 'मेन्यू छोटा करें' },
  expand: { en: 'Expand menu', te: 'మెను పెద్దది చేయండి', hi: 'मेन्यू बड़ा करें' },
  account: { en: 'Account', te: 'ఖాతా', hi: 'खाता' },
  feedback: { en: 'Send feedback', te: 'అభిప్రాయం పంపండి', hi: 'सुझाव भेजें' },
  yourApartments: { en: 'Your apartments', te: 'మీ అపార్ట్‌మెంట్‌లు', hi: 'आपके अपार्टमेंट' },
  apartmentSwitchAria: { en: 'Current apartment: {name}, as {role}. Switch apartment or join another', te: 'ప్రస్తుత అపార్ట్‌మెంట్: {name}, {role} గా. అపార్ట్‌మెంట్ మార్చండి లేదా మరొకదానిలో చేరండి', hi: 'वर्तमान अपार्टमेंट: {name}, {role} के रूप में। अपार्टमेंट बदलें या किसी दूसरे से जुड़ें' },
  terms: { en: 'Terms', te: 'నిబంధనలు', hi: 'शर्तें' },
  privacy: { en: 'Privacy', te: 'గోప్యత', hi: 'गोपनीयता' },
  signOut: { en: 'Sign out', te: 'లాగ్ అవుట్', hi: 'साइन आउट' },
  back: { en: 'Back', te: 'వెనుకకు', hi: 'वापस' },
  accountAs: { en: 'Account, signed in as {role}', te: 'ఖాతా, {role} గా లాగిన్ అయ్యారు', hi: 'खाता, {role} के रूप में साइन इन' },
  close: { en: 'Close', te: 'మూసివేయండి', hi: 'बंद करें' },
  language: { en: 'Language', te: 'భాష', hi: 'भाषा' },
  roleAdmin: { en: 'Administrator', te: 'నిర్వాహకులు', hi: 'प्रशासक' },
  roleTreasurer: { en: 'Treasurer', te: 'కోశాధికారి', hi: 'कोषाध्यक्ष' },
  roleOwner: { en: 'Resident', te: 'నివాసి', hi: 'निवासी' },
} satisfies Record<string, Entry>
export type ShellKey = keyof typeof SHELL_TEXT
/** The title of a page: always the same words as its tab or menu entry. */
export const navTitle = (lang: Lang, key: ShellKey): string => SHELL_TEXT[key][lang]
export const shellT = (lang: Lang) => (key: ShellKey, vars: Record<string, string> = {}) => SHELL_TEXT[key][lang].replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m)
export const ROLE_KEY: Record<LivingRole, ShellKey> = { admin: 'roleAdmin', treasurer: 'roleTreasurer', owner: 'roleOwner' }

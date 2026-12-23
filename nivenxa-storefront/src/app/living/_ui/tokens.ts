import type { CSSProperties } from 'react'

// The Living web colours (docs/living-ui-rules.md). Each colour is defined once, here, with a name that says what it is for and a plain value, so that the mobile app can adopt the
// same list later. The shared package @nivenxa/brand-tokens still belongs to the mobile app and is not used for these.
export const LIVING_TOKENS = {
  primary: '#316977', primaryHover: '#285763', primaryPressed: '#204751', onPrimary: '#FFFFFF', focus: '#316977',
  text: '#4E2A3F', heading: '#4E2A3F', textSecondary: '#6B6560', textMuted: '#6B6560',
  background: '#F4F2EF', surface: '#FFFFFF', menu: '#ECE9E5', track: '#ECE9E5', hover: '#F8F6F3', border: '#E4E0DA', inputBorder: '#8C857E',
  line: '#EFECE8', tile: '#F7F5F2',
  switchOn: '#316977', switchOff: '#CFC9C1',   // the quiet switch (the Compare switch of Detailed reports, owner review 10c): Peacock on, light grey off, a white knob
  current: '#316977', onCurrent: '#FFFFFF', currentSoft: '#E3EDEF',   // the selected menu item, the current tab and step, the chosen row of a list
  active: '#4E2A3F', onActive: '#FFFFFF', selected: '#EDE4E9', onSelected: '#4E2A3F',
  avatar: '#804868', onAvatar: '#FFFFFF', tag: '#70405C', tagSoft: '#F3E8EE',
  disabledBackground: '#ECE9E5', disabledText: '#6B6560',
  success: '#3F6B3A', successSoft: '#EAF1E6', warning: '#85560F', warningSoft: '#FAF0DC', error: '#A3362B', errorSoft: '#F9E9E6', information: '#5F5A55', informationSoft: '#ECE9E5',
  // amounts in tiles (money.ts): the tile, its label and the amount
  moneyHaveSoft: '#E6F1E1', moneyHaveLabel: '#3F6B3A', moneyHave: '#2F5A2B', moneyDueSoft: '#FAE6E3', moneyDue: '#A3362B', moneyAdvanceSoft: '#E6EAF6', moneyAdvanceLabel: '#3E4C7A', moneyAdvance: '#36446F',
  moneyCollectSoft: '#EBF2F4', moneyCollectLabel: '#4A5A5E', moneyCollect: '#4E2A3F', moneyNoneSoft: '#F7F5F2', moneyNoneLabel: '#6B6560', moneyNone: '#4E2A3F',
  // subject icons only, never amounts, card backgrounds or status
  subjectBilling: '#316977', subjectBillingSoft: '#E3EDEF', subjectMoney: '#804868', subjectMoneySoft: '#F3E8EE', subjectApproval: '#6B4A32', subjectApprovalSoft: '#F2EAE2',
  subjectWater: '#3E4C7A', subjectWaterSoft: '#E8EBF4', subjectOther: '#5F5A55', subjectOtherSoft: '#ECE9E5',
  chart1: '#4E2A3F', chart2: '#316977', chart3: '#8C857E',
  scrim: '#4E2A3F73', shadow: '#4E2A3F29', tint: '#4E2A3F0D', shadowCard: '0 1px 2px #4E2A3F0D, 0 6px 20px #4E2A3F0F',
  tabHover: '#FFFFFF99', shadowTab: '0 1px 2px #4E2A3F0F, 0 4px 12px #4E2A3F1A',   // the section tabs: hover is white at 60%; the current tab's shadow (6% and 10% Deep Jamun)
} as const

/** Spacing, in pixels (docs/living-ui-rules.md, Spacing). Applied by the shared Page, Section and Card components and the shared form and table styles, never by a single page. */
export const LIVING_SPACE = {
  page: 24, pagePhone: 16,             // around the content
  section: 16,                         // between cards and sections
  card: 16,                            // inside a card
  heading: 12,                         // heading to content
  field: 16, label: 8, button: 8,      // between fields, label to field, between buttons
  cellBlock: 12, cellInline: 16,       // table cells: above and below, at the sides
} as const
/** Corners, in pixels: a white card, an amount tile, the tile of a row, and a list that opens from a button. */
export const LIVING_RADIUS = { card: 20, tile: 14, row: 12, list: 16 } as const
/** The widest the content gets, in pixels: a normal page, and a page with a wide table. */
export const LIVING_WIDTH = { page: 1200, wide: 1440 } as const

/** Smallest touch target, in pixels. */
export const MIN_TARGET = 44

const kebab = (s: string) => s.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase()
/** The same values as CSS variables (--nx-primary, --nx-text-secondary, …) for every Living page, public and member. */
export const LIVING_VARS = {
  ...Object.fromEntries(Object.entries(LIVING_TOKENS).map(([k, v]) => ['--nx-' + kebab(k), v])),
  ...Object.fromEntries(Object.entries(LIVING_SPACE).map(([k, v]) => ['--nx-space-' + kebab(k), `${v}px`])),
  ...Object.fromEntries(Object.entries(LIVING_WIDTH).map(([k, v]) => ['--nx-width-' + k, `${v}px`])),
  ...Object.fromEntries(Object.entries(LIVING_RADIUS).map(([k, v]) => ['--nx-radius-' + k, `${v}px`])),
  '--nx-min-target': `${MIN_TARGET}px`,
} as CSSProperties

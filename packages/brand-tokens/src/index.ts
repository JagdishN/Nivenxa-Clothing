// Approved NIVENXA brand tokens. Values are copied from the web design tokens (src/app/globals.css and the Living and Chess theme files).
// The logo and monogram artwork are NOT part of this package and must not be redrawn: use the approved image assets.
export const brand = {
  color: {
    bgPrimary: '#F2EDE6', bgSecondary: '#EDEAE4', textPrimary: '#1A1A1A', textMuted: '#888888', textHint: '#BBBBBB',
    border: 'rgba(0,0,0,0.10)', borderLight: 'rgba(0,0,0,0.06)',
    ctaForest: '#1C2E1E', ctaTerracotta: '#C47A4E', ctaText: '#FFFFFF',
  },
  space: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  radius: { sm: 6, md: 10, lg: 16 },
  /** Minimum touch target (accessibility): 44 x 44 points. */
  hit: { minTarget: 44 },
  font: { base: 16, small: 14, title: 22 },
} as const

/** Application-specific accents (values from LivingTheme.module.scss and ChessTheme.module.scss). */
export const accents = {
  living: {
    paper: '#f7f5ef', paperRaised: '#ffffff', rule: '#ded7c4', ink: '#2b2620', inkSoft: '#6b6355', inkFaint: '#9c9483',
    water: '#2c6e7a', waterSoft: '#e2eff0', brass: '#a5722c', brassSoft: '#f5ebda', flag: '#a1402f', flagSoft: '#f6e6e1', ok: '#3f7a4e', okSoft: '#e5f0e6',
  },
  chess: { purple: '#5B2E91', purpleDeep: '#4B247A', deep: '#1F1B3A', gold: '#D6A85F', lavenderBg: '#E9D7F7', success: '#5E8C6A', danger: '#B3543F' },
} as const

export type Brand = typeof brand
export type AppAccent = keyof typeof accents

function channel(hex: string, i: number): number {
  const v = parseInt(hex.replace('#', '').slice(i, i + 2), 16) / 255
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}
/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 2) + 0.0722 * channel(hex, 4)
}
/** WCAG contrast ratio of two #rrggbb colours (1 to 21). AA for normal text needs 4.5. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// ───────────────────────────── Approved brand palette (single source of truth) ─────────────────────────────
// Web CSS variables (cssVariables) and mobile theme objects are both derived from these definitions. Do not copy hex values into components: use a semantic token.
export const palette = {
  parent: { signatureJamun: '#804868', deepJamun: '#4E2A3F', warmIvory: '#F5F0E6', softJamun: '#F5EDF2' },
  living: { peacock: '#316977', peacockHover: '#26535E', deepPeacock: '#214650', softPeacock: '#EEF5F7' },
  apps: { studio: '#804868', essentials: '#8A5D55', living: '#316977', chess: '#6B4A32', technologies: '#3E4C7A', greens: '#5E6B45' },
  common: {
    textPrimary: '#4E2A3F', textSecondary: '#625C60', textMuted: '#6B6268', surface: '#FFFFFF', background: '#F5F0E6', border: '#E4DFE1', inputBorder: '#93858D',
    disabledBackground: '#E8E5E3', disabledText: '#6B6268',
  },
  semantic: { success: '#15803D', error: '#B42318', warning: '#A16207', information: '#2563EB', neutral: '#64748B' },
} as const

/** Semantic tokens for NIVENXA Living (what components should reference). */
export const livingTheme = {
  text: palette.common.textPrimary, textSecondary: palette.common.textSecondary, textMuted: palette.common.textMuted,
  heading: palette.living.deepPeacock, nav: palette.living.deepPeacock,
  primary: palette.living.peacock, primaryHover: palette.living.peacockHover, onPrimary: palette.common.surface, accentSoft: palette.living.softPeacock,
  surface: palette.common.surface, background: palette.common.background, border: palette.common.border, inputBorder: palette.common.inputBorder,
  disabledBackground: palette.common.disabledBackground, disabledText: palette.common.disabledText,
  success: palette.semantic.success, error: palette.semantic.error, warning: palette.semantic.warning, information: palette.semantic.information, neutral: palette.semantic.neutral,
  minTarget: 44,
} as const

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())
/** CSS custom properties for a theme, e.g. { '--nx-primary': '#316977', ... }. Web derives its variables from the same definitions as mobile. */
export function cssVariables(theme: Record<string, string | number> = livingTheme, prefix = '--nx-'): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(theme)) out[prefix + kebab(k)] = typeof v === 'number' ? `${v}px` : v
  return out
}

/** The contrast pairs the Living interface relies on, with the WCAG threshold each must meet (4.5 text, 3 for non-text UI such as input borders). */
export const livingContrastPairs: { name: string; fg: string; bg: string; min: number }[] = [
  { name: 'primary text on white', fg: livingTheme.text, bg: livingTheme.surface, min: 4.5 },
  { name: 'primary text on warm background', fg: livingTheme.text, bg: livingTheme.background, min: 4.5 },
  { name: 'secondary text on white', fg: livingTheme.textSecondary, bg: livingTheme.surface, min: 4.5 },
  { name: 'secondary text on warm background', fg: livingTheme.textSecondary, bg: livingTheme.background, min: 4.5 },
  { name: 'muted text on white', fg: livingTheme.textMuted, bg: livingTheme.surface, min: 4.5 },
  { name: 'muted text on warm background', fg: livingTheme.textMuted, bg: livingTheme.background, min: 4.5 },
  { name: 'muted text on soft peacock', fg: livingTheme.textMuted, bg: livingTheme.accentSoft, min: 4.5 },
  { name: 'white on Living Peacock (primary button)', fg: livingTheme.onPrimary, bg: livingTheme.primary, min: 4.5 },
  { name: 'white on Peacock hover', fg: livingTheme.onPrimary, bg: livingTheme.primaryHover, min: 4.5 },
  { name: 'Living Peacock text/link on white', fg: livingTheme.primary, bg: livingTheme.surface, min: 4.5 },
  { name: 'Living Peacock text on soft peacock', fg: livingTheme.primary, bg: livingTheme.accentSoft, min: 4.5 },
  { name: 'Deep Peacock heading on white', fg: livingTheme.heading, bg: livingTheme.surface, min: 4.5 },
  { name: 'Deep Peacock heading on warm background', fg: livingTheme.heading, bg: livingTheme.background, min: 4.5 },
  { name: 'Deep Peacock navigation on soft peacock', fg: livingTheme.nav, bg: livingTheme.accentSoft, min: 4.5 },
  { name: 'input border on white (non-text, 3:1)', fg: livingTheme.inputBorder, bg: livingTheme.surface, min: 3 },
  { name: 'input border on warm background (non-text, 3:1)', fg: livingTheme.inputBorder, bg: livingTheme.background, min: 3 },
  { name: 'disabled text on disabled background', fg: livingTheme.disabledText, bg: livingTheme.disabledBackground, min: 4.5 },
  { name: 'success text on white', fg: livingTheme.success, bg: livingTheme.surface, min: 4.5 },
  { name: 'error text on white', fg: livingTheme.error, bg: livingTheme.surface, min: 4.5 },
  { name: 'warning text on white', fg: livingTheme.warning, bg: livingTheme.surface, min: 4.5 },
  { name: 'information text on white', fg: livingTheme.information, bg: livingTheme.surface, min: 4.5 },
  { name: 'neutral text on white', fg: livingTheme.neutral, bg: livingTheme.surface, min: 4.5 },
  { name: 'error text on warm background', fg: livingTheme.error, bg: livingTheme.background, min: 4.5 },
  { name: 'information text on warm background', fg: livingTheme.information, bg: livingTheme.background, min: 4.5 },
]

/** MEASURED RESTRICTION: these status colours do NOT reach 4.5:1 on the warm ivory background (4.42, 4.33, 4.19), so status labels in these colours must sit on a white surface (cards, table cells, white-filled badges), never directly on the page background. A test asserts the measured ratios so a palette change cannot silently alter this. */
export const livingContrastRestrictions: { name: string; fg: string; bg: string; min: number }[] = [
  { name: 'success text on warm background', fg: livingTheme.success, bg: livingTheme.background, min: 4.5 },
  { name: 'warning text on warm background', fg: livingTheme.warning, bg: livingTheme.background, min: 4.5 },
  { name: 'neutral text on warm background', fg: livingTheme.neutral, bg: livingTheme.background, min: 4.5 },
]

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

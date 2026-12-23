import { brand, livingTheme } from '@nivenxa/brand-tokens'
// Living mobile theme: every colour derives from the SAME shared definitions as the web CSS variables (@nivenxa/brand-tokens livingTheme). No hex values here.
export const theme = {
  bg: livingTheme.background, card: livingTheme.surface, text: livingTheme.text, muted: livingTheme.textMuted, textSecondary: livingTheme.textSecondary,
  rule: livingTheme.border, inputBorder: livingTheme.inputBorder, heading: livingTheme.heading,
  primary: livingTheme.primary, primaryPressed: livingTheme.primaryHover, primaryText: livingTheme.onPrimary, accent: livingTheme.primary, accentSoft: livingTheme.accentSoft,
  disabledBg: livingTheme.disabledBackground, disabledText: livingTheme.disabledText,
  ok: livingTheme.success, okSoft: livingTheme.surface, warn: livingTheme.warning, warnSoft: livingTheme.surface, flag: livingTheme.error, flagSoft: livingTheme.surface, info: livingTheme.information, neutral: livingTheme.neutral,
  space: brand.space, radius: brand.radius, font: brand.font, minTarget: livingTheme.minTarget,
}

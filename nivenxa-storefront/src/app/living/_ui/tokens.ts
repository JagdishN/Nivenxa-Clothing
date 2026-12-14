import { cssVariables, palette } from '@nivenxa/brand-tokens'

// Brand variables for every Living page (public and member): the Living theme (Peacock actions, neutral surfaces) plus the parent brand's Warm Ivory and Jamun.
export const LIVING_VARS = {
  ...cssVariables(),
  ...cssVariables({ ivory: palette.parent.warmIvory, jamun: palette.parent.signatureJamun, deepJamun: palette.parent.deepJamun, softJamun: palette.parent.softJamun }),
} as React.CSSProperties

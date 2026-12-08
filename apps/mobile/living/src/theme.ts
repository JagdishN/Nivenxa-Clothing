import { accents, brand } from '@nivenxa/brand-tokens'
// Living screens use the brand base with the Living accent. Colours come from @nivenxa/brand-tokens only.
export const theme = {
  bg: brand.color.bgPrimary, card: accents.living.paperRaised, text: brand.color.textPrimary, muted: accents.living.inkSoft,
  rule: accents.living.rule, primary: brand.color.ctaForest, primaryText: brand.color.ctaText, accent: accents.living.water,
  ok: accents.living.ok, okSoft: accents.living.okSoft, warn: accents.living.brass, warnSoft: accents.living.brassSoft, flag: accents.living.flag, flagSoft: accents.living.flagSoft,
  space: brand.space, radius: brand.radius, font: brand.font, minTarget: brand.hit.minTarget,
}

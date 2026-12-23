// The fields of "Add a charge" for each way of sharing (pure, tested in tests/unit/living-prepare-bills.test.ts). They follow what the database needs to calculate the charge (biz_i_charge_amounts and
// biz_calculate_period): a total to share; an amount per flat; a total and its equal part; or, by flat type, rates that this form has never offered.
export const CHARGE_WAYS = ['equal', 'fixed', 'area', 'flat_type', 'consumption', 'hybrid'] as const
export type ChargeWay = (typeof CHARGE_WAYS)[number]
export type ChargeAmount = 'total' | 'amountPerFlat' | 'equalShare'
export const CHARGE_NEEDS: Record<ChargeWay, readonly ChargeAmount[]> = {
  equal: ['total'], fixed: ['amountPerFlat'], area: ['total'], flat_type: [], consumption: ['total'], hybrid: ['total', 'equalShare'],
}
/** The ways of sharing that need this field. */
export const waysWith = (a: ChargeAmount): string[] => CHARGE_WAYS.filter((w) => CHARGE_NEEDS[w].includes(a))

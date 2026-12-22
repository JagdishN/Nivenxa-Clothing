/** What an amount is: money the apartment has, dues (to pay or to collect), advances residents paid, what is still to be collected this month, or `plain`: any other amount, in the neutral colours. */
export type MoneyKind = 'have' | 'due' | 'advance' | 'collect' | 'plain'
/** The colours an amount gets (docs/living-ui-rules.md, Money). Red always means that there is something to pay or collect: dues that are not above zero are neutral, and a bank or cash amount below zero is red. */
export function moneyLook(kind: MoneyKind, value: unknown): MoneyKind | 'none' {
  const n = Number(value ?? 0)
  if (kind === 'plain') return 'none'   // an amount that is neither money held nor a due, such as a total of bills
  if (kind === 'have') return n < 0 ? 'due' : 'have'
  if (kind === 'due') return n > 0 ? 'due' : 'none'
  return kind === 'advance' && n === 0 ? 'none' : kind
}

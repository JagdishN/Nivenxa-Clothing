// Pure validators for the finance API (shared by clients for immediate feedback and by the server, which re-validates). No server code, no framework.
import type { CreateExpenseRequest, ExpenseActionRequest } from '@nivenxa/contracts'
import { isIsoDate, isMoneyAmount, isUuid } from './index'

export type Validation<T> = { ok: true; value: T } | { ok: false; field: string; message: string }
const fail = (field: string, message: string): { ok: false; field: string; message: string } => ({ ok: false, field, message })
const CODE = /^[A-Z][A-Z0-9_]{1,40}$/
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function validateCreateExpense(body: unknown): Validation<CreateExpenseRequest> {
  if (!isObj(body)) return fail('body', 'A JSON object is required.')
  const { category, description, amount, expenseDate, recognitionDate, treatment, funding, vendorId, vendorName, paidByFlatId, fundCode } = body
  if (typeof category !== 'string' || !CODE.test(category)) return fail('category', 'A category code is required.')
  if (typeof description !== 'string' || description.trim().length < 1 || description.length > 500) return fail('description', 'A description of 1 to 500 characters is required.')
  if (!isMoneyAmount(amount) || amount <= 0) return fail('amount', 'An amount greater than zero is required.')
  if (!isIsoDate(expenseDate)) return fail('expenseDate', 'A date (YYYY-MM-DD) is required.')
  if (!isIsoDate(recognitionDate)) return fail('recognitionDate', 'A date (YYYY-MM-DD) is required.')
  if (treatment !== undefined && treatment !== 'operating' && treatment !== 'capital' && treatment !== 'prepaid') return fail('treatment', 'Treatment must be operating, capital or prepaid.')
  if (funding !== 'payable' && funding !== 'bank' && funding !== 'cash' && funding !== 'resident' && funding !== 'reserve') return fail('funding', 'Funding must be payable, bank, cash, resident or reserve.')
  if (vendorId !== undefined && !isUuid(vendorId)) return fail('vendorId', 'A valid vendor id is required.')
  if (vendorName !== undefined && (typeof vendorName !== 'string' || vendorName.length > 200)) return fail('vendorName', 'The vendor name is too long.')
  if (paidByFlatId !== undefined && !isUuid(paidByFlatId)) return fail('paidByFlatId', 'A valid flat id is required.')
  if (funding === 'payable' && vendorId === undefined) return fail('vendorId', 'A vendor is required for an unpaid invoice.')
  if (funding === 'resident' && paidByFlatId === undefined) return fail('paidByFlatId', 'The flat that paid is required for a resident-funded expense.')
  if (funding !== 'resident' && paidByFlatId !== undefined) return fail('paidByFlatId', 'Only a resident-funded expense names a paying flat.')
  if (fundCode !== undefined && (typeof fundCode !== 'string' || !CODE.test(fundCode))) return fail('fundCode', 'A fund code is invalid.')
  return { ok: true, value: { category, description: description.trim(), amount, expenseDate, recognitionDate, treatment, funding, vendorId, vendorName, paidByFlatId, fundCode } }
}

export function validateExpenseAction(action: string, body: unknown): Validation<ExpenseActionRequest> {
  const b = isObj(body) ? body : {}
  const reason = typeof b.reason === 'string' ? b.reason.trim() : undefined
  const decision = b.decision
  const date = b.date
  if (date !== undefined && !isIsoDate(date)) return fail('date', 'A date (YYYY-MM-DD) is required.')
  if ((action === 'reject' || action === 'void') && (reason === undefined || reason.length < 3 || reason.length > 500)) return fail('reason', 'A reason of 3 to 500 characters is required.')
  if (action === 'decide-recovery' && decision !== 'none' && decision !== 'recover') return fail('decision', 'The decision must be none or recover.')
  const amount = b.amount
  if (action === 'pay' && (!isMoneyAmount(amount) || amount <= 0)) return fail('amount', 'An amount greater than zero is required.')
  if (action === 'pay' && b.from !== undefined && (typeof b.from !== 'string' || !/^[A-Z][A-Z0-9_]{1,40}$/.test(b.from))) return fail('from', 'The paying account code is invalid.')
  if (action === 'schedule-recovery') {
    if (b.months !== undefined && (typeof b.months !== 'number' || !Number.isInteger(b.months) || b.months < 1 || b.months > 120)) return fail('months', 'Months must be a whole number from 1 to 120.')
    if (b.firstCycle !== undefined && (!isIsoDate(b.firstCycle) || !String(b.firstCycle).endsWith('-01'))) return fail('firstCycle', 'The first cycle must be the first day of a month (YYYY-MM-01).')
    if (b.confirmShift !== undefined && typeof b.confirmShift !== 'boolean') return fail('confirmShift', 'Confirmation must be true or false.')
    if (b.allocation !== undefined && b.allocation !== 'equal' && b.allocation !== 'area' && b.allocation !== 'fixed') return fail('allocation', 'Allocation must be equal, area or fixed.')
    if (b.exemptFlatIds !== undefined && (!Array.isArray(b.exemptFlatIds) || b.exemptFlatIds.length > 500 || !b.exemptFlatIds.every(isUuid))) return fail('exemptFlatIds', 'Exempt flats must be a list of valid flat ids.')
  }
  if ((action === 'return' || action === 'review-duplicate') && (reason === undefined || reason.length < 10 || reason.length > 300)) return fail('reason', 'A reason of 10 to 300 characters is required.')
  if (action === 'review-duplicate' && b.duplicateDecision !== 'not_duplicate' && b.duplicateDecision !== 'duplicate') return fail('duplicateDecision', 'The decision must be not_duplicate or duplicate.')
  if (action === 'update') {
    if (amount !== undefined && (!isMoneyAmount(amount) || amount <= 0)) return fail('amount', 'An amount greater than zero is required.')
    if (b.expenseDate !== undefined && !isIsoDate(b.expenseDate)) return fail('expenseDate', 'A date (YYYY-MM-DD) is required.')
    if (b.category !== undefined && (typeof b.category !== 'string' || !CODE.test(b.category))) return fail('category', 'A category code is required.')
    if (b.vendorName !== undefined && (typeof b.vendorName !== 'string' || b.vendorName.length > 200)) return fail('vendorName', 'The vendor name is too long.')
    if (b.description !== undefined && (typeof b.description !== 'string' || b.description.trim().length < 1 || b.description.length > 500)) return fail('description', 'A description of 1 to 500 characters is required.')
    if (b.previousClaimId !== undefined && !isUuid(b.previousClaimId)) return fail('previousClaimId', 'A valid earlier claim is required.')
    if ([amount, b.expenseDate, b.category, b.vendorName, b.description, b.previousClaimId].every((x) => x === undefined)) return fail('body', 'Nothing to change.')
  }
  return { ok: true, value: { duplicateDecision: b.duplicateDecision as ExpenseActionRequest['duplicateDecision'], expenseDate: b.expenseDate as string | undefined, category: b.category as string | undefined, vendorName: b.vendorName as string | undefined, description: typeof b.description === 'string' ? b.description.trim() : undefined, previousClaimId: b.previousClaimId as string | undefined, reason, decision: decision as ExpenseActionRequest['decision'], date: date as string | undefined, amount: amount as number | undefined, from: b.from as string | undefined, months: b.months as number | undefined, firstCycle: b.firstCycle as string | undefined, confirmShift: b.confirmShift as boolean | undefined, allocation: b.allocation as ExpenseActionRequest['allocation'], exemptFlatIds: b.exemptFlatIds as string[] | undefined } }
}

/** An idempotency key: 8 to 120 characters of letters, digits, dash, underscore, colon or dot. */
export const isIdempotencyKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_:.-]{8,120}$/.test(v)
